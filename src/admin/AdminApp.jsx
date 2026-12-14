import React, { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { signInWithEmailAndPassword, signOut, onAuthStateChanged } from 'firebase/auth';
import { auth } from '../firebase';
import './admin.css';

/* ───── Admin login shell ─────
   This is everything a visitor to the secret ADMIN_PATH can receive without a session: a sign-in
   form and the code that turns a Firebase sign-in into a server session. The dashboard itself is a
   separate chunk under assets/admin/private/, which middleware.js only serves with a valid session
   cookie — so until the server has said "this is the admin", the dashboard code does not exist
   as far as the browser is concerned.

   Flow: Firebase sign-in → POST /api/admin/session with the ID token → server verifies the token
   and the UID, sets an httpOnly cookie → lazy-import the dashboard. */

const AdminDashboard = lazy(() => import('./private/AdminDashboard.jsx'));

const SESSION_URL = '/api/admin/session';

// Same-origin, custom header, JSON — a cross-site form post can't produce this request, which is
// the CSRF defence on top of the cookie's SameSite=Strict.
const sessionFetch = (method, body) =>
  fetch(SESSION_URL, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
    body: body ? JSON.stringify(body) : undefined,
  });

// Resolves 'ok' | 'denied' | 'error'. Plain `vite` dev has no /api, so a dev-only fallback lets
// the dashboard load there (nothing gates the chunk without middleware anyway); `vercel dev` runs
// the real endpoint and takes the normal path.
async function establishSession(user) {
  try {
    const idToken = await user.getIdToken(/* forceRefresh */ true);
    const res = await sessionFetch('POST', { idToken });
    if (res.status === 204) return 'ok';
    if (res.status === 403) return 'denied';
    if (import.meta.env.DEV) {
      console.warn(`[admin] session endpoint answered ${res.status} — continuing because this is a dev build`);
      return 'ok';
    }
    return 'error';
  } catch (err) {
    if (import.meta.env.DEV) {
      console.warn('[admin] session endpoint unreachable — continuing because this is a dev build', err);
      return 'ok';
    }
    return 'error';
  }
}

function Toast({ msg, type, onDone }) {
  useEffect(() => { const t = setTimeout(onDone, 3000); return () => clearTimeout(t); }, [onDone]);
  return <div className={`admin-toast admin-toast--${type}`}>{type === 'success' ? '✓' : '✗'} {msg}</div>;
}

function Centered({ children }) {
  return (
    <div className="admin-page admin-login">
      <div className="admin-login__card" style={{ textAlign: 'center' }}>{children}</div>
    </div>
  );
}

export default function AdminApp() {
  const [user, setUser]           = useState(undefined);   // undefined = auth state unknown yet
  const [sessionUid, setSessionUid] = useState(null);      // uid the server has issued a session for
  const [error, setError]         = useState('');
  const [toast, setToast]         = useState(null);
  const showToast = useCallback((msg, type) => setToast({ msg, type }), []);

  useEffect(() => onAuthStateChanged(auth, (u) => setUser(u)), []);

  // Derived, not stored: a Firebase sign-in only counts once the server has vouched for this uid.
  const session = !user ? 'none' : sessionUid === user.uid ? 'ok' : 'pending';

  // A signed-in Firebase user is not yet an admin session. Ask the server, which checks the UID.
  // State is only set from the async callback, never synchronously in the effect body.
  useEffect(() => {
    if (!user || sessionUid === user.uid) return;
    let alive = true;
    establishSession(user).then(async (result) => {
      if (!alive) return;
      if (result === 'ok') { setSessionUid(user.uid); return; }
      // Not the admin, or the server couldn't say so — drop the Firebase sign-in either way, so a
      // non-admin account never sits "logged in" on this page.
      await signOut(auth);
      if (alive) setError(result === 'denied' ? 'Invalid email or password.' : 'Could not start a session. Try again.');
    });
    return () => { alive = false; };
  }, [user, sessionUid]);

  const handleLogout = async () => {
    try { await sessionFetch('DELETE'); } catch { /* cookie expires on its own */ }
    setSessionUid(null);
    await signOut(auth);
  };

  if (user === undefined) {
    return <Centered><span className="admin-spinner" /> Checking auth...</Centered>;
  }

  if (!user || session !== 'ok') {
    return (
      <div className="admin-page">
        <LoginForm
          busy={session === 'pending'}
          externalError={error}
          onError={setError}
          showToast={showToast}
        />
        {toast && <Toast {...toast} onDone={() => setToast(null)} />}
      </div>
    );
  }

  return (
    <Suspense fallback={<Centered><span className="admin-spinner" /> Loading console...</Centered>}>
      <AdminDashboard user={user} onLogout={handleLogout} />
    </Suspense>
  );
}

// ── Login form ──
function LoginForm({ busy, externalError, onError, showToast }) {
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading]   = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email || !password) return;
    setLoading(true);
    onError('');
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      showToast('Signed in — starting session', 'success');
    } catch (err) {
      // One message for every credential failure: don't tell a guesser which half was wrong
      const messages = {
        'auth/user-not-found':     'Invalid email or password.',
        'auth/wrong-password':     'Invalid email or password.',
        'auth/invalid-credential': 'Invalid email or password.',
        'auth/invalid-email':      'Invalid email or password.',
        'auth/too-many-requests':  'Too many attempts. Try again later.',
      };
      onError(messages[err.code] || 'Sign-in failed. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const disabled = loading || busy;
  return (
    <div className="admin-login">
      <div className="admin-login__card">
        <h1 className="admin-login__title">⌘ Console</h1>
        <p className="admin-login__subtitle">Sign in to continue</p>
        <form className="admin-login__form" onSubmit={handleSubmit}>
          <div className="admin-input-group">
            <label htmlFor="admin-email">Email</label>
            <input id="admin-email" className="admin-input" type="email" autoComplete="username"
              value={email} onChange={e => setEmail(e.target.value)} autoFocus />
          </div>
          <div className="admin-input-group">
            <label htmlFor="admin-password">Password</label>
            <input id="admin-password" className="admin-input" type="password" autoComplete="current-password"
              value={password} onChange={e => setPassword(e.target.value)} />
          </div>
          <button className="admin-btn admin-btn--primary" type="submit" disabled={disabled}>
            {disabled ? <><span className="admin-spinner" /> {busy ? 'Starting session...' : 'Signing in...'}</> : 'Sign In →'}
          </button>
          {externalError && <div className="admin-error" role="alert">{externalError}</div>}
        </form>
      </div>
    </div>
  );
}
