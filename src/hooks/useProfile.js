import { useState, useEffect } from 'react';
import { doc, getDoc, collection, getDocs, query, orderBy } from 'firebase/firestore';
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

export function useProfile() {
  const [data, setData]       = useState(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);

  useEffect(() => {
    async function fetchAll() {
      try {
        // Fetch sequentially or handle promises so one failure doesn't crash all of them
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

        const profileRaw  = await loadProfileDoc('main');
        const aboutRaw    = await loadProfileDoc('about');
        const skillRaw    = await loadCollection('skill');
        const projects    = await loadCollection('project');
        const experience  = await loadCollection('experience');
        const certs       = await loadCollection('certification');
        const education   = await loadCollection('education');
        const sudoRaw     = await loadOtherDoc('sudo', 'content');

        // Format skills to A->Z sorted
        const skills = skillRaw
          .map(d => ({ category: d.id, items: d.name ?? d.items ?? '' }))
          .sort((a, b) => a.category.localeCompare(b.category));

        setData({
          ...DEFAULTS,
          ...profileRaw,
          about:          aboutRaw,
          skills:         skills.length     ? skills         : DEFAULTS.skills,
          projects:       projects.length   ? projects       : DEFAULTS.projects,
          experience:     experience.length ? experience     : DEFAULTS.experience,
          certifications: certs.length      ? certs          : DEFAULTS.certifications,
          education:      education.length  ? education      : DEFAULTS.education,
          sudo:           sudoRaw           ? sudoRaw        : DEFAULTS.sudo,
        });
      } catch (err) {
        console.error('Critical Firestore fetch error:', err);
        setError(err);
      } finally {
        setLoading(false);
      }
    }

    fetchAll();
  }, []);

  return { data, loading, error };
}
