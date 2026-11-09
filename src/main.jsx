import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

// THREE.Clock was deprecated in three r168+ in favour of THREE.Timer.
// @react-three/fiber v9 still uses it internally — known upstream issue tracked at:
// https://github.com/pmndrs/react-three-fiber/issues/3309
// Suppress only this specific warning until r3f ships a patch.
const _warn = console.warn.bind(console)
console.warn = (...args) => {
  if (typeof args[0] === 'string' && args[0].includes('THREE.Clock')) return
  _warn(...args)
}

// No client-side router any more: the public site is one page, and the admin panel is a separate
// Vite entry (admin.html → src/admin/) served by middleware.js at a path only the owner knows.
// Nothing in this bundle knows that path or imports that code.
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
