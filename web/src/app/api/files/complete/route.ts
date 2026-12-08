import { NextRequest, NextResponse } from "next/server";
import { categorizeMimeType } from "@/lib/file-utils";
import { connectToDatabase } from "@/lib/mongodb";
import { deletePyrogramMessage } from "@/lib/pyrogram";
import { FileRecord, type FileRecordDoc } from "@/models/FileRecord";
import type { FileItem } from "@/types/file";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function serializeFile(doc: FileRecordDoc): FileItem {
  const mimeType = doc.mime_type || "application/octet-stream";
  return {
    id: doc._id.toString(),
    storage_engine: "pyrogram",
    chat_id: doc.chat_id ?? undefined,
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

    const body = (await request.json()) as {
      chat_id?: string;
      message_id?: number;
      file_id?: string | null;
      file_name?: string;
      mime_type?: string;
      file_size?: number;
    };

    chatId = String(body.chat_id || "").trim();
    messageId = Number(body.message_id);
    const fileSize = Number(body.file_size);

    if (
      !chatId ||
      !Number.isInteger(messageId) ||
      messageId <= 0 ||
      !body.file_name ||
      !Number.isFinite(fileSize) ||
      fileSize <= 0
    ) {
      return NextResponse.json(
        { error: "Invalid upload metadata.", code: "BAD_REQUEST" },
        { status: 400 }
      );
    }

    const record = await FileRecord.create({
      storage_engine: "pyrogram",
      chat_id: chatId,
      file_id: body.file_id ?? undefined,
      message_id: messageId,
      file_name: body.file_name,
      mime_type: body.mime_type || "application/octet-stream",
      file_size: fileSize,
      uploaded_at: new Date(),
    });

    return NextResponse.json(
      { file: serializeFile(record.toObject() as FileRecordDoc) },
      { status: 201 }
    );
  } catch (err) {
    console.error("[/api/files/complete] Error:", err);
    if (chatId && messageId !== null && Number.isInteger(messageId)) {
      try {
        await deletePyrogramMessage(chatId, messageId);
      } catch (rollbackErr) {
        console.error(
          `Failed to rollback orphan Pyrogram message ${chatId}/${messageId}:`,
          rollbackErr
        );
      }
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to save file metadata.",
        code: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}
