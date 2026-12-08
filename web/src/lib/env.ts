export interface ServerEnv {
  MONGODB_URI: string;
  PYROGRAM_WORKER_URL: string;
  PYROGRAM_INTERNAL_API_KEY: string;
}

export function getServerEnv(): ServerEnv {
  const MONGODB_URI = process.env.MONGODB_URI?.trim();
  const PYROGRAM_WORKER_URL = process.env.PYROGRAM_WORKER_URL?.trim();
  const PYROGRAM_INTERNAL_API_KEY =
    process.env.PYROGRAM_INTERNAL_API_KEY?.trim();

  const missing: string[] = [];
  if (!MONGODB_URI) missing.push("MONGODB_URI");
  if (!PYROGRAM_WORKER_URL) missing.push("PYROGRAM_WORKER_URL");
  if (!PYROGRAM_INTERNAL_API_KEY) missing.push("PYROGRAM_INTERNAL_API_KEY");

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(", ")}. Copy .env.example to .env.local and fill in your credentials.`
    );
  }

  return {
    MONGODB_URI: MONGODB_URI!,
    PYROGRAM_WORKER_URL: PYROGRAM_WORKER_URL!.replace(/\/+$/, ""),
    PYROGRAM_INTERNAL_API_KEY: PYROGRAM_INTERNAL_API_KEY!,
  };
}
