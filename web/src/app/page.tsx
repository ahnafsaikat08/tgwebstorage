"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Cpu,
  Database,
  HardDrive,
  Loader2,
  LogOut,
  RefreshCw,
  Send,
  X,
} from "lucide-react";
import { ConfirmDeleteModal } from "@/components/ConfirmDeleteModal";
import { FileFilters } from "@/components/FileFilters";
import { FileTable } from "@/components/FileTable";
import { PreviewModal } from "@/components/PreviewModal";
import { ToastAlert, type ToastMessage } from "@/components/ToastAlert";
import { UploadDropzone } from "@/components/UploadDropzone";
import { formatFileSize } from "@/lib/file-utils";
import type { ApiErrorResponse, FileCategory, FileItem } from "@/types/file";

export default function DashboardPage() {
  const router = useRouter();
  const [files, setFiles] = useState<FileItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<FileCategory>("all");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [fileToDelete, setFileToDelete] = useState<FileItem | null>(null);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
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
      } & Partial<ApiErrorResponse>;

      if (!res.ok) {
        throw new Error(data.error || `Failed to load files (${res.status}).`);
      }

      setFiles(data.files ?? []);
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
      pushToast(
        "success",
        `Uploaded "${newFile.file_name}"`,
        `Saved via Pyrogram MTProto (msg #${newFile.message_id}) and indexed in MongoDB.`
      );
    },
    [pushToast]
  );

  const handleConfirmDelete = useCallback(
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
        setFileToDelete(null);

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
      const url = `${window.location.origin}/api/files/${file.id}/download`;
      try {
        await navigator.clipboard.writeText(url);
        pushToast("info", "Download link copied", file.file_name);
      } catch {
        pushToast("error", "Clipboard access denied", url);
      }
    },
    [pushToast]
  );

  useEffect(() => {
    if (!showLogoutConfirm || loggingOut) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowLogoutConfirm(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showLogoutConfirm, loggingOut]);

  const handleConfirmLogout = useCallback(async () => {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.replace("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }, [router]);

  const totalBytes = useMemo(
    () => files.reduce((sum, f) => sum + (f.file_size || 0), 0),
    [files]
  );

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <header className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/15 text-violet-400 ring-1 ring-violet-500/30">
              <Send className="h-4 w-4" />
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-white">
              TG Cloud Storage
            </h1>
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            Telegram Private Channel (Pyrogram MTProto) + MongoDB metadata index
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3 py-1.5 text-xs text-violet-200">
            <Cpu className="h-3.5 w-3.5" />
            <span>Pyrogram MTProto (2 GB)</span>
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
          <button
            type="button"
            onClick={() => setShowLogoutConfirm(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300"
            title="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
            Logout
          </button>
        </div>
      </header>

      <UploadDropzone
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
        onDelete={setFileToDelete}
        onCopyLink={handleCopyLink}
      />

      <ConfirmDeleteModal
        file={fileToDelete}
        deleting={Boolean(fileToDelete && deletingId === fileToDelete.id)}
        onCancel={() => setFileToDelete(null)}
        onConfirm={handleConfirmDelete}
      />
      {showLogoutConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!loggingOut) setShowLogoutConfirm(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="logout-modal-title"
            className="w-full max-w-sm overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400 ring-1 ring-rose-500/30">
                  <LogOut className="h-5 w-5" />
                </div>
                <div>
                  <h3
                    id="logout-modal-title"
                    className="text-sm font-semibold text-slate-100"
                  >
                    Sign out?
                  </h3>
                  <p className="text-xs text-slate-400">
                    End your current dashboard session.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => setShowLogoutConfirm(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-40"
                aria-label="Close confirmation"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-5 py-4">
              <p className="text-xs leading-relaxed text-slate-300">
                You will need to enter your username and password again to
                access your files.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-slate-800 bg-slate-950/40 px-5 py-3.5">
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => setShowLogoutConfirm(false)}
                className="rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleConfirmLogout}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-60"
              >
                {loggingOut ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Signing out...
                  </>
                ) : (
                  <>
                    <LogOut className="h-3.5 w-3.5" />
                    Sign Out
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      <PreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
      <ToastAlert toasts={toasts} onDismiss={dismissToast} />
    </main>
  );
}
