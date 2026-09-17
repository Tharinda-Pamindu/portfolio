import { useState, useEffect } from 'react';
import { doc, getDoc, collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';

// Fallback data shown while loading or if Firestore is unavailable
const DEFAULTS = {
  name:      'Tharinda Wickramasinghe',
  title:     'Full-stack Developer and AI/ML Engineer',
  location:  'Ratnapura, Sri Lanka',
  idNo:      '123456',
  email:     'contact@tharinda-wickramasinghe.me',
  phone:     '+94 70 116 9524',
  validThru: '10-04-2026',
  status:    'ACTIVE',
  website:   'tharinda-wickramasinghe.me',
  skills:     [],
  projects:   [],
  experience: [],
  certifications: [],
  education:  [],
  about:      {},
  sudo:       null,
};

/* ───── Loaders ─────
   Each one catches its own error, so one failing collection doesn't take the rest with it. */
const loadCollection = async (collName) => {
  try {
    const snap = await getDocs(collection(db, collName));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (e) {
    console.error(`Failed to load ${collName}:`, e.message);
    return [];
  }
};

const loadProfileDoc = async (docName) => {
  try {
    const snap = await getDoc(doc(db, 'profile', docName));
    return snap.exists() ? snap.data() : {};
  } catch (e) {
    console.error(`Failed to load profile/${docName}:`, e.message);
    return {};
  }
};

const loadOtherDoc = async (collName, docName) => {
  try {
    const snap = await getDoc(doc(db, collName, docName));
    return snap.exists() ? snap.data() : null;
  } catch (e) {
    console.error(`Failed to load ${collName}/${docName}:`, e.message);
    return null;
  }
};

async function fetchAll() {
  // In parallel: they don't depend on each other, and each already handles its own failure
  const [profileRaw, aboutRaw, skillRaw, projects, experience, certs, education, sudoRaw] =
    await Promise.all([
      loadProfileDoc('main'),
      loadProfileDoc('about'),
      loadCollection('skill'),
      loadCollection('project'),
      loadCollection('experience'),
      loadCollection('certification'),
      loadCollection('education'),
      loadOtherDoc('sudo', 'content'),
    ]);

  // Format skills to A->Z sorted
  const skills = skillRaw
    .map(d => ({ category: d.id, items: d.name ?? d.items ?? '' }))
    .sort((a, b) => a.category.localeCompare(b.category));

  return {
    ...DEFAULTS,
    ...profileRaw,
    about:          aboutRaw,
    skills:         skills.length     ? skills         : DEFAULTS.skills,
    projects:       projects.length   ? projects       : DEFAULTS.projects,
    experience:     experience.length ? experience     : DEFAULTS.experience,
    certifications: certs.length      ? certs          : DEFAULTS.certifications,
    education:      education.length  ? education      : DEFAULTS.education,
    sudo:           sudoRaw           ? sudoRaw        : DEFAULTS.sudo,
  };
}

/* ───── Shared fetch ─────
   `useProfile` is called independently by App, Terminal and Card3D. Without this cache each of
   them ran the whole sequence, so one page load cost ~24 Firestore reads instead of 8. The
   PROMISE is cached rather than the result, so a component that mounts while the first fetch is
   still in flight joins it instead of starting a second one. */
let profilePromise = null;

function loadProfile() {
  if (!profilePromise) {
    profilePromise = fetchAll().catch((err) => {
      profilePromise = null;   // a failed load shouldn't be cached — let a later mount retry
      throw err;
    });
  }
  return profilePromise;
}

export function useProfile() {
  const [data, setData]       = useState(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);

  useEffect(() => {
    let alive = true;
    loadProfile()
      .then((merged) => { if (alive) setData(merged); })
      .catch((err) => {
        console.error('Critical Firestore fetch error:', err);
        if (alive) setError(err);
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  return { data, loading, error };
}
