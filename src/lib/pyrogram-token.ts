import crypto from "node:crypto";
import { getPyrogramEnv } from "./env";

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function signPayload(payload: Record<string, unknown>, secret: string): string {
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto
    .createHmac("sha256", secret)
    .update(payloadB64)
    .digest();
  return `${payloadB64}.${base64UrlEncode(sig)}`;
}

export function createPyrogramUploadToken(ttlSeconds = 1800): {
  uploadUrl: string;
  token: string;
} {
  const { PYROGRAM_WORKER_URL, PYROGRAM_INTERNAL_API_KEY } = getPyrogramEnv();
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const token = signPayload(
    { action: "upload", exp },
    PYROGRAM_INTERNAL_API_KEY
  );
  return {
    uploadUrl: `${PYROGRAM_WORKER_URL}/upload`,
    token,
  };
}

export function createPyrogramDownloadUrl(params: {
  chatId: string;
  messageId: number;
  fileName: string;
  mimeType: string;
  download: boolean;
  ttlSeconds?: number;
}): string {
  const { PYROGRAM_WORKER_URL, PYROGRAM_INTERNAL_API_KEY } = getPyrogramEnv();
  const exp = Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? 300);
  const token = signPayload(
    {
      action: "download",
      chat_id: params.chatId,
      message_id: params.messageId,
      file_name: params.fileName,
      mime_type: params.mimeType,
      download: params.download,
      exp,
    },
    PYROGRAM_INTERNAL_API_KEY
  );

  const url = new URL(
    `${PYROGRAM_WORKER_URL}/download/${encodeURIComponent(params.chatId)}/${params.messageId}`
  );
  url.searchParams.set("token", token);
  return url.toString();
}
