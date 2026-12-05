import { getPyrogramEnv } from "./env";
import { TelegramApiError } from "./telegram";

const WORKER_API_TIMEOUT_MS = 30_000;
const WORKER_TRANSFER_TIMEOUT_MS = 30 * 60 * 1000; // 30 min for up to 2 GB MTProto transfers

interface WorkerErrorPayload {
  error?: string;
  detail?: string;
  code?: string;
  retryAfter?: number;
}

async function parseWorkerError(
  res: Response,
  fallbackMessage: string
): Promise<TelegramApiError> {
  let payload: WorkerErrorPayload = {};
  try {
    payload = (await res.json()) as WorkerErrorPayload;
  } catch {
    // Non-JSON error response
  }

  const message = payload.error || payload.detail || fallbackMessage;
  const code =
    payload.code ||
    (res.status === 429
      ? "TELEGRAM_FLOOD_WAIT"
      : res.status === 401
        ? "PYROGRAM_INVALID_SESSION"
        : res.status === 413
          ? "TELEGRAM_FILE_TOO_LARGE"
          : "PYROGRAM_WORKER_ERROR");

  return new TelegramApiError(message, res.status, code, payload.retryAfter);
}

function handleWorkerFetchError(err: unknown, action: string): never {
  if (err instanceof TelegramApiError) {
    throw err;
  }
  if (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  ) {
    throw new TelegramApiError(
      `Pyrogram ${action} timed out.`,
      504,
      "PYROGRAM_TIMEOUT"
    );
  }
  throw new TelegramApiError(
    err instanceof Error
      ? `Pyrogram worker ${action} failed: ${err.message}`
      : `Pyrogram worker ${action} failed.`,
    502,
    "PYROGRAM_UNREACHABLE"
  );
}

export interface PyrogramUploadResult {
  chat_id: string;
  message_id: number;
  file_id?: string | null;
  file_name: string;
  mime_type: string;
  file_size: number;
}

export async function forwardUploadToPyrogram(
  body: ReadableStream<Uint8Array>,
  contentType: string,
  contentLength?: string | null
): Promise<PyrogramUploadResult> {
  const { PYROGRAM_WORKER_URL, PYROGRAM_INTERNAL_API_KEY } = getPyrogramEnv();

  const headers: Record<string, string> = {
    "x-api-key": PYROGRAM_INTERNAL_API_KEY,
    "content-type": contentType,
  };
  if (contentLength) {
    headers["content-length"] = contentLength;
  }

  try {
    const init: RequestInit & { duplex: "half" } = {
      method: "POST",
      headers,
      body,
      duplex: "half",
      signal: AbortSignal.timeout(WORKER_TRANSFER_TIMEOUT_MS),
    };

    const res = await fetch(`${PYROGRAM_WORKER_URL}/upload`, init);
    if (!res.ok) {
      throw await parseWorkerError(
        res,
        `Pyrogram upload failed (HTTP ${res.status}).`
      );
    }

    return (await res.json()) as PyrogramUploadResult;
  } catch (err) {
    handleWorkerFetchError(err, "upload");
  }
}

export async function getPyrogramFileStream(
  chatId: string,
  messageId: number
): Promise<{
  body: ReadableStream<Uint8Array>;
  contentLength: string | null;
  contentType: string | null;
}> {
  const { PYROGRAM_WORKER_URL, PYROGRAM_INTERNAL_API_KEY } = getPyrogramEnv();

  try {
    const res = await fetch(
      `${PYROGRAM_WORKER_URL}/download/${encodeURIComponent(chatId)}/${messageId}`,
      {
        method: "GET",
        headers: {
          "x-api-key": PYROGRAM_INTERNAL_API_KEY,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(WORKER_TRANSFER_TIMEOUT_MS),
      }
    );

    if (!res.ok || !res.body) {
      throw await parseWorkerError(
        res,
        `Pyrogram stream failed (HTTP ${res.status}).`
      );
    }

    return {
      body: res.body,
      contentLength: res.headers.get("content-length"),
      contentType: res.headers.get("content-type"),
    };
  } catch (err) {
    handleWorkerFetchError(err, "download");
  }
}

export async function deletePyrogramMessage(
  chatId: string,
  messageId: number
): Promise<{
  deletedInTelegram: boolean;
  alreadyMissing: boolean;
}> {
  const { PYROGRAM_WORKER_URL, PYROGRAM_INTERNAL_API_KEY } = getPyrogramEnv();

  try {
    const res = await fetch(
      `${PYROGRAM_WORKER_URL}/messages/${encodeURIComponent(chatId)}/${messageId}`,
      {
        method: "DELETE",
        headers: {
          "x-api-key": PYROGRAM_INTERNAL_API_KEY,
        },
        signal: AbortSignal.timeout(WORKER_API_TIMEOUT_MS),
      }
    );

    if (!res.ok) {
      throw await parseWorkerError(
        res,
        `Pyrogram delete failed (HTTP ${res.status}).`
      );
    }

    return (await res.json()) as {
      deletedInTelegram: boolean;
      alreadyMissing: boolean;
    };
  } catch (err) {
    handleWorkerFetchError(err, "delete");
  }
}
