import { NextRequest, NextResponse } from "next/server";
import { isPyrogramConfigured } from "@/lib/env";
import { MAX_PYROGRAM_UPLOAD_BYTES } from "@/lib/file-utils";
import { createPyrogramUploadToken } from "@/lib/pyrogram-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    if (!isPyrogramConfigured()) {
      return NextResponse.json(
        {
          error: "Pyrogram worker is not configured on the server.",
          code: "PYROGRAM_NOT_CONFIGURED",
        },
        { status: 503 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      fileName?: string;
      fileSize?: number;
    };

    const fileSize = Number(body.fileSize ?? 0);
    if (!Number.isFinite(fileSize) || fileSize <= 0) {
      return NextResponse.json(
        { error: "Invalid fileSize.", code: "BAD_REQUEST" },
        { status: 400 }
      );
    }

    if (fileSize > MAX_PYROGRAM_UPLOAD_BYTES) {
      return NextResponse.json(
        {
          error: `File "${body.fileName || "file"}" exceeds the 2 GB Pyrogram MTProto upload limit.`,
          code: "TELEGRAM_FILE_TOO_LARGE",
        },
        { status: 413 }
      );
    }

    const { uploadUrl, token } = createPyrogramUploadToken(1800);
    return NextResponse.json({ uploadUrl, token });
  } catch (err) {
    console.error("[/api/files/presign] Error:", err);
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to presign upload.",
        code: "INTERNAL_ERROR",
      },
      { status: 500 }
    );
  }
}
