import { useCallback, useSyncExternalStore } from 'react';

const STORAGE_KEY = 'theme';

// The theme lives on <html data-theme>, set before first paint by index.html.
// Every useTheme() subscriber re-renders when setTheme() changes it.
const listeners = new Set();

const getTheme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getTheme);

  const setTheme = useCallback((next) => {
    if (next !== 'light' && next !== 'dark') return;
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage blocked (private mode etc.) — the switch still works for this visit
    }
    listeners.forEach((listener) => listener());
  }, []);

  return { theme, setTheme };
}
