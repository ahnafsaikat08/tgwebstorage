"use client";

import { useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  CloudUpload,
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
  status: "uploading" | "processing" | "done" | "error";
  error?: string;
}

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
  const [isDragging, setIsDragging] = useState(false);
  const [tasks, setTasks] = useState<UploadTask[]>([]);

  const updateTask = (id: string, patch: Partial<UploadTask>) => {
    setTasks((prev) =>
      prev.map((task) => (task.id === id ? { ...task, ...patch } : task))
    );
  };

  const uploadDirectToPyrogram = async (taskId: string, file: File) => {
    try {
      const presignRes = await fetch("/api/files/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName: file.name, fileSize: file.size }),
      });

      const presignData = (await presignRes.json()) as {
        uploadUrl?: string;
        token?: string;
      } & Partial<ApiErrorResponse>;

      if (!presignRes.ok || !presignData.uploadUrl || !presignData.token) {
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
      xhr.open("POST", presignData.uploadUrl);
      xhr.setRequestHeader("x-upload-token", presignData.token);

      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable) return;
        const pct = Math.min(
          100,
          Math.round((event.loaded / event.total) * 100)
        );
        updateTask(taskId, {
          progress: pct,
          status: pct === 100 ? "processing" : "uploading",
        });
      };

      xhr.onload = async () => {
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
          });
          const completeData = (await completeRes.json()) as {
            file?: FileItem;
          } & Partial<ApiErrorResponse>;

          if (!completeRes.ok || !completeData.file) {
            throw new Error(
              completeData.error ||
                `Failed to save metadata (${completeRes.status}).`
            );
          }

          updateTask(taskId, { progress: 100, status: "done" });
          onUploaded(completeData.file);
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : "Failed to save file metadata.";
          updateTask(taskId, { status: "error", error: msg });
          onError(`Failed to index "${file.name}"`, msg);
        }
      };

      xhr.onerror = () => {
        const errorMsg =
          "Network/CORS error connecting to Pyrogram worker. Check PYROGRAM_WORKER_URL and ALLOWED_ORIGINS.";
        updateTask(taskId, { status: "error", error: errorMsg });
        onError(`Failed to upload "${file.name}"`, errorMsg, {
          code: "WORKER_NETWORK_ERROR",
        });
      };

      xhr.send(formData);
    } catch (err) {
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

  const clearCompleted = () => {
    setTasks((prev) =>
      prev.filter((t) => t.status === "uploading" || t.status === "processing")
    );
  };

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

      {tasks.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
              Upload Queue ({tasks.length})
            </span>
            {tasks.some((t) => t.status === "done" || t.status === "error") && (
              <button
                type="button"
                onClick={clearCompleted}
                className="flex items-center gap-1 rounded-md px-2 py-0.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                <X className="h-3 w-3" />
                Clear finished
              </button>
            )}
          </div>
          <div className="space-y-2">
            {tasks.map((task) => (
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
                      {task.status === "error" && task.error && (
                        <span className="text-rose-400"> • {task.error}</span>
                      )}
                    </p>
                  </div>
                  <div className="shrink-0">
                    {task.status === "done" ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : task.status === "error" ? (
                      <AlertCircle className="h-4 w-4 text-rose-400" />
                    ) : (
                      <div className="flex items-center gap-1.5 text-xs text-violet-400">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>{task.progress}%</span>
                      </div>
                    )}
                  </div>
                </div>
                {(task.status === "uploading" || task.status === "processing") && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-violet-500 transition-all duration-200"
                      style={{ width: `${task.progress}%` }}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
