import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env";
import { MAX_TELEGRAM_DOWNLOAD_BYTES } from "@/lib/file-utils";
import { connectToDatabase } from "@/lib/mongodb";
import { getPyrogramFileStream } from "@/lib/pyrogram";
import { getTelegramFileStream, TelegramApiError } from "@/lib/telegram";
import { FileRecord } from "@/models/FileRecord";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function buildContentDisposition(
  fileName: string,
  dispositionType: "inline" | "attachment"
): string {
  const sanitizedAscii = fileName
    .replace(/["\\\r\n]/g, "_")
    .replace(/[^\x20-\x7E]/g, "_");
  const encodedUtf8 = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `${dispositionType}; filename="${sanitizedAscii}"; filename*=UTF-8''${encodedUtf8}`;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json(
        { error: "Invalid file ID.", code: "INVALID_ID" },
        { status: 400 }
      );
    }

    await connectToDatabase();

    const record = await FileRecord.findById(id).lean();
    if (!record) {
      return NextResponse.json(
        { error: "File not found.", code: "NOT_FOUND" },
        { status: 404 }
      );
    }

    let body: ReadableStream<Uint8Array>;
    let contentLength: string | null = null;
    let contentType: string | null = null;

    if (record.storage_engine === "pyrogram") {
      const chatId =
        record.chat_id ||
        process.env.CHANNEL_ID ||
        getServerEnv().TELEGRAM_CHANNEL_ID;
      const streamResult = await getPyrogramFileStream(
        chatId,
        record.message_id
      );
      body = streamResult.body;
      contentLength = streamResult.contentLength;
      contentType = streamResult.contentType;
    } else {
      if (record.file_size > MAX_TELEGRAM_DOWNLOAD_BYTES) {
        return NextResponse.json(
          {
            error:
              "File exceeds Telegram Bot API 20 MB download limit for getFile.",
            code: "TELEGRAM_FILE_TOO_LARGE_TO_DOWNLOAD",
          },
          { status: 413 }
        );
      }

      if (!record.file_id) {
        return NextResponse.json(
          {
            error: "Missing Telegram file_id on Bot API record.",
            code: "MISSING_FILE_ID",
          },
          { status: 500 }
        );
      }

      const streamResult = await getTelegramFileStream(record.file_id);
      body = streamResult.body;
      contentLength = streamResult.contentLength;
      contentType = streamResult.contentType;
    }

    const isDownload =
      new URL(request.url).searchParams.get("download") === "1";

    const headers = new Headers();
    headers.set(
      "Content-Type",
      record.mime_type || contentType || "application/octet-stream"
    );
    headers.set(
      "Content-Disposition",
      buildContentDisposition(
        record.file_name,
        isDownload ? "attachment" : "inline"
      )
    );
    headers.set("Cache-Control", "no-store");

    if (contentLength) {
      headers.set("Content-Length", contentLength);
    } else if (record.file_size > 0) {
      headers.set("Content-Length", String(record.file_size));
    }

    return new NextResponse(body, {
      status: 200,
      headers,
    });
  } catch (err) {
    if (err instanceof TelegramApiError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          retryAfter: err.retryAfter,
        },
        { status: err.status }
      );
    }
    const message =
      err instanceof Error ? err.message : "Failed to download file.";
    return NextResponse.json(
      { error: message, code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
