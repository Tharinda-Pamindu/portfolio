import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Lanyard, type Finish } from './index';

/* Dev-only playground for <Lanyard /> — open /lanyard-demo.html under `npm run dev`.
   Not part of the production build (it isn't one of the inputs in vite.config.js).
   Query flags, mostly for screenshots: ?top (no hero, About is first), ?flip (auto-flip after 4 s),
   ?finish=matte|holographic|metallic, ?breeze=0 */
const q = new URLSearchParams(location.search);
const FINISHES: Finish[] = ['glossy', 'matte', 'holographic', 'metallic'];

function Demo() {
  const [finish, setFinish] = useState<Finish>((q.get('finish') as Finish) || 'glossy');
  const [clicks, setClicks] = useState(0);
  const card = useRef<{ flip(): void }>(null);
  useEffect(() => {
    if (!q.has('flip')) return;
    const t = setTimeout(() => card.current?.flip(), 4000);
    return () => clearTimeout(t);
  }, []);

  return (
    <main style={{ background: '#050505', color: '#eee', fontFamily: 'system-ui, sans-serif', minHeight: '100vh' }}>
      {!q.has('top') && (
        <section style={{ height: '110vh', display: 'grid', placeItems: 'center', color: '#666' }}>
          Scroll down — the card drops when the About section comes into view.
        </section>
      )}
      <section style={{ padding: '0 6vw 20vh' }}>
        <h2 style={{ margin: 0, padding: '32px 0 16px', letterSpacing: '0.2em', fontSize: 14, color: '#CCFF00' }}>ABOUT</h2>
        {/* The divider line: the lanyard's top edge sits on it */}
        <div style={{ borderTop: '1px solid #333', position: 'relative' }}>
          <div style={{ position: 'absolute', inset: 0, padding: '48px 0', maxWidth: 420, lineHeight: 1.6, color: '#aaa' }}>
            <p>This text and button sit behind the canvas and stay clickable.</p>
            <button onClick={() => setClicks((n) => n + 1)} style={{ padding: '10px 16px' }}>
              Clicked {clicks} times
            </button>
            <p style={{ marginTop: 24 }}>
              {FINISHES.map((f) => (
                <button key={f} onClick={() => setFinish(f)} style={{ marginRight: 8, padding: '6px 10px', opacity: f === finish ? 1 : 0.55 }}>
                  {f}
                </button>
              ))}
            </p>
          </div>
          <Lanyard
            ref={card}
            name="Tharinda Wickramasinghe"
            roles={['Full-stack Developer', 'AI/ML Engineer']}
            location="Ratnapura, Sri Lanka"
            email="contact@tharinda-wickramasinghe.me"
            phone="+94 70 116 9524"
            site="tharinda-wickramasinghe.me"
            photo="/tharinda.webp"
            finish={finish}
            anchor={{ x: 0.68, y: 0 }}
            breeze={q.has('breeze') ? Number(q.get('breeze')) : 1}
          />
        </div>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Demo /></StrictMode>);
