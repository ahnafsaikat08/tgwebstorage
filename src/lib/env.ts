import { DEFAULT_PYROGRAM_THRESHOLD_BYTES } from "./file-utils";

export interface ServerEnv {
  MONGODB_URI: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_CHANNEL_ID: string;
}

export interface PyrogramEnv {
  PYROGRAM_WORKER_URL: string;
  PYROGRAM_INTERNAL_API_KEY: string;
  PYROGRAM_THRESHOLD_BYTES: number;
}

export function getServerEnv(): ServerEnv {
  const MONGODB_URI = process.env.MONGODB_URI?.trim();
  const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const TELEGRAM_CHANNEL_ID = process.env.TELEGRAM_CHANNEL_ID?.trim();

  const missing: string[] = [];
  if (!MONGODB_URI) missing.push("MONGODB_URI");
  if (!TELEGRAM_BOT_TOKEN) missing.push("TELEGRAM_BOT_TOKEN");
  if (!TELEGRAM_CHANNEL_ID) missing.push("TELEGRAM_CHANNEL_ID");

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(", ")}. Copy .env.example to .env.local and fill in your credentials.`
    );
  }

  return {
    MONGODB_URI: MONGODB_URI!,
    TELEGRAM_BOT_TOKEN: TELEGRAM_BOT_TOKEN!,
    TELEGRAM_CHANNEL_ID: TELEGRAM_CHANNEL_ID!,
  };
}

export function isPyrogramConfigured(): boolean {
  return Boolean(
    process.env.PYROGRAM_WORKER_URL?.trim() &&
      process.env.PYROGRAM_INTERNAL_API_KEY?.trim()
  );
}

export function getPyrogramThresholdBytes(): number {
  const raw = process.env.PYROGRAM_THRESHOLD_BYTES?.trim();
  if (!raw) return DEFAULT_PYROGRAM_THRESHOLD_BYTES;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return DEFAULT_PYROGRAM_THRESHOLD_BYTES;
  }
  return parsed;
}

export function getPyrogramEnv(): PyrogramEnv {
  const url = process.env.PYROGRAM_WORKER_URL?.trim();
  const apiKey = process.env.PYROGRAM_INTERNAL_API_KEY?.trim();

  if (!url || !apiKey) {
    throw new Error(
      "Pyrogram worker is not configured. Set PYROGRAM_WORKER_URL and PYROGRAM_INTERNAL_API_KEY in .env.local."
    );
  }

  return {
    PYROGRAM_WORKER_URL: url.replace(/\/+$/, ""),
    PYROGRAM_INTERNAL_API_KEY: apiKey,
    PYROGRAM_THRESHOLD_BYTES: getPyrogramThresholdBytes(),
  };
}
