import type { FileCategoryValue } from "@/types/file";

export const MAX_TELEGRAM_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB Bot API upload limit
export const MAX_TELEGRAM_DOWNLOAD_BYTES = 20 * 1024 * 1024; // 20 MB Bot API getFile limit
export const MAX_PYROGRAM_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB Pyrogram MTProto limit
export const DEFAULT_PYROGRAM_THRESHOLD_BYTES = 4 * 1024 * 1024; // 4 MB (stays under Vercel 4.5 MB limit)

const ARCHIVE_EXTENSIONS = new Set([
  "zip",
  "rar",
  "7z",
  "tar",
  "gz",
  "bz2",
  "xz",
  "tgz",
  "iso",
]);

const DOCUMENT_EXTENSIONS = new Set([
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "txt",
  "md",
  "csv",
  "json",
  "xml",
  "rtf",
  "odt",
  "ods",
  "odp",
]);

export function categorizeMimeType(
  mimeType: string,
  fileName?: string
): FileCategoryValue {
  const mime = (mimeType || "").toLowerCase();
  const ext = fileName?.split(".").pop()?.toLowerCase() ?? "";

  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";

  if (
    mime.includes("zip") ||
    mime.includes("rar") ||
    mime.includes("7z") ||
    mime.includes("tar") ||
    mime.includes("gzip") ||
    mime.includes("compressed") ||
    ARCHIVE_EXTENSIONS.has(ext)
  ) {
    return "archive";
  }

  if (
    mime === "application/pdf" ||
    mime.startsWith("text/") ||
    mime.includes("document") ||
    mime.includes("spreadsheet") ||
    mime.includes("presentation") ||
    mime.includes("msword") ||
    mime.includes("excel") ||
    mime.includes("powerpoint") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    DOCUMENT_EXTENSIONS.has(ext)
  ) {
    return "document";
  }

  return "other";
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[unitIndex]}`;
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function buildCategoryMongoFilter(
  category: string | null
): Record<string, unknown> | null {
  switch (category) {
    case "image":
      return { mime_type: { $regex: "^image/", $options: "i" } };
    case "video":
      return { mime_type: { $regex: "^video/", $options: "i" } };
    case "archive":
      return {
        $or: [
          {
            mime_type: {
              $regex: "(zip|rar|7z|tar|gzip|compressed)",
              $options: "i",
            },
          },
          {
            file_name: {
              $regex: "\\.(zip|rar|7z|tar|gz|bz2|xz|tgz|iso)$",
              $options: "i",
            },
          },
        ],
      };
    case "document":
      return {
        $or: [
          {
            mime_type: {
              $regex:
                "(^text/|pdf|document|spreadsheet|presentation|msword|excel|powerpoint|application/json|application/xml)",
              $options: "i",
            },
          },
          {
            file_name: {
              $regex:
                "\\.(pdf|docx?|xlsx?|pptx?|txt|md|csv|json|xml|rtf|od[tsp])$",
              $options: "i",
            },
          },
        ],
      };
    default:
      return null;
  }
}
