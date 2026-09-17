import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import Router from './Router.jsx'

// THREE.Clock was deprecated in three r168+ in favour of THREE.Timer.
// @react-three/fiber v9 still uses it internally — known upstream issue tracked at:
// https://github.com/pmndrs/react-three-fiber/issues/3309
// Suppress only this specific warning until r3f ships a patch.
const _warn = console.warn.bind(console)
console.warn = (...args) => {
  if (typeof args[0] === 'string' && args[0].includes('THREE.Clock')) return
  _warn(...args)
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Router />
  </StrictMode>,
)
