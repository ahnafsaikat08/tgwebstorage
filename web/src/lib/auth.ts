export const SESSION_COOKIE_NAME = "tgws_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function getAuthSecret(): string {
  const secret =
    process.env.AUTH_SECRET?.trim() ||
    process.env.PYROGRAM_INTERNAL_API_KEY?.trim();
  if (!secret) {
    throw new Error(
      "Missing AUTH_SECRET (or PYROGRAM_INTERNAL_API_KEY) environment variable."
    );
  }
  return secret;
}

export function getAuthCredentials(): { username: string; password: string } {
  const username = process.env.AUTH_USERNAME?.trim();
  const password = process.env.AUTH_PASSWORD?.trim();
  if (!username || !password) {
    throw new Error(
      "Missing AUTH_USERNAME or AUTH_PASSWORD environment variables."
    );
  }
  return { username, password };
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array {
  const base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function timingSafeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

async function hmacSign(data: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return toBase64Url(new Uint8Array(sig));
}

export function verifyCredentials(username: string, password: string): boolean {
  const expected = getAuthCredentials();
  const userMatch = timingSafeEqualString(username, expected.username);
  const passMatch = timingSafeEqualString(password, expected.password);
  return userMatch && passMatch;
}

export async function createSessionToken(username: string): Promise<string> {
  const secret = getAuthSecret();
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payloadBytes = new TextEncoder().encode(
    JSON.stringify({ u: username, exp })
  );
  const payloadB64 = toBase64Url(payloadBytes);
  const sigB64 = await hmacSign(payloadB64, secret);
  return `${payloadB64}.${sigB64}`;
}

export async function verifySessionToken(
  token: string | undefined | null
): Promise<boolean> {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;

  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  try {
    const secret = getAuthSecret();
    const expectedSig = await hmacSign(payloadB64, secret);
    if (!timingSafeEqualString(sigB64, expectedSig)) {
      return false;
    }

    const decoded = new TextDecoder().decode(fromBase64Url(payloadB64));
    const payload = JSON.parse(decoded) as { u?: string; exp?: number };
    if (
      typeof payload.u !== "string" ||
      typeof payload.exp !== "number" ||
      payload.exp < Math.floor(Date.now() / 1000)
    ) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

export { SESSION_TTL_SECONDS };
