import { NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import {
  buildCategoryMongoFilter,
  categorizeMimeType,
  escapeRegex,
} from "@/lib/file-utils";
import {
  deleteChannelMessage,
  sendDocumentToChannel,
  TelegramApiError,
} from "@/lib/telegram";
import { FileRecord, type FileRecordDoc } from "@/models/FileRecord";
import type { FileItem } from "@/types/file";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function serializeFile(doc: FileRecordDoc): FileItem {
  const mimeType = doc.mime_type || "application/octet-stream";
  return {
    id: doc._id.toString(),
    file_id: doc.file_id,
    message_id: doc.message_id,
    file_name: doc.file_name,
    mime_type: mimeType,
    file_size: doc.file_size,
    uploaded_at: new Date(doc.uploaded_at).toISOString(),
    category: categorizeMimeType(mimeType, doc.file_name),
  };
}

function errorResponse(err: unknown) {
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
    err instanceof Error ? err.message : "Internal server error.";
  return NextResponse.json({ error: message, code: "INTERNAL_ERROR" }, { status: 500 });
}

export async function GET(request: NextRequest) {
  try {
    await connectToDatabase();

    const { searchParams } = new URL(request.url);
    const q = searchParams.get("q")?.trim() ?? "";
    const type = searchParams.get("type")?.trim().toLowerCase() ?? "all";

    const conditions: Record<string, unknown>[] = [];

    if (q) {
      conditions.push({
        file_name: { $regex: escapeRegex(q), $options: "i" },
      });
    }

    if (type && type !== "all") {
      if (type === "other") {
        const knownFilters = ["image", "video", "archive", "document"]
          .map((cat) => buildCategoryMongoFilter(cat))
          .filter((f): f is Record<string, unknown> => f !== null);
        if (knownFilters.length > 0) {
          conditions.push({ $nor: knownFilters });
        }
      } else {
        const catFilter = buildCategoryMongoFilter(type);
        if (catFilter) {
          conditions.push(catFilter);
        }
      }
    }

    const query =
      conditions.length === 0
        ? {}
        : conditions.length === 1
          ? conditions[0]
          : { $and: conditions };

    const docs = await FileRecord.find(query)
      .sort({ uploaded_at: -1 })
      .lean<FileRecordDoc[]>();

    return NextResponse.json({
      files: docs.map(serializeFile),
    });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  let uploadedMessageId: number | null = null;

  try {
    await connectToDatabase();

    const formData = await request.formData();
    const rawFile = formData.get("file");

    if (!(rawFile instanceof File)) {
      return NextResponse.json(
        { error: "Missing 'file' field in multipart/form-data.", code: "BAD_REQUEST" },
        { status: 400 }
      );
    }

    const tgResult = await sendDocumentToChannel(rawFile);
    uploadedMessageId = tgResult.message_id;

    const record = await FileRecord.create({
      file_id: tgResult.file_id,
      message_id: tgResult.message_id,
      file_name: rawFile.name || "unnamed",
      mime_type: rawFile.type || "application/octet-stream",
      file_size: rawFile.size,
      uploaded_at: new Date(),
    });

    return NextResponse.json(
      { file: serializeFile(record.toObject() as FileRecordDoc) },
      { status: 201 }
    );
  } catch (err) {
    if (uploadedMessageId !== null) {
      try {
        await deleteChannelMessage(uploadedMessageId);
      } catch (rollbackErr) {
        console.error(
          `Failed to rollback orphan Telegram message ${uploadedMessageId}:`,
          rollbackErr
        );
      }
    }
    return errorResponse(err);
  }
}
