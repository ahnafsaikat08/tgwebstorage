import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { createPyrogramDownloadUrl } from "@/lib/pyrogram-token";
import { FileRecord } from "@/models/FileRecord";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

    const chatId = record.chat_id || process.env.CHANNEL_ID || "";
    if (!chatId) {
      return NextResponse.json(
        { error: "Missing chat_id on file record.", code: "MISSING_CHAT_ID" },
        { status: 400 }
      );
    }

    const searchParams = new URL(request.url).searchParams;
    const isInline =
      searchParams.get("inline") === "1" || searchParams.get("preview") === "1";

    const signedUrl = createPyrogramDownloadUrl({
      chatId,
      messageId: record.message_id,
      fileName: record.file_name,
      mimeType: record.mime_type || "application/octet-stream",
      download: !isInline,
      ttlSeconds: 300,
    });

    return NextResponse.redirect(signedUrl, 307);
  } catch (err) {
    console.error("[GET /api/files/[id]/download] Error:", err);
    const message =
      err instanceof Error ? err.message : "Failed to download file.";
    return NextResponse.json(
      { error: message, code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
