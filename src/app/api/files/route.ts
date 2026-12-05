import { NextRequest, NextResponse } from "next/server";
import {
  getPyrogramThresholdBytes,
  getServerEnv,
  isPyrogramConfigured,
} from "@/lib/env";
import {
  buildCategoryMongoFilter,
  categorizeMimeType,
  escapeRegex,
  MAX_PYROGRAM_UPLOAD_BYTES,
} from "@/lib/file-utils";
import { connectToDatabase } from "@/lib/mongodb";
import {
  deletePyrogramMessage,
  forwardUploadToPyrogram,
} from "@/lib/pyrogram";
import {
  deleteChannelMessage,
  sendDocumentToChannel,
  TelegramApiError,
} from "@/lib/telegram";
import { FileRecord, type FileRecordDoc } from "@/models/FileRecord";
import type { FileItem, StorageEngine } from "@/types/file";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function serializeFile(doc: FileRecordDoc): FileItem {
  const mimeType = doc.mime_type || "application/octet-stream";
  const engine: StorageEngine =
    doc.storage_engine === "pyrogram" ? "pyrogram" : "bot_api";

  return {
    id: doc._id.toString(),
    storage_engine: engine,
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

function errorResponse(err: unknown) {
  console.error("[/api/files] Error:", err);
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
  return NextResponse.json(
    { error: message, code: "INTERNAL_ERROR" },
    { status: 500 }
  );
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
      pyrogramEnabled: isPyrogramConfigured(),
      pyrogramThresholdBytes: getPyrogramThresholdBytes(),
    });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  let rollbackEngine: StorageEngine | null = null;
  let uploadedChatId: string | null = null;
  let uploadedMessageId: number | null = null;

  try {
    await connectToDatabase();

    const contentType = request.headers.get("content-type") || "";
    const contentLengthHeader = request.headers.get("content-length");
    const fileSizeHeader = request.headers.get("x-file-size");
    const estimatedSize = Number(fileSizeHeader || contentLengthHeader || 0);

    const pyrogramEnabled = isPyrogramConfigured();
    const thresholdBytes = getPyrogramThresholdBytes();
    const usePyrogram = pyrogramEnabled && estimatedSize > thresholdBytes;

    if (usePyrogram) {
      if (!request.body) {
        return NextResponse.json(
          { error: "Empty request body.", code: "BAD_REQUEST" },
          { status: 400 }
        );
      }

      if (estimatedSize > MAX_PYROGRAM_UPLOAD_BYTES) {
        return NextResponse.json(
          {
            error: "File exceeds the 2 GB Pyrogram MTProto upload limit.",
            code: "TELEGRAM_FILE_TOO_LARGE",
          },
          { status: 413 }
        );
      }

      const pyroResult = await forwardUploadToPyrogram(
        request.body,
        contentType,
        contentLengthHeader
      );

      rollbackEngine = "pyrogram";
      uploadedChatId = pyroResult.chat_id;
      uploadedMessageId = pyroResult.message_id;

      const record = await FileRecord.create({
        storage_engine: "pyrogram",
        chat_id: pyroResult.chat_id,
        file_id: pyroResult.file_id ?? undefined,
        message_id: pyroResult.message_id,
        file_name: pyroResult.file_name || "unnamed",
        mime_type: pyroResult.mime_type || "application/octet-stream",
        file_size: pyroResult.file_size,
        uploaded_at: new Date(),
      });

      return NextResponse.json(
        { file: serializeFile(record.toObject() as FileRecordDoc) },
        { status: 201 }
      );
    }

    const formData = await request.formData();
    const rawFile = formData.get("file");

    if (!(rawFile instanceof File)) {
      return NextResponse.json(
        {
          error: "Missing 'file' field in multipart/form-data.",
          code: "BAD_REQUEST",
        },
        { status: 400 }
      );
    }

    const { TELEGRAM_CHANNEL_ID } = getServerEnv();
    const tgResult = await sendDocumentToChannel(rawFile);

    rollbackEngine = "bot_api";
    uploadedChatId = TELEGRAM_CHANNEL_ID;
    uploadedMessageId = tgResult.message_id;

    const record = await FileRecord.create({
      storage_engine: "bot_api",
      chat_id: TELEGRAM_CHANNEL_ID,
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
        if (rollbackEngine === "pyrogram" && uploadedChatId) {
          await deletePyrogramMessage(uploadedChatId, uploadedMessageId);
        } else {
          await deleteChannelMessage(uploadedMessageId);
        }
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
