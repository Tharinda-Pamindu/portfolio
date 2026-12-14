import { next, rewrite } from '@vercel/functions';
import { requestHasSession } from './lib/adminSession.js';

/* ───── Routing Middleware: the admin gate ─────
   Runs on Vercel before the static files and before the SPA rewrite in vercel.json.

   The admin panel is a second Vite page (admin.html) whose files the build puts under
   /assets/admin/, with the dashboard itself under /assets/admin/private/. This file decides who
   gets what:

     /<ADMIN_PATH>                 → serves admin.html (the login shell). Only here.
     /assets/admin/private/*       → the dashboard code: needs a valid session cookie, else 404.
     /assets/admin/*               → the login shell's own js/css: served (it contains only the form).
     /admin.html, /tharinda/admin  → 404. The old route and the real file name both say nothing.

   ADMIN_PATH unset → the panel is unreachable (fail closed). The session cookie is issued by
   api/admin/session.js after a server-side check of the Firebase ID token and UID.

   The matcher is static (it can't read env), so the last pattern covers every extension-less path
   except `/` itself — that is where the secret path lives. Everything else falls through fast. */

export const config = {
  runtime: 'nodejs',
  matcher: [
    '/admin.html',
    '/tharinda/admin',
    '/assets/admin/:path*',
    '/((?!api/|assets/|_vercel/|.*\\.[A-Za-z0-9]+$).+)',
  ],
};

const PRIVATE_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cache-Control': 'private, no-store',
};

const notFound = () =>
  new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...PRIVATE_HEADERS } });

// "/console-x7/" and "console-x7" both mean "/console-x7". Must have at least one path segment.
function normalizePath(p) {
  if (!p) return null;
  const clean = '/' + p.trim().replace(/^\/+|\/+$/g, '');
  return clean === '/' ? null : clean;
}

export default async function middleware(request) {
  const url  = new URL(request.url);
  const path = normalizePath(url.pathname) ?? '/';
  const adminPath = normalizePath(process.env.ADMIN_PATH);

  // The login shell, only at the secret path
  if (adminPath && path === adminPath) {
    return rewrite(new URL('/admin.html', request.url), { headers: PRIVATE_HEADERS });
  }

  // The dashboard chunk(s): session cookie or nothing
  if (path.startsWith('/assets/admin/private/')) {
    return (await requestHasSession(request)) ? next({ headers: PRIVATE_HEADERS }) : notFound();
  }

  // The login shell's own js/css: public, but never indexed
  if (path.startsWith('/assets/admin/')) {
    return next({ headers: { 'X-Robots-Tag': PRIVATE_HEADERS['X-Robots-Tag'] } });
  }

  // The real file name and the old route
  if (path === '/admin.html' || path === '/tharinda/admin') return notFound();

  return next();
}
