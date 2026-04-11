import React, { useState, useEffect } from 'react';
import Card3D from './components/Card3D';
import Terminal from './components/Terminal';
import Preloader from './components/Preloader';
import { useProfile } from './hooks/useProfile';

const formatDate = () => new Date().toLocaleString("en-US", {
  month: "numeric", day: "numeric", year: "numeric",
  hour: "numeric", minute: "numeric", second: "numeric"
});

function App() {
  const [ready, setReady]            = useState(false);
  const [currentDate, setCurrentDate] = useState(formatDate);
  const { data: profile }             = useProfile();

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
      <Preloader onComplete={() => setReady(true)} />

      <div className="app-container" style={{ opacity: ready ? 1 : 0, transition: 'opacity 0.5s ease' }}>
        <div className="scanlines"></div>
        
        <header className="header">
          <div>
            <h1>{profile?.name ?? 'Tharinda Wickramasinghe'}</h1>
            <p>{profile?.title ?? 'Software Developer'}</p>
          </div>
          <div className="featured">
            Featured on <span>Portfolio</span> ↗
          </div>
        </header>

        <main className="pane-left">
          <div style={{ position: 'absolute', width: '100%', height: '100%' }}>
            <Card3D />
          </div>
        </main>

        <aside className="pane-right">
          <Terminal />
        </aside>

        <footer className="footer">
          <p>tharinda@portfolio:~$</p>
          <span>{currentDate}</span>
        </footer>
      </div>
    </>
  );
}

export default App;
