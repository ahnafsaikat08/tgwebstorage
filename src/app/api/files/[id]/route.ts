import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env";
import { connectToDatabase } from "@/lib/mongodb";
import { deletePyrogramMessage } from "@/lib/pyrogram";
import { deleteChannelMessage, TelegramApiError } from "@/lib/telegram";
import { FileRecord } from "@/models/FileRecord";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  _request: NextRequest,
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

    const record = await FileRecord.findById(id);
    if (!record) {
      return NextResponse.json(
        { error: "File record not found.", code: "NOT_FOUND" },
        { status: 404 }
      );
    }

    const tgResult =
      record.storage_engine === "pyrogram"
        ? await deletePyrogramMessage(
            record.chat_id ||
              process.env.CHANNEL_ID ||
              getServerEnv().TELEGRAM_CHANNEL_ID,
            record.message_id
          )
        : await deleteChannelMessage(record.message_id);

    await FileRecord.findByIdAndDelete(id);

    return NextResponse.json({
      deleted: true,
      id,
      deletedInTelegram: tgResult.deletedInTelegram,
      alreadyMissingInTelegram: tgResult.alreadyMissing,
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
      err instanceof Error ? err.message : "Failed to delete file.";
    return NextResponse.json(
      { error: message, code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
