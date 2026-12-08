import { NextRequest, NextResponse } from "next/server";
import { categorizeMimeType } from "@/lib/file-utils";
import { connectToDatabase } from "@/lib/mongodb";
import {
  deletePyrogramMessage,
  PyrogramApiError,
  uploadUrlViaPyrogram,
} from "@/lib/pyrogram";
import { FileRecord, type FileRecordDoc } from "@/models/FileRecord";
import type { FileItem } from "@/types/file";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  // Block private IPv4 ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16)
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  const match172 = host.match(/^172\.(\d+)\./);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function serializeFile(doc: FileRecordDoc): FileItem {
  const mimeType = doc.mime_type || "application/octet-stream";
  return {
    id: doc._id.toString(),
    storage_engine: "pyrogram",
    chat_id: doc.chat_id || "",
    file_id: doc.file_id ?? undefined,
    message_id: doc.message_id,
    file_name: doc.file_name,
    mime_type: mimeType,
    file_size: doc.file_size,
    uploaded_at: new Date(doc.uploaded_at).toISOString(),
    category: categorizeMimeType(mimeType, doc.file_name),
  };
}

export async function POST(request: NextRequest) {
  let chatId = "";
  let messageId: number | null = null;

  try {
    await connectToDatabase();

    const body = (await request.json().catch(() => ({}))) as {
      url?: string;
      fileName?: string;
    };

    const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
    const customName =
      typeof body.fileName === "string" ? body.fileName.trim() : undefined;

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return NextResponse.json(
        { error: "Please enter a valid HTTP/HTTPS URL.", code: "INVALID_URL" },
        { status: 400 }
      );
    }

    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      return NextResponse.json(
        {
          error: "Only http:// and https:// URLs are supported.",
          code: "INVALID_URL",
        },
        { status: 400 }
      );
    }

    if (isBlockedHost(parsedUrl.hostname)) {
      return NextResponse.json(
        {
          error: "Local or private network URLs are not allowed.",
          code: "BLOCKED_URL",
        },
        { status: 400 }
      );
    }

    const tgResult = await uploadUrlViaPyrogram(parsedUrl.toString(), customName);
    chatId = tgResult.chat_id;
    messageId = tgResult.message_id;

    const record = await FileRecord.create({
      storage_engine: "pyrogram",
      chat_id: tgResult.chat_id,
      file_id: tgResult.file_id ?? undefined,
      message_id: tgResult.message_id,
      file_name: tgResult.file_name || customName || "remote_file",
      mime_type: tgResult.mime_type || "application/octet-stream",
      file_size: tgResult.file_size,
      uploaded_at: new Date(),
    });

    return NextResponse.json(
      { file: serializeFile(record.toObject() as FileRecordDoc) },
      { status: 201 }
    );
  } catch (err) {
    console.error("[POST /api/files/from-url] Error:", err);

    if (chatId && messageId !== null) {
      try {
        await deletePyrogramMessage(chatId, messageId);
      } catch (rollbackErr) {
        console.error(
          `Failed to rollback orphan Pyrogram message ${chatId}/${messageId}:`,
          rollbackErr
        );
      }
    }

    if (err instanceof PyrogramApiError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          retryAfter: err.retryAfter,
        },
        { status: err.status }
      );
    }

    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to upload from URL.",
        code: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}
