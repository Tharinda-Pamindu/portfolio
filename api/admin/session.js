import { ALLOWED_ORIGINS } from '../../lib/allowedOrigins.js';
import {
  readSecret, signSession, requestHasSession, sessionCookie, clearSessionCookie,
} from '../../lib/adminSession.js';

/* ───── Admin session endpoint ─────
   POST   {idToken}  → verifies the Firebase ID token server-side, checks the UID is the admin's,
                       and sets the httpOnly session cookie that middleware.js looks for.   204
   GET               → is there a valid session on this request?                           204 / 404
   DELETE            → clears the cookie.                                                   204

   Firebase handles the password check and its own brute-force throttling; this endpoint is the
   step that turns "some Firebase account signed in" into "the admin may load the dashboard".
   Everything that isn't a well-formed call from our own page is a 404, so the endpoint doesn't
   announce itself. A POST with a token that fails verification is a 403, because the login page
   needs to tell "not the admin" apart from "the server is down". */

const RATE_MAX    = 10;              // session attempts per IP...
const RATE_WINDOW = 15 * 60_000;     // ...per 15 minutes
const hits = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 500) {
    for (const [key, times] of hits) {
      if (!times.length || now - times[times.length - 1] > RATE_WINDOW) hits.delete(key);
    }
  }
  return recent.length > RATE_MAX;
}

// Firebase Auth REST: a valid ID token comes back with its account; anything else is a 400.
// No firebase-admin / service account needed — the project's public API key is enough here.
async function lookupUid(idToken, apiKey) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  if (!r.ok) return null;
  const data = await r.json();
  return data?.users?.[0]?.localId ?? null;
}

const notFound = (res) => res.status(404).send('Not found');

// Node-style req → a fetch Request-ish object, so lib/adminSession.js can read the cookie the same
// way the middleware does.
const asRequest = (req) => ({ headers: { get: (k) => req.headers[k.toLowerCase()] ?? null } });

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  // Must come from our own page: right Origin, and the custom header a cross-site form can't set
  const origin = req.headers.origin;
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) return notFound(res);
  if (req.headers['x-requested-with'] !== 'fetch') return notFound(res);

  const secure = !origin.startsWith('http://localhost');
  const secret = readSecret();
  if (!secret) {
    console.error('SESSION_SECRET is missing or shorter than 32 characters — admin sessions disabled');
    return notFound(res);
  }

  if (req.method === 'GET') {
    return (await requestHasSession(asRequest(req))) ? res.status(204).end() : notFound(res);
  }

  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', clearSessionCookie(secure));
    return res.status(204).end();
  }

  if (req.method !== 'POST') return notFound(res);

  const ip =
    (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
  if (rateLimited(ip)) {
    res.setHeader('Retry-After', '900');
    return res.status(429).json({ error: 'Too many attempts' });
  }

  const idToken  = req.body?.idToken;
  const apiKey   = process.env.VITE_FIREBASE_API_KEY;
  const adminUid = process.env.ADMIN_UID;
  if (typeof idToken !== 'string' || !idToken || idToken.length > 4096) return notFound(res);
  if (!apiKey || !adminUid) {
    console.error('VITE_FIREBASE_API_KEY or ADMIN_UID is missing — admin sessions disabled');
    return notFound(res);
  }

  try {
    const uid = await lookupUid(idToken, apiKey);
    if (!uid || uid !== adminUid) {
      console.warn(`admin session refused for uid=${uid ?? 'invalid-token'} ip=${ip}`);
      return res.status(403).json({ error: 'Forbidden' });
    }
    res.setHeader('Set-Cookie', sessionCookie(await signSession(uid, secret), secure));
    return res.status(204).end();
  } catch (error) {
    console.error('admin session error:', error);
    return res.status(500).json({ error: 'Session failed' });
  }
}
