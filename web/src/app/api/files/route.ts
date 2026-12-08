import { NextRequest, NextResponse } from "next/server";
import {
  buildCategoryMongoFilter,
  categorizeMimeType,
  escapeRegex,
} from "@/lib/file-utils";
import { connectToDatabase } from "@/lib/mongodb";
import { PyrogramApiError } from "@/lib/pyrogram";
import { FileRecord, type FileRecordDoc } from "@/models/FileRecord";
import type { FileItem } from "@/types/file";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    console.error("[GET /api/files] Error:", err);
    if (err instanceof PyrogramApiError) {
      return NextResponse.json(
        { error: err.message, code: err.code, retryAfter: err.retryAfter },
        { status: err.status }
      );
    }
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Internal server error.",
        code: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}
