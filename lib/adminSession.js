/* ───── Admin session token ─────
   Shared by middleware.js (which gates the dashboard files) and api/admin/session.js (which issues
   the cookie). One format, one secret, so the two can never disagree about what a valid session is.

   Token = base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload, SESSION_SECRET)).
   Payload: { uid, iat, exp } in seconds. Nothing in it is secret — the signature is what matters.

   Web Crypto only (no node:crypto), so the same file runs wherever Vercel decides to run the
   middleware. Buffer is used for base64url because both runtimes here are Node. */

export const SESSION_COOKIE  = 'admin_session';
export const SESSION_TTL_SEC = 8 * 60 * 60;   // 8 hours, then sign in again

const enc = new TextEncoder();

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'],
  );
}

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
const fromB64url = (s) => Buffer.from(s, 'base64url');

/** The secret must be long and random; refuse to run with a weak one rather than sign with it. */
export function readSecret(env = process.env) {
  const s = env.SESSION_SECRET;
  if (!s || s.length < 32) return null;
  return s;
}

export async function signSession(uid, secret, now = Math.floor(Date.now() / 1000)) {
  const payload = JSON.stringify({ uid, iat: now, exp: now + SESSION_TTL_SEC });
  const body = b64url(enc.encode(payload));
  const sig  = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body));
  return `${body}.${b64url(new Uint8Array(sig))}`;
}

/** Returns the payload for a valid, unexpired token, or null. Never throws. */
export async function verifySession(token, secret, now = Math.floor(Date.now() / 1000)) {
  try {
    if (!token || !secret) return null;
    const dot = token.indexOf('.');
    if (dot < 1) return null;
    const body = token.slice(0, dot), sig = token.slice(dot + 1);
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const payload = JSON.parse(fromB64url(body).toString('utf8'));
    if (typeof payload.uid !== 'string' || typeof payload.exp !== 'number') return null;
    if (payload.exp <= now) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Value of one cookie from a Cookie header, or null. */
export function readCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/** Does this Request carry a valid admin session cookie? */
export async function requestHasSession(request, env = process.env) {
  const secret = readSecret(env);
  if (!secret) return false;
  const token = readCookie(request.headers.get('cookie'), SESSION_COOKIE);
  const payload = await verifySession(token, secret);
  if (!payload) return false;
  // The cookie was issued for one UID; if the admin account changes, old cookies stop working.
  return !env.ADMIN_UID || payload.uid === env.ADMIN_UID;
}

/** Set-Cookie header values. `secure` is false only for plain-http local dev. */
export function sessionCookie(token, secure = true) {
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${SESSION_TTL_SEC}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}
export function clearSessionCookie(secure = true) {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}
