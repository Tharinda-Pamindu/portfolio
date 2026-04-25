import React, { useState, useEffect, useCallback } from 'react';
import {
  signInWithEmailAndPassword,
  sendSignInLinkToEmail,
  isSignInWithEmailLink,
  signInWithEmailLink,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';
import { auth } from '../firebase';
import { useFirestore } from '../hooks/useFirestore';
import './AdminPage.css';

// ── Config ──
const ADMIN_EMAIL = 'tharindapamindu@gmail.com';

const SECTIONS = [
  { key: 'profile',        label: '⚙ Profile',        type: 'single', collection: 'profile', docId: 'main' },
  { key: 'about',          label: '📝 About',          type: 'single', collection: 'profile', docId: 'about' },
  { key: 'skills',         label: '🛠 Skills',         type: 'multi',  collection: 'skill' },
  { key: 'projects',       label: '📂 Projects',       type: 'multi',  collection: 'project', docIdLabel: 'Project Name' },
  { key: 'experience',     label: '💼 Experience',     type: 'multi',  collection: 'experience' },
  { key: 'certifications', label: '🏅 Certifications', type: 'multi',  collection: 'certification' },
  { key: 'education',      label: '🎓 Education',      type: 'multi',  collection: 'education' },
  { key: 'sudo',           label: '🔒 Sudo',           type: 'single', collection: 'sudo', docId: 'content' },
];

// ── Field schemas per section (matches what useProfile.js reads) ──
// type: 'text' (single-line), 'textarea' (multi-line), 'url' (link)
const FIELD_SCHEMAS = {
  profile: [
    { key: 'name',       label: 'Full Name',     type: 'text' },
    { key: 'title',      label: 'Job Title',      type: 'text' },
    { key: 'location',   label: 'Location',       type: 'text' },
    { key: 'idNo',       label: 'ID Number',      type: 'text' },
    { key: 'email',      label: 'Email',          type: 'text' },
    { key: 'phone',      label: 'Phone',          type: 'text' },
    { key: 'validThru',  label: 'Valid Through',   type: 'text' },
    { key: 'status',     label: 'Status',         type: 'text' },
    { key: 'website',    label: 'Website',        type: 'url' },
    { key: 'Email (work)', label: 'Work Email',   type: 'text' },
    { key: 'Mobile',     label: 'Mobile',         type: 'text' },
    { key: 'Website',    label: 'Website URL',    type: 'url' },
    { key: 'Github',     label: 'GitHub URL',     type: 'url' },
    { key: 'LinkedIn',   label: 'LinkedIn URL',   type: 'url' },
    { key: 'X',          label: 'X (Twitter) URL', type: 'url' },
  ],
  about: [
    { key: 'me', label: 'About Me (use {+} to separate bullet points)', type: 'textarea' },
  ],
  skills: [
    { key: 'name', label: 'Skills (comma-separated)', type: 'text' },
  ],
  projects: [
    { key: 'description',  label: 'Description',     type: 'textarea' },
    { key: 'technologies', label: 'Technologies',     type: 'text' },
    { key: 'github',       label: 'GitHub URL',       type: 'url' },
    { key: 'live_demo',    label: 'Live Demo URL',    type: 'url' },
    { key: 'other',        label: 'Other',            type: 'text' },
  ],
  experience: [
    { key: 'role',        label: 'Role / Title',   type: 'text' },
    { key: 'company',     label: 'Company',        type: 'text' },
    { key: 'period',      label: 'Period',         type: 'text' },
    { key: 'description', label: 'Description',    type: 'textarea' },
  ],
  certifications: [
    { key: 'name',   label: 'Certification Name', type: 'text' },
    { key: 'issuer', label: 'Issued By',           type: 'text' },
    { key: 'year',   label: 'Year / Date',         type: 'text' },
  ],
  education: [
    { key: 'degree', label: 'Degree / Course',  type: 'text' },
    { key: 'school', label: 'Institution',       type: 'text' },
    { key: 'year',   label: 'Year / Period',     type: 'text' },
  ],
  sudo: [
    { key: 'message', label: 'Secret Message', type: 'textarea' },
  ],
};

// ── Toast ──
function Toast({ msg, type, onDone }) {
  useEffect(() => { const t = setTimeout(onDone, 3000); return () => clearTimeout(t); }, [onDone]);
  return <div className={`admin-toast admin-toast--${type}`}>{type === 'success' ? '✓' : '✗'} {msg}</div>;
}

// ── Confirm Dialog ──
function ConfirmDialog({ text, onConfirm, onCancel }) {
  return (
    <div className="admin-confirm-overlay" onClick={onCancel}>
      <div className="admin-confirm-dialog" onClick={e => e.stopPropagation()}>
        <div className="admin-confirm-dialog__title">Confirm Delete</div>
        <div className="admin-confirm-dialog__text">{text}</div>
        <div className="admin-confirm-dialog__actions">
          <button className="admin-btn" onClick={onCancel}>Cancel</button>
          <button className="admin-btn admin-btn--danger" onClick={onConfirm}>Delete</button>
        </div>
      </div>
    </div>
  );
}

// ── Document Form Modal (schema-aware) ──
function DocForm({ title, initialData, initialId, onSave, onCancel, fixedId, sectionKey }) {
  const schema = FIELD_SCHEMAS[sectionKey] || [];
  const schemaKeys = new Set(schema.map(f => f.key));
  const section = SECTIONS.find(s => s.key === sectionKey);

  const [docId, setDocId] = useState(initialId || '');

  // Pre-fill schema fields from initialData
  const [values, setValues] = useState(() => {
    const v = {};
    schema.forEach(f => { v[f.key] = initialData?.[f.key] != null ? String(initialData[f.key]) : ''; });
    return v;
  });

  // Extra custom fields (any field in initialData that's NOT in the schema)
  const [customFields, setCustomFields] = useState(() => {
    if (!initialData) return [];
    return Object.entries(initialData)
      .filter(([k]) => k !== 'id' && !schemaKeys.has(k))
      .map(([k, v]) => ({ key: k, value: String(v ?? '') }));
  });

  const updateValue = (key, val) => setValues(prev => ({ ...prev, [key]: val }));
  const updateCustom = (i, prop, val) => {
    const f = [...customFields]; f[i] = { ...f[i], [prop]: val }; setCustomFields(f);
  };
  const addCustom = () => setCustomFields([...customFields, { key: '', value: '' }]);
  const removeCustom = (i) => setCustomFields(customFields.filter((_, idx) => idx !== i));

  const handleSave = () => {
    const data = {};
    // Schema fields
    schema.forEach(f => { if (values[f.key]?.trim()) data[f.key] = values[f.key].trim(); });
    // Custom fields
    customFields.forEach(f => { if (f.key.trim()) data[f.key.trim()] = f.value; });
    onSave(fixedId || docId.trim(), data);
  };

  const renderInput = (field) => {
    const val = values[field.key] || '';
    if (field.type === 'textarea') {
      return <textarea className="admin-textarea" value={val} onChange={e => updateValue(field.key, e.target.value)} placeholder={field.label} />;
    }
    return <input className="admin-input" type={field.type === 'url' ? 'url' : 'text'} value={val} onChange={e => updateValue(field.key, e.target.value)} placeholder={field.label} />;
  };

  return (
    <div className="admin-form-overlay" onClick={onCancel}>
      <div className="admin-form-modal" onClick={e => e.stopPropagation()}>
        <div className="admin-form-modal__title">{title}</div>
        <div className="admin-form-fields">
          {/* Document ID (for multi-doc sections) */}
          {!fixedId && (
            <div className="admin-input-group">
              <label>{section?.docIdLabel || 'Document ID'}</label>
              <input className="admin-input" value={docId} onChange={e => setDocId(e.target.value)}
                placeholder={sectionKey === 'skills' ? 'e.g. Frontend, Backend, DevOps' : sectionKey === 'projects' ? 'e.g. My Portfolio' : 'auto-generated if empty'}
                disabled={!!initialId} />
            </div>
          )}

          {/* Schema-defined fields */}
          {schema.map(field => (
            <div className="admin-input-group" key={field.key}>
              <label>{field.label}</label>
              {renderInput(field)}
            </div>
          ))}

          {/* Custom fields */}
          {customFields.length > 0 && (
            <div style={{ borderTop: '1px solid rgba(0,255,65,0.1)', paddingTop: '0.8rem', marginTop: '0.4rem' }}>
              <label style={{ fontSize: '0.72rem', color: '#6b7280', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: '0.5rem', display: 'block' }}>Custom Fields</label>
            </div>
          )}
          {customFields.map((f, i) => (
            <div className="admin-form-row" key={`custom-${i}`}>
              <div className="admin-input-group">
                <label>Field Name</label>
                <input className="admin-input" value={f.key} onChange={e => updateCustom(i, 'key', e.target.value)} placeholder="key" />
              </div>
              <div className="admin-input-group" style={{ flex: 2 }}>
                <label>Value</label>
                <input className="admin-input" value={f.value} onChange={e => updateCustom(i, 'value', e.target.value)} placeholder="value" />
              </div>
              <button className="admin-btn admin-btn--danger admin-btn--small" onClick={() => removeCustom(i)} title="Remove">✕</button>
            </div>
          ))}
          <button className="admin-btn admin-btn--small" onClick={addCustom}>+ Add Custom Field</button>
        </div>
        <div className="admin-form-actions">
          <button className="admin-btn" onClick={onCancel}>Cancel</button>
          <button className="admin-btn admin-btn--primary" onClick={handleSave}>Save</button>
        </div>
      </div>
    </div>
  );
}

// ── Section: Single Document ──
function SingleSection({ section, firestore, showToast }) {
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const d = await firestore.loadDocument(section.collection, section.docId);
    setData(d || {});
    setLoaded(true);
  }, [section, firestore]);

  useEffect(() => { load(); }, [load]);

  const handleSave = async (_id, newData) => {
    const ok = await firestore.saveDocument(section.collection, section.docId, newData);
    if (ok) { showToast('Saved successfully', 'success'); setEditing(false); load(); }
    else showToast('Failed to save', 'error');
  };

  if (!loaded) return <div className="admin-empty"><span className="admin-spinner" /> Loading...</div>;

  return (
    <>
      <div className="admin-content__header">
        <h2 className="admin-content__title">{section.label}</h2>
        <button className="admin-btn admin-btn--small" onClick={() => setEditing(true)}>✏ Edit</button>
      </div>
      {data && Object.keys(data).length > 0 ? (
        <div className="admin-card">
          <div className="admin-card__fields">
            {Object.entries(data).map(([k, v]) => (
              <div className="admin-card__field" key={k}>
                <span className="admin-card__field-key">{k}</span>
                <span className="admin-card__field-value">{String(v ?? '')}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="admin-empty">
          <div className="admin-empty__icon">📄</div>
          No data yet. Click Edit to add content.
        </div>
      )}
      {editing && (
        <DocForm title={`Edit ${section.label}`} initialData={data} initialId={section.docId}
          fixedId={section.docId} sectionKey={section.key} onSave={handleSave} onCancel={() => setEditing(false)} />
      )}
    </>
  );
}

// ── Section: Multi Document (Collection) ──
function MultiSection({ section, firestore, showToast }) {
  const [docs, setDocs] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [formMode, setFormMode] = useState(null); // null | 'add' | { doc }
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(async () => {
    const d = await firestore.loadCollection(section.collection);
    setDocs(d);
    setLoaded(true);
  }, [section, firestore]);

  useEffect(() => { load(); }, [load]);

  const handleSave = async (docId, data) => {
    const id = docId || `doc_${Date.now()}`;
    const ok = await firestore.saveDocument(section.collection, id, data);
    if (ok) { showToast('Saved successfully', 'success'); setFormMode(null); load(); }
    else showToast('Failed to save', 'error');
  };

  const handleDelete = async () => {
    if (!deleting) return;
    const ok = await firestore.deleteDocument(section.collection, deleting);
    if (ok) { showToast('Deleted', 'success'); setDeleting(null); load(); }
    else showToast('Failed to delete', 'error');
  };

  if (!loaded) return <div className="admin-empty"><span className="admin-spinner" /> Loading...</div>;

  return (
    <>
      <div className="admin-content__header">
        <h2 className="admin-content__title">{section.label}</h2>
        <button className="admin-btn admin-btn--small admin-btn--primary" onClick={() => setFormMode('add')}>+ Add</button>
      </div>
      {docs.length > 0 ? (
        <div className="admin-cards">
          {docs.map(doc => (
            <div className="admin-card" key={doc.id}>
              <div className="admin-card__header">
                <span className="admin-card__id">ID: {doc.id}</span>
                <div className="admin-card__actions">
                  <button className="admin-btn admin-btn--small" onClick={() => setFormMode(doc)}>✏ Edit</button>
                  <button className="admin-btn admin-btn--small admin-btn--danger" onClick={() => setDeleting(doc.id)}>🗑</button>
                </div>
              </div>
              <div className="admin-card__fields">
                {Object.entries(doc).filter(([k]) => k !== 'id').map(([k, v]) => (
                  <div className="admin-card__field" key={k}>
                    <span className="admin-card__field-key">{k}</span>
                    <span className="admin-card__field-value">{String(v ?? '')}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="admin-empty">
          <div className="admin-empty__icon">📁</div>
          No documents yet. Click + Add to create one.
        </div>
      )}
      {formMode === 'add' && (
        <DocForm title={`Add to ${section.label}`} sectionKey={section.key} onSave={handleSave} onCancel={() => setFormMode(null)} />
      )}
      {formMode && formMode !== 'add' && formMode.id && (
        <DocForm title={`Edit: ${formMode.id}`} initialData={formMode} initialId={formMode.id}
          sectionKey={section.key} onSave={handleSave} onCancel={() => setFormMode(null)} />
      )}
      {deleting && (
        <ConfirmDialog text={`Delete "${deleting}" from ${section.collection}? This cannot be undone.`}
          onConfirm={handleDelete} onCancel={() => setDeleting(null)} />
      )}
    </>
  );
}

// ══════════════════════════════════════════════
//  MAIN ADMIN PAGE
// ══════════════════════════════════════════════
export default function AdminPage() {
  const [user, setUser] = useState(undefined);        // undefined=loading, null=no user
  const [twoFADone, setTwoFADone] = useState(() => sessionStorage.getItem('admin_2fa') === 'true');
  const [activeSection, setActiveSection] = useState('profile');
  const [toast, setToast] = useState(null);

  // Auth state listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => setUser(u));
    return unsub;
  }, []);

  // Check for email link on page load (Step 2 completion)
  useEffect(() => {
    if (isSignInWithEmailLink(auth, window.location.href)) {
      const email = localStorage.getItem('admin_email_for_link');
      if (email) {
        signInWithEmailLink(auth, email, window.location.href)
          .then(() => {
            sessionStorage.setItem('admin_2fa', 'true');
            setTwoFADone(true);
            localStorage.removeItem('admin_email_for_link');
            // Clean URL
            window.history.replaceState(null, '', '/tharinda/admin');
          })
          .catch(err => console.error('Email link sign-in error:', err));
      }
    }
  }, []);

  const showToast = useCallback((msg, type) => setToast({ msg, type }), []);
  const firestore = useFirestore();

  const handleLogout = async () => {
    await signOut(auth);
    sessionStorage.removeItem('admin_2fa');
    setTwoFADone(false);
  };

  // Loading
  if (user === undefined) {
    return <div className="admin-page admin-login"><div className="admin-login__card" style={{ textAlign: 'center' }}><span className="admin-spinner" /> Checking auth...</div></div>;
  }

  // State 1: Login form
  if (!user) {
    return <div className="admin-page"><LoginForm showToast={showToast} />{toast && <Toast {...toast} onDone={() => setToast(null)} />}</div>;
  }

  // State 2: Email not verified (2FA pending)
  if (!twoFADone) {
    return <div className="admin-page"><VerifyScreen user={user} onLogout={handleLogout} showToast={showToast} />{toast && <Toast {...toast} onDone={() => setToast(null)} />}</div>;
  }

  // State 3: Dashboard
  const section = SECTIONS.find(s => s.key === activeSection) || SECTIONS[0];

  return (
    <div className="admin-page">
      <div className="admin-dashboard">
        <aside className="admin-sidebar">
          <div className="admin-sidebar__header">
            <div className="admin-sidebar__brand">⌘ Admin Panel</div>
            <div className="admin-sidebar__user">{user.email}</div>
          </div>
          <nav className="admin-sidebar__nav">
            {SECTIONS.map(s => (
              <div key={s.key}
                className={`admin-sidebar__item ${activeSection === s.key ? 'admin-sidebar__item--active' : ''}`}
                onClick={() => setActiveSection(s.key)}>
                {s.label}
              </div>
            ))}
          </nav>
          <div className="admin-sidebar__footer">
            <button className="admin-sidebar__back" onClick={() => window.location.href = '/'}>← Back to Portfolio</button>
            <button className="admin-btn admin-btn--small admin-btn--danger" onClick={handleLogout}>Logout</button>
          </div>
        </aside>

        <main className="admin-content">
          {section.type === 'single'
            ? <SingleSection key={section.key} section={section} firestore={firestore} showToast={showToast} />
            : <MultiSection key={section.key} section={section} firestore={firestore} showToast={showToast} />
          }
        </main>
      </div>
      {toast && <Toast {...toast} onDone={() => setToast(null)} />}
    </div>
  );
}

// ── Login Form (Step 1) ──
function LoginForm({ showToast }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email || !password) return;
    setLoading(true);
    setError('');

    try {
      console.log('--- DEBUG LOGIN ---');
      console.log('Email:', email.trim());
      console.log('Password Length:', password.length);
      console.log('-------------------');
      
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      if (cred.user.email.toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
        await signOut(auth);
        setError('Access denied. You are not an authorized admin.');
        setLoading(false);
        return;
      }
      // Step 1 passed → send verification link for Step 2
      localStorage.setItem('admin_email_for_link', email.trim());
      
      const linkSettings = {
        url: window.location.origin + '/tharinda/admin',
        handleCodeInApp: true,
      };
      
      await sendSignInLinkToEmail(auth, email.trim(), linkSettings);
      showToast('Verification link sent!', 'success');
    } catch (err) {
      const messages = {
        'auth/user-not-found': 'No account found with this email.',
        'auth/wrong-password': 'Incorrect password.',
        'auth/invalid-credential': 'Invalid email or password.',
        'auth/too-many-requests': 'Too many attempts. Try again later.',
      };
      setError(messages[err.code] || err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="admin-login">
      <div className="admin-login__card">
        <h1 className="admin-login__title">⌘ Admin Access</h1>
        <p className="admin-login__subtitle">Step 1 of 2 — Enter your credentials</p>
        <form className="admin-login__form" onSubmit={handleSubmit}>
          <div className="admin-input-group">
            <label>Email</label>
            <input className="admin-input" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="admin@example.com" autoFocus />
          </div>
          <div className="admin-input-group">
            <label>Password</label>
            <input className="admin-input" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••" />
          </div>
          <button className="admin-btn admin-btn--primary" type="submit" disabled={loading}>
            {loading ? <><span className="admin-spinner" /> Signing in...</> : 'Sign In →'}
          </button>
          {error && <div className="admin-error">{error}</div>}
        </form>
      </div>
    </div>
  );
}

// ── Email Verification Screen (Step 2) ──
function VerifyScreen({ user, onLogout, showToast }) {
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown(c => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const resend = async () => {
    setResending(true);
    try {
      localStorage.setItem('admin_email_for_link', user.email);
      
      const linkSettings = {
        url: window.location.origin + '/tharinda/admin',
        handleCodeInApp: true,
      };
      
      await sendSignInLinkToEmail(auth, user.email, linkSettings);
      showToast('Verification link re-sent!', 'success');
      setCooldown(60);
    } catch (err) {
      showToast('Failed to resend: ' + err.message, 'error');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="admin-verify">
      <div className="admin-verify__card">
        <div className="admin-verify__icon">📧</div>
        <h2 className="admin-verify__title"><span className="admin-verify__pulse" />Step 2 — Verify Your Email</h2>
        <p className="admin-verify__text">
          A verification link has been sent to<br />
          <span className="admin-verify__email">{user.email}</span><br /><br />
          Open your email and click the link to complete login.<br />
          The link will redirect you back here automatically.
        </p>
        <div className="admin-verify__actions">
          <button className="admin-btn" onClick={resend} disabled={resending || cooldown > 0}>
            {cooldown > 0 ? `Resend in ${cooldown}s` : resending ? 'Sending...' : '↻ Resend Link'}
          </button>
          <button className="admin-btn admin-btn--danger" onClick={onLogout}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
