"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  CheckCircle2,
  CloudUpload,
  Globe,
  Loader2,
  X,
} from "lucide-react";
import {
  formatFileSize,
  MAX_PYROGRAM_UPLOAD_BYTES,
} from "@/lib/file-utils";
import type { ApiErrorResponse, FileItem } from "@/types/file";

interface UploadTask {
  id: string;
  fileName: string;
  fileSize: number;
  progress: number;
  status: "uploading" | "processing" | "done" | "error" | "cancelled";
  error?: string;
}

type CancelTarget =
  | { mode: "single"; task: UploadTask }
  | { mode: "all"; count: number };

interface UploadDropzoneProps {
  onUploaded: (file: FileItem) => void;
  onError: (
    title: string,
    description?: string,
    meta?: { code?: string; retryAfter?: number }
  ) => void;
}

export function UploadDropzone({ onUploaded, onError }: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const activeControllersRef = useRef<
    Map<string, { xhr?: XMLHttpRequest; abortController: AbortController }>
  >(new Map());
  const cancelledIdsRef = useRef<Set<string>>(new Set());

  const [isDragging, setIsDragging] = useState(false);
  const [tasks, setTasks] = useState<UploadTask[]>([]);
  const [cancelTarget, setCancelTarget] = useState<CancelTarget | null>(null);
  const [remoteUrl, setRemoteUrl] = useState("");
  const [remoteFileName, setRemoteFileName] = useState("");
  const [urlUploading, setUrlUploading] = useState(false);
  const urlAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!cancelTarget) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCancelTarget(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [cancelTarget]);

  const updateTask = (id: string, patch: Partial<UploadTask>) => {
    setTasks((prev) =>
      prev.map((task) => (task.id === id ? { ...task, ...patch } : task))
    );
  };

  const abortTask = (taskId: string) => {
    cancelledIdsRef.current.add(taskId);
    const handle = activeControllersRef.current.get(taskId);
    if (handle) {
      handle.abortController.abort();
      if (handle.xhr) {
        handle.xhr.abort();
      }
      activeControllersRef.current.delete(taskId);
    }
    updateTask(taskId, {
      status: "cancelled",
      error: "Cancelled by user.",
    });
  };

  const confirmCancel = () => {
    if (!cancelTarget) return;
    if (cancelTarget.mode === "single") {
      abortTask(cancelTarget.task.id);
    } else {
      const activeIds = tasks
        .filter((t) => t.status === "uploading" || t.status === "processing")
        .map((t) => t.id);
      activeIds.forEach(abortTask);
    }
    setCancelTarget(null);
  };

  const uploadDirectToPyrogram = async (taskId: string, file: File) => {
    const abortController = new AbortController();
    activeControllersRef.current.set(taskId, { abortController });

    try {
      const presignRes = await fetch("/api/files/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName: file.name, fileSize: file.size }),
        signal: abortController.signal,
      });

      if (cancelledIdsRef.current.has(taskId)) return;

      const presignData = (await presignRes.json()) as {
        uploadUrl?: string;
        token?: string;
      } & Partial<ApiErrorResponse>;

      if (!presignRes.ok || !presignData.uploadUrl || !presignData.token) {
        activeControllersRef.current.delete(taskId);
        const msg =
          presignData.error ||
          `Failed to authorize upload (${presignRes.status}).`;
        updateTask(taskId, { status: "error", error: msg });
        onError(`Failed to upload "${file.name}"`, msg, {
          code: presignData.code,
          retryAfter: presignData.retryAfter,
        });
        return;
      }

      const formData = new FormData();
      formData.append("file", file, file.name);

      const xhr = new XMLHttpRequest();
      activeControllersRef.current.set(taskId, { xhr, abortController });

      xhr.open("POST", presignData.uploadUrl);
      xhr.setRequestHeader("x-upload-token", presignData.token);

      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable || cancelledIdsRef.current.has(taskId)) {
          return;
        }
        const pct = Math.min(
          100,
          Math.round((event.loaded / event.total) * 100)
        );
        updateTask(taskId, {
          progress: pct,
          status: pct === 100 ? "processing" : "uploading",
        });
      };

      xhr.onabort = () => {
        activeControllersRef.current.delete(taskId);
        updateTask(taskId, {
          status: "cancelled",
          error: "Cancelled by user.",
        });
      };

      xhr.onload = async () => {
        if (cancelledIdsRef.current.has(taskId)) {
          activeControllersRef.current.delete(taskId);
          return;
        }

        let workerData: {
          chat_id?: string;
          message_id?: number;
          file_id?: string | null;
          file_name?: string;
          mime_type?: string;
          file_size?: number;
          detail?: string;
        } & Partial<ApiErrorResponse> = {};

        try {
          workerData = JSON.parse(xhr.responseText);
        } catch {
          // Non-JSON response fallback
        }

        if (xhr.status < 200 || xhr.status >= 300 || !workerData.message_id) {
          activeControllersRef.current.delete(taskId);
          const rawSnippet = (xhr.responseText || "")
            .replace(/<[^>]*>/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 160);
          const errorMsg =
            workerData.error ||
            workerData.detail ||
            (rawSnippet
              ? `Worker upload failed (${xhr.status}): ${rawSnippet}`
              : `Worker upload failed with status ${xhr.status}.`);
          updateTask(taskId, { status: "error", error: errorMsg });
          onError(`Failed to upload "${file.name}"`, errorMsg, {
            code: workerData.code,
            retryAfter: workerData.retryAfter,
          });
          return;
        }

        try {
          const completeRes = await fetch("/api/files/complete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(workerData),
            signal: abortController.signal,
          });
          const completeData = (await completeRes.json()) as {
            file?: FileItem;
          } & Partial<ApiErrorResponse>;

          activeControllersRef.current.delete(taskId);
          if (cancelledIdsRef.current.has(taskId)) return;

          if (!completeRes.ok || !completeData.file) {
            throw new Error(
              completeData.error ||
                `Failed to save metadata (${completeRes.status}).`
            );
          }

          updateTask(taskId, { progress: 100, status: "done" });
          onUploaded(completeData.file);
        } catch (err) {
          activeControllersRef.current.delete(taskId);
          if (
            cancelledIdsRef.current.has(taskId) ||
            (err instanceof Error && err.name === "AbortError")
          ) {
            return;
          }
          const msg =
            err instanceof Error ? err.message : "Failed to save file metadata.";
          updateTask(taskId, { status: "error", error: msg });
          onError(`Failed to index "${file.name}"`, msg);
        }
      };

      xhr.onerror = () => {
        activeControllersRef.current.delete(taskId);
        if (cancelledIdsRef.current.has(taskId)) return;
        const errorMsg =
          "Network/CORS error connecting to Pyrogram worker. Check PYROGRAM_WORKER_URL and ALLOWED_ORIGINS.";
        updateTask(taskId, { status: "error", error: errorMsg });
        onError(`Failed to upload "${file.name}"`, errorMsg, {
          code: "WORKER_NETWORK_ERROR",
        });
      };

      xhr.send(formData);
    } catch (err) {
      activeControllersRef.current.delete(taskId);
      if (
        cancelledIdsRef.current.has(taskId) ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        return;
      }
      const msg =
        err instanceof Error ? err.message : "Unexpected upload error.";
      updateTask(taskId, { status: "error", error: msg });
      onError(`Failed to upload "${file.name}"`, msg);
    }
  };

  const uploadSingleFile = (file: File) => {
    const taskId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    if (file.size === 0) {
      setTasks((prev) => [
        {
          id: taskId,
          fileName: file.name,
          fileSize: 0,
          progress: 0,
          status: "error",
          error: "Empty (0 B) files are not supported.",
        },
        ...prev,
      ]);
      onError("Upload skipped", `"${file.name}" is empty (0 bytes).`, {
        code: "EMPTY_FILE",
      });
      return;
    }

    if (file.size > MAX_PYROGRAM_UPLOAD_BYTES) {
      const msg = `Exceeds 2 GB Pyrogram MTProto upload limit (${formatFileSize(file.size)}).`;
      setTasks((prev) => [
        {
          id: taskId,
          fileName: file.name,
          fileSize: file.size,
          progress: 0,
          status: "error",
          error: msg,
        },
        ...prev,
      ]);
      onError(`"${file.name}" is too large`, msg, {
        code: "TELEGRAM_FILE_TOO_LARGE",
      });
      return;
    }

    setTasks((prev) => [
      {
        id: taskId,
        fileName: file.name,
        fileSize: file.size,
        progress: 0,
        status: "uploading",
      },
      ...prev,
    ]);

    void uploadDirectToPyrogram(taskId, file);
  };

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    Array.from(fileList).forEach(uploadSingleFile);
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  };

  const handleUrlUpload = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedUrl = remoteUrl.trim();
    if (!trimmedUrl || urlUploading) return;

    const controller = new AbortController();
    urlAbortRef.current = controller;
    setUrlUploading(true);

    try {
      const res = await fetch("/api/files/from-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: trimmedUrl,
          fileName: remoteFileName.trim() || undefined,
        }),
        signal: controller.signal,
      });

      const data = (await res.json().catch(() => ({}))) as {
        file?: FileItem;
      } & Partial<ApiErrorResponse>;

      if (!res.ok || !data.file) {
        onError(
          "URL upload failed",
          data.error || `Failed with status ${res.status}.`,
          { code: data.code, retryAfter: data.retryAfter }
        );
        return;
      }

      setRemoteUrl("");
      setRemoteFileName("");
      onUploaded(data.file);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        onError("URL upload cancelled", "Cancelled by user.");
        return;
      }
      onError(
        "URL upload failed",
        err instanceof Error ? err.message : "Network error."
      );
    } finally {
      setUrlUploading(false);
      urlAbortRef.current = null;
    }
  };

  const clearCompleted = () => {
    setTasks((prev) =>
      prev.filter((t) => t.status === "uploading" || t.status === "processing")
    );
  };

  const activeTasks = tasks.filter(
    (t) => t.status === "uploading" || t.status === "processing"
  );
  const hasFinishedTasks = tasks.some(
    (t) =>
      t.status === "done" || t.status === "error" || t.status === "cancelled"
  );

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        className={`group flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-9 text-center transition ${
          isDragging
            ? "border-violet-400 bg-violet-500/10"
            : "border-slate-700/80 bg-slate-900/50 hover:border-violet-500/60 hover:bg-slate-900/80"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-violet-500/15 text-violet-400 ring-1 ring-violet-500/30 transition group-hover:scale-105">
          <CloudUpload className="h-6 w-6" />
        </div>
        <p className="text-sm font-medium text-slate-200">
          Drop files here or{" "}
          <span className="text-violet-400 underline decoration-violet-400/40 underline-offset-4">
            browse from device
          </span>
        </p>
        <p className="mt-1.5 text-xs text-slate-400">
          Multiple files supported • Direct Pyrogram MTProto upload up to 2 GB
        </p>
      </div>

      <form
        onSubmit={handleUrlUpload}
        className="flex flex-col gap-2.5 rounded-2xl border border-slate-800 bg-slate-900/60 p-3.5 sm:flex-row sm:items-center"
      >
        <div className="relative flex-1">
          <Globe className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="url"
            required
            disabled={urlUploading}
            value={remoteUrl}
            onChange={(e) => setRemoteUrl(e.target.value)}
            placeholder="Paste direct file URL (https://example.com/file.zip)"
            className="w-full rounded-xl border border-slate-700/80 bg-slate-950/80 py-2 pr-3 pl-9 text-sm text-slate-100 placeholder-slate-500 transition focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 focus:outline-none disabled:opacity-60"
          />
        </div>
        <input
          type="text"
          disabled={urlUploading}
          value={remoteFileName}
          onChange={(e) => setRemoteFileName(e.target.value)}
          placeholder="Optional filename"
          className="w-full rounded-xl border border-slate-700/80 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 transition focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 focus:outline-none disabled:opacity-60 sm:w-44"
        />
        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={urlUploading || !remoteUrl.trim()}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50 sm:flex-none"
          >
            {urlUploading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Fetching...
              </>
            ) : (
              "Upload URL"
            )}
          </button>
          {urlUploading && (
            <button
              type="button"
              onClick={() => urlAbortRef.current?.abort()}
              className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/25"
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      {tasks.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
              Upload Queue ({tasks.length})
            </span>
            <div className="flex items-center gap-2">
              {activeTasks.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setCancelTarget({
                      mode: "all",
                      count: activeTasks.length,
                    })
                  }
                  className="flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
                >
                  <Ban className="h-3 w-3" />
                  Cancel All ({activeTasks.length})
                </button>
              )}
              {hasFinishedTasks && (
                <button
                  type="button"
                  onClick={clearCompleted}
                  className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                >
                  <X className="h-3 w-3" />
                  Clear finished
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            {tasks.map((task) => {
              const isActive =
                task.status === "uploading" || task.status === "processing";

              return (
                <div
                  key={task.id}
                  className="rounded-xl border border-slate-800/80 bg-slate-950/70 px-3.5 py-2.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-medium text-slate-200">
                          {task.fileName}
                        </p>
                        <span className="shrink-0 rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-300 ring-1 ring-violet-500/30">
                          Pyrogram
                        </span>
                      </div>
                      <p className="text-xs text-slate-400">
                        {formatFileSize(task.fileSize)}
                        {task.status === "processing" &&
                          " • Uploading to Telegram via Pyrogram MTProto..."}
                        {task.status === "cancelled" && (
                          <span className="text-amber-400">
                            {" "}
                            • Cancelled by user
                          </span>
                        )}
                        {task.status === "error" && task.error && (
                          <span className="text-rose-400"> • {task.error}</span>
                        )}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {task.status === "done" ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      ) : task.status === "error" ? (
                        <AlertCircle className="h-4 w-4 text-rose-400" />
                      ) : task.status === "cancelled" ? (
                        <Ban className="h-4 w-4 text-amber-400" />
                      ) : (
                        <>
                          <div className="flex items-center gap-1.5 text-xs text-violet-400">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>{task.progress}%</span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setCancelTarget({ mode: "single", task })
                            }
                            className="rounded-md p-1 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
                            title="Cancel upload"
                            aria-label={`Cancel upload for ${task.fileName}`}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  {isActive && (
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-violet-500 transition-all duration-200"
                        style={{ width: `${task.progress}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {cancelTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setCancelTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-upload-title"
            className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3
                    id="cancel-upload-title"
                    className="text-sm font-semibold text-slate-100"
                  >
                    {cancelTarget.mode === "all"
                      ? `Cancel all ${cancelTarget.count} active uploads?`
                      : "Cancel upload?"}
                  </h3>
                  <p className="text-xs text-slate-400">
                    In-progress transfer will be aborted.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                aria-label="Close confirmation"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-5 py-4">
              {cancelTarget.mode === "all" ? (
                <p className="text-xs leading-relaxed text-slate-300">
                  Are you sure you want to cancel all{" "}
                  <span className="font-semibold text-white">
                    {cancelTarget.count}
                  </span>{" "}
                  active file uploads? Any partial transfer progress will be
                  lost.
                </p>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-xs leading-relaxed text-slate-300">
                    Are you sure you want to abort uploading this file?
                  </p>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
                    <p className="truncate text-sm font-medium text-slate-100">
                      {cancelTarget.task.fileName}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {formatFileSize(cancelTarget.task.fileSize)} •{" "}
                      {cancelTarget.task.progress}% uploaded
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-slate-800 bg-slate-950/40 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
              >
                Keep Uploading
              </button>
              <button
                type="button"
                onClick={confirmCancel}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-500"
              >
                <Ban className="h-3.5 w-3.5" />
                {cancelTarget.mode === "all"
                  ? `Cancel All (${cancelTarget.count})`
                  : "Cancel Upload"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
