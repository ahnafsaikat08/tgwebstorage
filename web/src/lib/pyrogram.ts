import { getServerEnv } from "./env";

const WORKER_API_TIMEOUT_MS = 30_000;
const WORKER_URL_UPLOAD_TIMEOUT_MS = 30 * 60 * 1000; // 30 min for large remote URLs

export interface PyrogramUploadResult {
  chat_id: string;
  message_id: number;
  file_id?: string | null;
  file_name: string;
  mime_type: string;
  file_size: number;
}

export class PyrogramApiError extends Error {
  status: number;
  code: string;
  retryAfter?: number;

  constructor(
    message: string,
    status = 502,
    code = "PYROGRAM_WORKER_ERROR",
    retryAfter?: number
  ) {
    super(message);
    this.name = "PyrogramApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

interface WorkerErrorPayload {
  error?: string;
  detail?: string;
  code?: string;
  retryAfter?: number;
}

async function parseWorkerError(
  res: Response,
  fallbackMessage: string
): Promise<PyrogramApiError> {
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

  return new PyrogramApiError(message, res.status, code, payload.retryAfter);
}

function handleWorkerFetchError(err: unknown, action: string): never {
  if (err instanceof PyrogramApiError) {
    throw err;
  }
  if (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  ) {
    throw new PyrogramApiError(
      `Pyrogram ${action} timed out.`,
      504,
      "PYROGRAM_TIMEOUT"
    );
  }
  throw new PyrogramApiError(
    err instanceof Error
      ? `Pyrogram worker ${action} failed: ${err.message}`
      : `Pyrogram worker ${action} failed.`,
    502,
    "PYROGRAM_UNREACHABLE"
  );
}

export async function uploadUrlViaPyrogram(
  url: string,
  fileName?: string
): Promise<PyrogramUploadResult> {
  const { PYROGRAM_WORKER_URL, PYROGRAM_INTERNAL_API_KEY } = getServerEnv();

  try {
    const res = await fetch(`${PYROGRAM_WORKER_URL}/upload-url`, {
      method: "POST",
      headers: {
        "x-api-key": PYROGRAM_INTERNAL_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        url,
        ...(fileName ? { file_name: fileName } : {}),
      }),
      signal: AbortSignal.timeout(WORKER_URL_UPLOAD_TIMEOUT_MS),
    });

    if (!res.ok) {
      throw await parseWorkerError(
        res,
        `Pyrogram URL upload failed (HTTP ${res.status}).`
      );
    }

    return (await res.json()) as PyrogramUploadResult;
  } catch (err) {
    handleWorkerFetchError(err, "URL upload");
  }
}

export async function deletePyrogramMessage(
  chatId: string,
  messageId: number
): Promise<{
  deletedInTelegram: boolean;
  alreadyMissing: boolean;
}> {
  const { PYROGRAM_WORKER_URL, PYROGRAM_INTERNAL_API_KEY } = getServerEnv();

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
