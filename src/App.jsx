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
  const { data: profile }             = useProfile();

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 900);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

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
