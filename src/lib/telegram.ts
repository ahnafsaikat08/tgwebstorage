import { getServerEnv } from "./env";
import { MAX_TELEGRAM_UPLOAD_BYTES } from "./file-utils";

const TELEGRAM_API_BASE = "https://api.telegram.org";
const API_TIMEOUT_MS = 25_000;
const TRANSFER_TIMEOUT_MS = 120_000;

export class TelegramApiError extends Error {
  status: number;
  code: string;
  retryAfter?: number;

  constructor(
    message: string,
    status = 502,
    code = "TELEGRAM_API_ERROR",
    retryAfter?: number
  ) {
    super(message);
    this.name = "TelegramApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

interface TelegramResponse<T> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: {
    retry_after?: number;
  };
}

interface TelegramMessage {
  message_id: number;
  document?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
  video?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
  audio?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
  animation?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
  voice?: { file_id: string; mime_type?: string; file_size?: number };
  video_note?: { file_id: string; file_size?: number };
  sticker?: { file_id: string; file_size?: number };
  photo?: Array<{ file_id: string; file_size?: number }>;
}

interface TelegramFile {
  file_id: string;
  file_unique_id: string;
  file_size?: number;
  file_path?: string;
}

function mapTelegramFailure<T>(payload: TelegramResponse<T>, fallbackStatus: number): TelegramApiError {
  const desc = payload.description || "Telegram Bot API request failed.";
  const lower = desc.toLowerCase();
  const tgCode = payload.error_code ?? fallbackStatus;

  if (tgCode === 429 || lower.includes("too many requests")) {
    const retryAfter = payload.parameters?.retry_after ?? 5;
    return new TelegramApiError(
      `Telegram rate limit hit (FloodWait). Retry after ${retryAfter}s.`,
      429,
      "TELEGRAM_FLOOD_WAIT",
      retryAfter
    );
  }

  if (lower.includes("file is too big") || tgCode === 413) {
    return new TelegramApiError(
      "File exceeds Telegram Bot API size limit (50 MB upload / 20 MB download).",
      413,
      "TELEGRAM_FILE_TOO_LARGE"
    );
  }

  if (
    tgCode === 401 ||
    lower.includes("unauthorized") ||
    lower.includes("not found") && lower.includes("bot")
  ) {
    return new TelegramApiError(
      "Invalid TELEGRAM_BOT_TOKEN. Verify your bot token with @BotFather.",
      502,
      "TELEGRAM_INVALID_TOKEN"
    );
  }

  if (
    lower.includes("chat not found") ||
    lower.includes("have no rights") ||
    lower.includes("not enough rights") ||
    lower.includes("need administrator rights") ||
    lower.includes("bot was kicked") ||
    tgCode === 403
  ) {
    return new TelegramApiError(
      "Bot lacks access or admin post/delete permissions in TELEGRAM_CHANNEL_ID.",
      403,
      "TELEGRAM_CHANNEL_PERMISSION"
    );
  }

  return new TelegramApiError(desc, tgCode >= 400 && tgCode < 600 ? tgCode : 502, "TELEGRAM_API_ERROR");
}

function handleFetchError(err: unknown, action: string): never {
  if (err instanceof TelegramApiError) {
    throw err;
  }
  if (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  ) {
    throw new TelegramApiError(
      `Telegram ${action} request timed out.`,
      504,
      "TELEGRAM_TIMEOUT"
    );
  }
  throw new TelegramApiError(
    err instanceof Error ? `Telegram ${action} failed: ${err.message}` : `Telegram ${action} failed.`,
    502,
    "TELEGRAM_NETWORK_ERROR"
  );
}

function extractFileId(message: TelegramMessage): string | null {
  if (message.document?.file_id) return message.document.file_id;
  if (message.video?.file_id) return message.video.file_id;
  if (message.audio?.file_id) return message.audio.file_id;
  if (message.animation?.file_id) return message.animation.file_id;
  if (message.voice?.file_id) return message.voice.file_id;
  if (message.video_note?.file_id) return message.video_note.file_id;
  if (message.sticker?.file_id) return message.sticker.file_id;
  if (message.photo && message.photo.length > 0) {
    return message.photo[message.photo.length - 1].file_id;
  }
  return null;
}

export async function sendDocumentToChannel(file: File): Promise<{
  file_id: string;
  message_id: number;
}> {
  if (file.size === 0) {
    throw new TelegramApiError("Cannot upload an empty (0 byte) file.", 400, "EMPTY_FILE");
  }
  if (file.size > MAX_TELEGRAM_UPLOAD_BYTES) {
    throw new TelegramApiError(
      `File "${file.name}" exceeds the 50 MB Telegram Bot API upload limit.`,
      413,
      "TELEGRAM_FILE_TOO_LARGE"
    );
  }

  const { TELEGRAM_BOT_TOKEN, TELEGRAM_CHANNEL_ID } = getServerEnv();
  const formData = new FormData();
  formData.append("chat_id", TELEGRAM_CHANNEL_ID);
  formData.append("disable_content_type_detection", "true");
  formData.append("document", file, file.name);

  try {
    const response = await fetch(
      `${TELEGRAM_API_BASE}/bot${TELEGRAM_BOT_TOKEN}/sendDocument`,
      {
        method: "POST",
        body: formData,
        signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
      }
    );

    const payload = (await response.json()) as TelegramResponse<TelegramMessage>;
    if (!response.ok || !payload.ok || !payload.result) {
      throw mapTelegramFailure(payload, response.status);
    }

    const fileId = extractFileId(payload.result);
    if (!fileId) {
      throw new TelegramApiError(
        "Telegram did not return a file_id for the uploaded document.",
        502,
        "TELEGRAM_MISSING_FILE_ID"
      );
    }

    return {
      file_id: fileId,
      message_id: payload.result.message_id,
    };
  } catch (err) {
    handleFetchError(err, "upload");
  }
}

export async function getTelegramFileStream(fileId: string): Promise<{
  body: ReadableStream<Uint8Array>;
  contentLength: string | null;
  contentType: string | null;
}> {
  const { TELEGRAM_BOT_TOKEN } = getServerEnv();

  let filePath: string | undefined;

  try {
    const metaUrl = new URL(`${TELEGRAM_API_BASE}/bot${TELEGRAM_BOT_TOKEN}/getFile`);
    metaUrl.searchParams.set("file_id", fileId);

    const metaRes = await fetch(metaUrl.toString(), {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });

    const metaPayload = (await metaRes.json()) as TelegramResponse<TelegramFile>;
    if (!metaRes.ok || !metaPayload.ok || !metaPayload.result) {
      throw mapTelegramFailure(metaPayload, metaRes.status);
    }

    filePath = metaPayload.result.file_path;
    if (!filePath) {
      throw new TelegramApiError(
        "Telegram getFile returned no file_path (path may be unavailable).",
        502,
        "TELEGRAM_MISSING_FILE_PATH"
      );
    }
  } catch (err) {
    handleFetchError(err, "getFile");
  }

  try {
    const fileRes = await fetch(
      `${TELEGRAM_API_BASE}/file/bot${TELEGRAM_BOT_TOKEN}/${filePath}`,
      {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
      }
    );

    if (!fileRes.ok || !fileRes.body) {
      if (fileRes.status === 404) {
        throw new TelegramApiError(
          "Telegram file_path expired or file is no longer available.",
          404,
          "TELEGRAM_FILE_EXPIRED"
        );
      }
      throw new TelegramApiError(
        `Failed to stream file from Telegram (HTTP ${fileRes.status}).`,
        fileRes.status >= 400 && fileRes.status < 600 ? fileRes.status : 502,
        "TELEGRAM_STREAM_ERROR"
      );
    }

    return {
      body: fileRes.body,
      contentLength: fileRes.headers.get("content-length"),
      contentType: fileRes.headers.get("content-type"),
    };
  } catch (err) {
    handleFetchError(err, "file download");
  }
}

export async function deleteChannelMessage(messageId: number): Promise<{
  deletedInTelegram: boolean;
  alreadyMissing: boolean;
}> {
  const { TELEGRAM_BOT_TOKEN, TELEGRAM_CHANNEL_ID } = getServerEnv();

  try {
    const response = await fetch(
      `${TELEGRAM_API_BASE}/bot${TELEGRAM_BOT_TOKEN}/deleteMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: TELEGRAM_CHANNEL_ID,
          message_id: messageId,
        }),
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      }
    );

    const payload = (await response.json()) as TelegramResponse<boolean>;
    if (!response.ok || !payload.ok) {
      const desc = (payload.description || "").toLowerCase();
      if (
        desc.includes("message to delete not found") ||
        desc.includes("message can't be deleted") ||
        desc.includes("message_id_invalid")
      ) {
        return { deletedInTelegram: false, alreadyMissing: true };
      }
      throw mapTelegramFailure(payload, response.status);
    }

    return { deletedInTelegram: true, alreadyMissing: false };
  } catch (err) {
    handleFetchError(err, "deleteMessage");
  }
}
