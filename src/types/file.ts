export type FileCategoryValue =
  | "image"
  | "video"
  | "document"
  | "archive"
  | "other";

export type FileCategory = "all" | FileCategoryValue;

export interface FileItem {
  id: string;
  file_id: string;
  message_id: number;
  file_name: string;
  mime_type: string;
  file_size: number;
  uploaded_at: string;
  category: FileCategoryValue;
}

export interface ApiErrorResponse {
  error: string;
  code?: string;
  retryAfter?: number;
}
