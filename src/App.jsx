import React, { useState, useEffect, lazy, Suspense } from 'react';
const Card3D = lazy(() => import('./components/Card3D'));
import Terminal from './components/Terminal';
import Preloader from './components/Preloader';
import { useProfile } from './hooks/useProfile';
import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';

const formatDate = () => new Date().toLocaleString("en-US", {
  month: "numeric", day: "numeric", year: "numeric",
  hour: "numeric", minute: "numeric", second: "numeric"
});

function App() {
  const [ready, setReady]             = useState(false);
  const [currentDate, setCurrentDate] = useState(formatDate);
  const [isMobile, setIsMobile]       = useState(window.innerWidth <= 900);
  const [cardOpen, setCardOpen]       = useState(false);   // mobile only: the badge in an overlay
  const { data: profile }             = useProfile();

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 900);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Mobile ID-card overlay: Esc closes it, the page behind doesn't scroll while it is open
  const showCard = isMobile && cardOpen;
  useEffect(() => {
    if (!showCard) return;
    const onKey = (e) => { if (e.key === 'Escape') setCardOpen(false); };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [showCard]);

  // Tick every second so the clock stays live
  useEffect(() => {
    const timer = setInterval(() => setCurrentDate(formatDate()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
      {/* Preloader sits outside app-container and covers the entire viewport.
          Card3D renders its Canvas immediately (off-screen behind the preloader),
          so useProgress inside Preloader can track its real loading progress. */}
      <Preloader onComplete={() => setReady(true)} isMobile={isMobile} />

      {/* Skip-to-content link for keyboard / screen reader users */}
      <a
        href="#terminal-region"
        style={{
          position: 'absolute', left: '-9999px', top: 'auto',
          width: 1, height: 1, overflow: 'hidden',
        }}
        onFocus={e => { e.target.style.left = '1rem'; e.target.style.width = 'auto'; e.target.style.height = 'auto'; }}
        onBlur={e => { e.target.style.left = '-9999px'; e.target.style.width = '1px'; e.target.style.height = '1px'; }}
      >
        Skip to terminal
      </a>

      <div className="app-container" style={{ opacity: ready ? 1 : 0, transition: 'opacity 0.5s ease' }}>
        <div className="grain" aria-hidden="true"></div>
        <div className="scanlines" aria-hidden="true"></div>
        
        <header className="header" role="banner" aria-label="Site header">
          <div>
            <h1>{profile?.name ?? 'Tharinda Wickramasinghe'}</h1>
            <p>{profile?.title ?? 'Full-stack Developer and AI/ML Engineer'}</p>
          </div>
        </header>

        {!isMobile && (
          <main id="main-content" className="pane-left" aria-label="3D ID card">
            <div style={{ position: 'absolute', width: '100%', height: '100%' }}>
              <Suspense fallback={null}>
                {/* `ready` starts the intro drop once the preloader has finished */}
                <Card3D started={ready} />
              </Suspense>
            </div>
          </main>
        )}

        <aside id="terminal-region" className="pane-right" aria-label="Interactive terminal">
          <Terminal />
        </aside>

        <footer className="footer">
          <p>Copyright (C) Tharinda Wickramasinghe. All rights reserved.</p>
          <span>{currentDate}</span>
        </footer>
      </div>

      {/* Mobile: the 3D badge has no room beside the terminal, so it is not mounted (see above).
          A button in the bottom-right corner opens it in a full-screen overlay instead; the Card3D
          chunk and the portrait are only fetched when it is first opened. */}
      {isMobile && ready && (
        <>
          {showCard && (
            <div id="id-card-overlay" className="card-overlay" role="dialog" aria-modal="true" aria-label="3D ID card">
              <Suspense fallback={<p className="card-overlay__loading">Loading ID card...</p>}>
                <Card3D started />
              </Suspense>
              <p className="card-overlay__hint" aria-hidden="true">Drag the card to swing it</p>
            </div>
          )}
          <button
            type="button"
            className="card-fab"
            onClick={() => setCardOpen(o => !o)}
            aria-label={showCard ? 'Close ID card' : 'Show ID card'}
            aria-expanded={showCard}
            aria-controls="id-card-overlay"
          >
            {showCard ? (
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2v4" />
                <rect x="5" y="6" width="14" height="16" rx="2.5" />
                <circle cx="12" cy="12.5" r="2.4" />
                <path d="M8.5 18.5c.6-1.7 2-2.5 3.5-2.5s2.9.8 3.5 2.5" />
              </svg>
            )}
          </button>
        </>
      )}

      {/* Vercel Web Analytics + Speed Insights. Mounted here in App, NOT in main.jsx, and the admin
          panel is its own entry (src/admin/main.jsx) that never mounts them, so it is never tracked.
          Both render nothing; off a Vercel deployment their script 404s and nothing breaks.
          debug={false}: in `vite` dev both default to logging every view/vital to the console. */}
      <Analytics debug={false} />
      <SpeedInsights debug={false} />
    </>
  );
}

export default App;
