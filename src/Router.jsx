import { useState, useEffect } from 'react'
import App from './App.jsx'
import AdminPage from './components/AdminPage.jsx'

// ── Lightweight path-based router ──
// Lives in its own file so `main.jsx` exports nothing but the entry side effects — a component
// defined in the entry file breaks Fast Refresh (react-refresh/only-export-components).
export default function Router() {
  const [path, setPath] = useState(window.location.pathname)

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // Admin route
  if (path === '/tharinda/admin') return <AdminPage />

  // Default: portfolio
  return <App />
}
