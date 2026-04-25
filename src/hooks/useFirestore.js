import { useState, useCallback } from 'react';
import { doc, setDoc, deleteDoc, collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';

/**
 * Reusable hook for Firestore write operations.
 * Used by the Admin panel to create, update, and delete documents.
 */
export function useFirestore() {
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState(null);

  /** Create or overwrite a document at collection/docId */
  const saveDocument = useCallback(async (collectionName, docId, data) => {
    setLoading(true);
    setError(null);
    try {
      await setDoc(doc(db, collectionName, docId), data);
      return true;
    } catch (err) {
      console.error(`Failed to save ${collectionName}/${docId}:`, err);
      setError(err.message);
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  /** Delete a document */
  const deleteDocument = useCallback(async (collectionName, docId) => {
    setLoading(true);
    setError(null);
    try {
      await deleteDoc(doc(db, collectionName, docId));
      return true;
    } catch (err) {
      console.error(`Failed to delete ${collectionName}/${docId}:`, err);
      setError(err.message);
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  /** Load all documents from a collection */
  const loadCollection = useCallback(async (collectionName) => {
    setLoading(true);
    setError(null);
    try {
      const snap = await getDocs(collection(db, collectionName));
      return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (err) {
      console.error(`Failed to load ${collectionName}:`, err);
      setError(err.message);
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  /** Load a single document */
  const loadDocument = useCallback(async (collectionName, docId) => {
    setLoading(true);
    setError(null);
    try {
      const { getDoc } = await import('firebase/firestore');
      const snap = await getDoc(doc(db, collectionName, docId));
      return snap.exists() ? snap.data() : null;
    } catch (err) {
      console.error(`Failed to load ${collectionName}/${docId}:`, err);
      setError(err.message);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  return { saveDocument, deleteDocument, loadCollection, loadDocument, loading, error };
}
