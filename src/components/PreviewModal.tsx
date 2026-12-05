"use client";

import { useEffect, useState } from "react";
import { Download, ExternalLink, FileWarning, Loader2, X } from "lucide-react";
import { formatFileSize, MAX_TELEGRAM_DOWNLOAD_BYTES } from "@/lib/file-utils";
import type { FileItem } from "@/types/file";

const MAX_INLINE_PREVIEW_BYTES = 50 * 1024 * 1024; // 50 MB safe inline browser preview cap
const MAX_TEXT_PREVIEW_BYTES = 2 * 1024 * 1024; // 2 MB text preview cap

interface PreviewModalProps {
  file: FileItem | null;
  onClose: () => void;
}

function isTextPreviewable(file: FileItem): boolean {
  const mime = file.mime_type.toLowerCase();
  return (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    /\.(txt|md|json|csv|log|ts|tsx|js|jsx|css|html|xml|yml|yaml|env)$/i.test(
      file.file_name
    )
  );
}

export function PreviewModal({ file, onClose }: PreviewModalProps) {
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);

  useEffect(() => {
    if (!file) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [file, onClose]);

  useEffect(() => {
    if (!file || !isTextPreviewable(file)) {
      setTextContent(null);
      setTextError(null);
      setTextLoading(false);
      return;
    }

    if (
      file.storage_engine === "bot_api" &&
      file.file_size > MAX_TELEGRAM_DOWNLOAD_BYTES
    ) {
      setTextError("File exceeds Telegram Bot API 20 MB download limit.");
      return;
    }

    if (file.file_size > MAX_TEXT_PREVIEW_BYTES) {
      setTextError("Text file is too large for inline preview (> 2 MB).");
      return;
    }

    const controller = new AbortController();
    setTextLoading(true);
    setTextError(null);

    fetch(`/api/files/${file.id}/download`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        return res.text();
      })
      .then((txt) => {
        setTextContent(txt.slice(0, 100_000));
      })
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setTextError(
          err instanceof Error ? err.message : "Failed to load preview."
        );
      })
      .finally(() => setTextLoading(false));

    return () => controller.abort();
  }, [file]);

  if (!file) return null;

  const streamUrl = `/api/files/${file.id}/download`;
  const downloadUrl = `${streamUrl}?download=1`;
  const mime = file.mime_type.toLowerCase();

  const blockedByBotApiLimit =
    file.storage_engine === "bot_api" &&
    file.file_size > MAX_TELEGRAM_DOWNLOAD_BYTES;
  const tooLargeForInlinePreview = file.file_size > MAX_INLINE_PREVIEW_BYTES;

  const isImage = mime.startsWith("image/");
  const isVideo = mime.startsWith("video/");
  const isAudio = mime.startsWith("audio/");
  const isPdf =
    mime === "application/pdf" || file.file_name.toLowerCase().endsWith(".pdf");
  const isText = isTextPreviewable(file);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-800 px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-slate-100">
              {file.file_name}
            </h3>
            <p className="text-xs text-slate-400">
              {file.mime_type} • {formatFileSize(file.file_size)} •{" "}
              {file.storage_engine === "pyrogram" ? "Pyrogram" : "Bot API"} • msg
              #{file.message_id}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!blockedByBotApiLimit && (
              <a
                href={streamUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Stream
              </a>
            )}
            <a
              href={downloadUrl}
              download={file.file_name}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </a>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label="Close preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center overflow-auto bg-slate-950/80 p-4">
          {blockedByBotApiLimit ? (
            <div className="max-w-md py-12 text-center">
              <FileWarning className="mx-auto mb-3 h-10 w-10 text-amber-400" />
              <p className="text-sm font-medium text-slate-200">
                Preview unavailable for Bot API files over 20 MB
              </p>
              <p className="mt-1.5 text-xs text-slate-400">
                Telegram Bot API limits direct <code>getFile</code> streaming to
                20 MB. This file ({formatFileSize(file.file_size)}) is stored in
                your Telegram channel (msg #{file.message_id}).
              </p>
            </div>
          ) : tooLargeForInlinePreview ? (
            <div className="max-w-md py-12 text-center">
              <p className="text-sm font-medium text-slate-200">
                Large file ({formatFileSize(file.file_size)})
              </p>
              <p className="mt-1.5 text-xs text-slate-400">
                Inline preview is disabled for files over 50 MB to keep your
                browser responsive. Use Download or Stream to fetch directly via
                Pyrogram MTProto.
              </p>
              <div className="mt-5 flex items-center justify-center gap-2.5">
                <a
                  href={streamUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  <ExternalLink className="h-4 w-4" />
                  Open Stream
                </a>
                <a
                  href={downloadUrl}
                  download={file.file_name}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                >
                  <Download className="h-4 w-4" />
                  Download File
                </a>
              </div>
            </div>
          ) : isImage ? (
            <img
              src={streamUrl}
              alt={file.file_name}
              className="max-h-[72vh] max-w-full rounded-lg object-contain"
            />
          ) : isVideo ? (
            <video
              src={streamUrl}
              controls
              className="max-h-[72vh] w-full rounded-lg bg-black"
            />
          ) : isAudio ? (
            <div className="w-full max-w-md py-12">
              <audio src={streamUrl} controls className="w-full" />
            </div>
          ) : isPdf ? (
            <iframe
              src={streamUrl}
              title={file.file_name}
              className="h-[72vh] w-full rounded-lg border border-slate-800 bg-white"
            />
          ) : isText ? (
            textLoading ? (
              <div className="flex items-center gap-2 py-16 text-sm text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                Loading text preview...
              </div>
            ) : textError ? (
              <div className="py-12 text-center text-sm text-rose-400">
                {textError}
              </div>
            ) : (
              <pre className="max-h-[72vh] w-full overflow-auto rounded-xl border border-slate-800 bg-slate-900 p-4 font-mono text-xs leading-relaxed text-slate-200">
                {textContent}
              </pre>
            )
          ) : (
            <div className="py-12 text-center">
              <p className="text-sm font-medium text-slate-300">
                Inline preview not available for this file type.
              </p>
              <a
                href={downloadUrl}
                download={file.file_name}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
              >
                <Download className="h-4 w-4" />
                Download {file.file_name}
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
