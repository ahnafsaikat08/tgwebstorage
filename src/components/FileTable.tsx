"use client";

import { useState } from "react";
import {
  Check,
  Download,
  Eye,
  File as FileIcon,
  FileArchive,
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Trash2,
} from "lucide-react";
import { formatFileSize } from "@/lib/file-utils";
import type { FileCategoryValue, FileItem, StorageEngine } from "@/types/file";

interface FileTableProps {
  files: FileItem[];
  loading: boolean;
  deletingId: string | null;
  onPreview: (file: FileItem) => void;
  onDelete: (file: FileItem) => void;
  onCopyLink: (file: FileItem) => void;
}

function CategoryIcon({ category }: { category: FileCategoryValue }) {
  switch (category) {
    case "image":
      return <ImageIcon className="h-4 w-4 text-emerald-400" />;
    case "video":
      return <Film className="h-4 w-4 text-violet-400" />;
    case "document":
      return <FileText className="h-4 w-4 text-sky-400" />;
    case "archive":
      return <FileArchive className="h-4 w-4 text-amber-400" />;
    default:
      return <FileIcon className="h-4 w-4 text-slate-400" />;
  }
}

function EngineBadge({ engine }: { engine: StorageEngine }) {
  if (engine === "pyrogram") {
    return (
      <span className="inline-flex w-fit items-center rounded bg-violet-500/15 px-1.5 py-0.5 text-[11px] font-medium text-violet-300 ring-1 ring-violet-500/30">
        Pyrogram
      </span>
    );
  }
  return (
    <span className="inline-flex w-fit items-center rounded bg-sky-500/10 px-1.5 py-0.5 text-[11px] font-medium text-sky-300 ring-1 ring-sky-500/20">
      Bot API
    </span>
  );
}

function formatUploadDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function truncateFileId(fileId: string): string {
  if (fileId.length <= 16) return fileId;
  return `${fileId.slice(0, 8)}…${fileId.slice(-6)}`;
}

export function FileTable({
  files,
  loading,
  deletingId,
  onPreview,
  onDelete,
  onCopyLink,
}: FileTableProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = (file: FileItem) => {
    onCopyLink(file);
    setCopiedId(file.id);
    window.setTimeout(() => {
      setCopiedId((current) => (current === file.id ? null : current));
    }, 2000);
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/50 py-16 text-slate-400">
        <Loader2 className="mb-3 h-6 w-6 animate-spin text-sky-400" />
        <p className="text-sm">Loading files from MongoDB...</p>
      </div>
    );
  }

  if (files.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/40 px-6 py-16 text-center">
        <FileIcon className="mb-3 h-8 w-8 text-slate-600" />
        <p className="text-sm font-medium text-slate-300">No files found</p>
        <p className="mt-1 text-xs text-slate-500">
          Upload files above or adjust your search and category filter.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-800 bg-slate-950/60 text-xs font-semibold tracking-wide text-slate-400 uppercase">
              <th className="px-4 py-3.5">File</th>
              <th className="px-4 py-3.5">Type</th>
              <th className="px-4 py-3.5">Size</th>
              <th className="px-4 py-3.5">Engine &amp; Refs</th>
              <th className="px-4 py-3.5">Uploaded</th>
              <th className="px-4 py-3.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {files.map((file) => {
              const isDeleting = deletingId === file.id;
              const isCopied = copiedId === file.id;
              const downloadUrl = `/api/files/${file.id}/download?download=1`;

              return (
                <tr key={file.id} className="transition hover:bg-slate-800/35">
                  <td className="max-w-xs px-4 py-3.5">
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-800/90 ring-1 ring-slate-700/60">
                        <CategoryIcon category={file.category} />
                      </div>
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onPreview(file)}
                          className="block max-w-[230px] truncate text-left font-medium text-slate-100 hover:text-sky-400"
                          title={file.file_name}
                        >
                          {file.file_name}
                        </button>
                        <p className="truncate text-xs text-slate-500">
                          {file.mime_type}
                        </p>
                      </div>
                    </div>
                  </td>

                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <span className="inline-flex items-center rounded-md bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-300 capitalize">
                      {file.category}
                    </span>
                  </td>

                  <td className="px-4 py-3.5 whitespace-nowrap text-slate-300">
                    {formatFileSize(file.file_size)}
                  </td>

                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-1.5">
                        <EngineBadge engine={file.storage_engine} />
                        <span className="inline-flex items-center rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
                          msg #{file.message_id}
                        </span>
                      </div>
                      {file.file_id && (
                        <span
                          className="inline-flex w-fit items-center rounded bg-slate-800/60 px-1.5 py-0.5 font-mono text-[11px] text-slate-400"
                          title={file.file_id}
                        >
                          {truncateFileId(file.file_id)}
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="px-4 py-3.5 whitespace-nowrap text-xs text-slate-400">
                    {formatUploadDate(file.uploaded_at)}
                  </td>

                  <td className="px-4 py-3.5 whitespace-nowrap text-right">
                    <div className="inline-flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => onPreview(file)}
                        className="rounded-lg p-2 text-slate-300 transition hover:bg-slate-800 hover:text-sky-400"
                        title="Preview"
                        aria-label={`Preview ${file.file_name}`}
                      >
                        <Eye className="h-4 w-4" />
                      </button>

                      <a
                        href={downloadUrl}
                        download={file.file_name}
                        className="rounded-lg p-2 text-slate-300 transition hover:bg-slate-800 hover:text-emerald-400"
                        title="Download"
                        aria-label={`Download ${file.file_name}`}
                      >
                        <Download className="h-4 w-4" />
                      </a>

                      <button
                        type="button"
                        onClick={() => handleCopy(file)}
                        className="rounded-lg p-2 text-slate-300 transition hover:bg-slate-800 hover:text-amber-300"
                        title="Copy Download Link"
                        aria-label={`Copy link for ${file.file_name}`}
                      >
                        {isCopied ? (
                          <Check className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <Link2 className="h-4 w-4" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onDelete(file)}
                        disabled={isDeleting}
                        className="rounded-lg p-2 text-slate-300 transition hover:bg-rose-500/15 hover:text-rose-400 disabled:opacity-50"
                        title="Delete from Telegram & MongoDB"
                        aria-label={`Delete ${file.file_name}`}
                      >
                        {isDeleting ? (
                          <Loader2 className="h-4 w-4 animate-spin text-rose-400" />
                        ) : (
                          <Trash2 className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
