import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";

const COOKIE_NAME = "olw_session";
const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 天免重复输入

function getServerPasscode(): string {
  return (process.env.SITE_PASSCODE || "").trim();
}

function getSigningKey(): Buffer | null {
  const secret = (process.env.SESSION_SECRET || "").trim();
  if (secret.length >= 16) {
    return createHash("sha256").update(`olw-session-key:${secret}`).digest();
  }
  const passcode = getServerPasscode();
  if (!passcode) return null;
  return createHash("sha256").update(`olw-derived-key:${passcode}`).digest();
}

export function isAuthConfigured(): boolean {
  return getServerPasscode().length > 0;
}

/**
 * 恒定时间密码校验（通过 SHA-256 定长摘要 + timingSafeEqual 防止时序攻击与长度泄露）
 */
export function verifyPasscodeSafe(input: string): boolean {
  const expected = getServerPasscode();
  if (!expected || !input) return false;

  const actualHash = createHash("sha256").update(input.trim()).digest();
  const expectedHash = createHash("sha256").update(expected).digest();
  return timingSafeEqual(actualHash, expectedHash);
}

/**
 * 签发带过期时间的 HMAC-SHA256 会话令牌
 */
export function createSessionToken(): string | null {
  const key = getSigningKey();
  if (!key) return null;

  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
  const nonce = randomBytes(12).toString("base64url");
  const payload = `v1.${expiresAt}.${nonce}`;
  const sig = createHmac("sha256", key).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

/**
 * 严格校验请求携带的 HttpOnly Cookie 会话签名与有效期
 */
export function verifySessionRequest(req: Request): boolean {
  const key = getSigningKey();
  if (!key) return false;

  const cookies = parseCookies(req.headers.get("cookie"));
  const token = cookies[COOKIE_NAME];
  if (!token) return false;

  const parts = token.split(".");
  if (parts.length !== 4) return false;
  const [version, expStr, nonce, sig] = parts;
  if (version !== "v1" || !nonce || !sig) return false;

  const expiresAt = Number(expStr);
  if (!Number.isFinite(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) {
    return false;
  }

  const payload = `${version}.${expStr}.${nonce}`;
  const expectedSig = createHmac("sha256", key).update(payload).digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return false;

  return timingSafeEqual(sigBuf, expectedBuf);
}

function isSecureRequest(req: Request): boolean {
  try {
    const url = new URL(req.url);
    return url.protocol === "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1";
  } catch {
    return true;
  }
}

export function buildSessionCookie(token: string, req: Request): string {
  const secureFlag = isSecureRequest(req) ? "; Secure" : "";
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}${secureFlag}`;
}

export function buildClearSessionCookie(req: Request): string {
  const secureFlag = isSecureRequest(req) ? "; Secure" : "";
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`;
}
