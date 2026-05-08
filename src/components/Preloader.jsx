import React, { useState, useEffect } from 'react';
import { useProgress } from '@react-three/drei';

// Boot sequence log lines — themed to the portfolio
const BOOT_LINES = [
  { text: 'BIOS v2.3.7 ... [OK]',                      delay: 0   },
  { text: 'Initializing hardware interfaces ...',       delay: 300 },
  { text: 'CPU: Portfolio-Core @ 4.2GHz ... [OK]',      delay: 600 },
  { text: 'Loading GPU drivers ...',                    delay: 900 },
  { text: 'Mounting 3D engine ...',                     delay: 1200 },
  { text: 'Compiling shaders ...',                      delay: 1600 },
  { text: 'Loading assets ...',                         delay: 2000 },
  { text: 'Starting tharinda@portfolio ...',            delay: 2400 },
];

export default function Preloader({ onComplete, isMobile }) {
  const { progress } = useProgress();         // tracks drei / Three.js asset loading
  const [visibleLines, setVisibleLines] = useState([]);
  const [fadeOut, setFadeOut]           = useState(false);
  const [done, setDone]                 = useState(false);

  // Reveal boot lines one by one
  useEffect(() => {
    const timers = BOOT_LINES.map((line, i) =>
      setTimeout(() => {
        setVisibleLines(prev => [...prev, line.text]);
      }, line.delay)
    );
    return () => timers.forEach(clearTimeout);
  }, []);

  // Once 3D assets reach 100% (or if mobile) AND minimum boot time has elapsed, fade out
  useEffect(() => {
    if (progress >= 100 || isMobile) {
      // Give the boot sequence at least 2.8s before allowing exit
      const minWait = setTimeout(() => {
        setFadeOut(true);
        // Remove from DOM after fade animation completes
        setTimeout(() => setDone(true), 800);
      }, Math.max(0, 2800));
      return () => clearTimeout(minWait);
    }
  }, [progress, isMobile]);

  useEffect(() => {
    if (done && onComplete) onComplete();
  }, [done, onComplete]);

  if (done) return null;

  return (
    <div className={`preloader${fadeOut ? ' preloader--fade' : ''}`}>
      {/* Scanline overlay */}
      <div className="preloader__scanlines" />

      {/* Centre content */}
      <div className="preloader__content">

        {/* Logo / identity */}
        <div className="preloader__logo">
          <span className="preloader__logo-bracket">[</span>
          TW
          <span className="preloader__logo-bracket">]</span>
        </div>

        {/* Boot log */}
        <div className="preloader__log" aria-live="polite">
          {visibleLines.map((line, i) => (
            <div key={i} className="preloader__log-line">
              <span className="preloader__prompt">{'> '}</span>
              {line}
            </div>
          ))}
          {/* Blinking cursor while loading */}
          {!fadeOut && (
            <div className="preloader__log-line">
              <span className="preloader__prompt">{'> '}</span>
              <span className="preloader__cursor">█</span>
            </div>
          )}
        </div>

        {/* Progress bar */}
        <div className="preloader__bar-wrap">
          <div
            className="preloader__bar-fill"
            style={{ width: `${isMobile ? 100 : progress}%` }}
          />
        </div>

        {/* Numeric progress */}
        <div className="preloader__pct">
          {Math.round(isMobile ? 100 : progress)}% loaded
        </div>
      </div>
    </div>
  );
}
