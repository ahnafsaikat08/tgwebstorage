export interface ServerEnv {
  MONGODB_URI: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_CHANNEL_ID: string;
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
