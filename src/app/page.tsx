"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Cpu, Database, HardDrive, RefreshCw, Send } from "lucide-react";
import { FileFilters } from "@/components/FileFilters";
import { FileTable } from "@/components/FileTable";
import { PreviewModal } from "@/components/PreviewModal";
import { ToastAlert, type ToastMessage } from "@/components/ToastAlert";
import { UploadDropzone } from "@/components/UploadDropzone";
import { DEFAULT_PYROGRAM_THRESHOLD_BYTES, formatFileSize } from "@/lib/file-utils";
import type { ApiErrorResponse, FileCategory, FileItem } from "@/types/file";

export default function DashboardPage() {
  const [files, setFiles] = useState<FileItem[]>([]);
  const [pyrogramEnabled, setPyrogramEnabled] = useState(false);
  const [pyrogramThresholdBytes, setPyrogramThresholdBytes] = useState(
    DEFAULT_PYROGRAM_THRESHOLD_BYTES
  );
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<FileCategory>("all");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback(
    (
      type: ToastMessage["type"],
      title: string,
      description?: string,
      meta?: { code?: string; retryAfter?: number }
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [
        ...prev,
        {
          id,
          type,
          title,
          description,
          code: meta?.code,
          retryAfter: meta?.retryAfter,
        },
      ]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 6000);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const fetchFiles = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (debouncedQuery.trim()) params.set("q", debouncedQuery.trim());
      if (selectedCategory !== "all") params.set("type", selectedCategory);

      const res = await fetch(`/api/files?${params.toString()}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        files?: FileItem[];
        pyrogramEnabled?: boolean;
        pyrogramThresholdBytes?: number;
      } & Partial<ApiErrorResponse>;

      if (!res.ok) {
        throw new Error(data.error || `Failed to load files (${res.status}).`);
      }

      setFiles(data.files ?? []);
      setPyrogramEnabled(Boolean(data.pyrogramEnabled));
      if (typeof data.pyrogramThresholdBytes === "number") {
        setPyrogramThresholdBytes(data.pyrogramThresholdBytes);
      }
    } catch (err) {
      pushToast(
        "error",
        "Failed to load files",
        err instanceof Error ? err.message : "Unknown error"
      );
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, selectedCategory, pushToast]);

  useEffect(() => {
    fetchFiles();
  }, [fetchFiles]);

  const handleUploaded = useCallback(
    (newFile: FileItem) => {
      setFiles((prev) => [newFile, ...prev]);
      const engineLabel =
        newFile.storage_engine === "pyrogram" ? "Pyrogram MTProto" : "Bot API";
      pushToast(
        "success",
        `Uploaded "${newFile.file_name}"`,
        `Saved via ${engineLabel} (msg #${newFile.message_id}) and indexed in MongoDB.`
      );
    },
    [pushToast]
  );

  const handleDelete = useCallback(
    async (file: FileItem) => {
      setDeletingId(file.id);
      try {
        const res = await fetch(`/api/files/${file.id}`, {
          method: "DELETE",
        });
        const data = (await res.json()) as {
          alreadyMissingInTelegram?: boolean;
        } & Partial<ApiErrorResponse>;

        if (!res.ok) {
          pushToast(
            "error",
            `Could not delete "${file.file_name}"`,
            data.error || `Delete failed (${res.status}).`,
            { code: data.code, retryAfter: data.retryAfter }
          );
          return;
        }

        setFiles((prev) => prev.filter((f) => f.id !== file.id));
        if (previewFile?.id === file.id) {
          setPreviewFile(null);
        }

        pushToast(
          "success",
          `Deleted "${file.file_name}"`,
          data.alreadyMissingInTelegram
            ? "Message was already removed from Telegram; MongoDB record cleaned up."
            : "Removed from Telegram channel and MongoDB."
        );
      } catch (err) {
        pushToast(
          "error",
          `Could not delete "${file.file_name}"`,
          err instanceof Error ? err.message : "Unknown error"
        );
      } finally {
        setDeletingId(null);
      }
    },
    [previewFile, pushToast]
  );

  const handleCopyLink = useCallback(
    async (file: FileItem) => {
      const url = `${window.location.origin}/api/files/${file.id}/download?download=1`;
      try {
        await navigator.clipboard.writeText(url);
        pushToast("info", "Download link copied", file.file_name);
      } catch {
        pushToast("error", "Clipboard access denied", url);
      }
    },
    [pushToast]
  );

  const totalBytes = useMemo(
    () => files.reduce((sum, f) => sum + (f.file_size || 0), 0),
    [files]
  );

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <header className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
              <Send className="h-4 w-4" />
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-white">
              TG Cloud Storage
            </h1>
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            Telegram Private Channel object store + MongoDB metadata index
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs ${
              pyrogramEnabled
                ? "border-violet-500/30 bg-violet-500/10 text-violet-200"
                : "border-slate-800 bg-slate-950/70 text-slate-300"
            }`}
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>
              {pyrogramEnabled ? "Bot API + Pyrogram (2 GB)" : "Bot API (50 MB)"}
            </span>
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300">
            <Database className="h-3.5 w-3.5 text-emerald-400" />
            <span>{files.length} indexed</span>
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300">
            <HardDrive className="h-3.5 w-3.5 text-sky-400" />
            <span>{formatFileSize(totalBytes)}</span>
          </div>
          <button
            type="button"
            onClick={fetchFiles}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
        </div>
      </header>

      <UploadDropzone
        pyrogramEnabled={pyrogramEnabled}
        pyrogramThresholdBytes={pyrogramThresholdBytes}
        onUploaded={handleUploaded}
        onError={(title, desc, meta) => pushToast("error", title, desc, meta)}
      />

      <FileFilters
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        selectedCategory={selectedCategory}
        onCategoryChange={setSelectedCategory}
        totalCount={files.length}
      />

      <FileTable
        files={files}
        loading={loading}
        deletingId={deletingId}
        onPreview={setPreviewFile}
        onDelete={handleDelete}
        onCopyLink={handleCopyLink}
      />

      <PreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
      <ToastAlert toasts={toasts} onDismiss={dismissToast} />
    </main>
  );
}
