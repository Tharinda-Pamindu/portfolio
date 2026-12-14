# Security Policy

## Supported Versions

Only the latest version of this portfolio is actively maintained and receives security updates.

| Version | Supported          |
| ------- | ------------------ |
| Latest  | ✅ Yes             |
| Older   | ❌ No              |

---

## Reporting a Vulnerability

If you discover a security vulnerability in this project, **please do not open a public GitHub issue**.

Instead, report it responsibly by contacting me directly:

- **Email:** contact@tharinda-wickramasinghe.me
- **Subject line:** `[SECURITY] Vulnerability Report — Portfolio`

I will acknowledge your report within **48 hours** and aim to resolve confirmed vulnerabilities within **7 days**.

---

## Scope

This security policy applies to the following components of this project:

| Component | Description |
|---|---|
| **React Frontend** | Client-side UI built with React 19 + Vite |
| **AI Chat API** | Serverless API route using Google Generative AI (`@google/generative-ai`) |
| **Firebase / Firestore** | Portfolio content storage (read-only from client) |
| **EmailJS Integration** | Project inquiry form submission |
| **Vercel Deployment** | Hosting and serverless function execution |

---

## Security Considerations

### 🔑 API Keys & Secrets

- All sensitive keys (Firebase config, Google AI API key, EmailJS credentials) are stored as **environment variables** and are **never committed to the repository**.
- The `.env` file is listed in `.gitignore`.
- Only the `VITE_` prefixed variables intended for the client are exposed to the browser. Server-side keys (e.g. `GEMINI_API_KEY`) are kept exclusively in the serverless function environment.

### 🤖 AI Chat Endpoint (`/api/chat`)

- User input is validated on both the client and server before being forwarded to the AI model.
- Short, meaningless, or malformed inputs are rejected client-side with a user-friendly message, reducing unnecessary API calls.
- The AI is given a constrained system prompt to prevent prompt injection from making it act outside its intended scope.

### 🔥 Firebase / Firestore

- Firestore security rules are configured to allow **read-only** access to portfolio content from the client.
- **Write access** to Firestore is restricted, server-side by the rules, to a single Firebase Auth UID.
- No user-submitted data is written directly to Firestore from the public site.

### 🔐 Admin panel

- The admin panel is a separate build entry; its code is **not part of the public bundle** and is only
  served at a path configured by a server-side environment variable (`ADMIN_PATH`).
- The dashboard code is served only to requests carrying a valid session cookie. The cookie is issued
  by `/api/admin/session` after the Firebase ID token has been verified server-side and matched
  against the admin UID (`ADMIN_UID`); it is signed (HMAC-SHA256, `SESSION_SECRET`), `httpOnly`,
  `Secure`, `SameSite=Strict`, and expires after 8 hours.
- The session endpoint checks the request `Origin`, requires a custom request header (CSRF), and is
  rate-limited per IP. Requests that don't match return **404**, as do the old admin URL and the
  panel's real file name, so the panel does not announce its existence.
- Admin responses carry `X-Robots-Tag: noindex, nofollow`. The path is deliberately **not** listed in
  `robots.txt` or the sitemap.

### 📧 EmailJS

- The EmailJS **Public Key** is intentionally exposed to the browser (as required by the EmailJS SDK).
- Service ID and Template ID are stored in environment variables.
- Rate limiting and spam prevention rely on EmailJS's built-in protections.

### 🌐 Content Security

- All external links opened from the terminal use `rel="noopener noreferrer"` to prevent tab-napping attacks.
- No `dangerouslySetInnerHTML` is used anywhere in the codebase.

---

## Out of Scope

The following are **not** considered in-scope vulnerabilities for this project:

- Issues in third-party services (Firebase, Vercel, EmailJS, Google AI) themselves.
- Attacks requiring physical access to the server or administrator credentials.
- Social engineering attacks targeting the repository owner.
- Vulnerabilities in dependencies that have no known exploit path in this specific project.

---

## Acknowledgements

Responsible disclosure is greatly appreciated. Security researchers who report valid vulnerabilities will be acknowledged here (with their permission).

---

*This security policy was last updated: July 2026.*
