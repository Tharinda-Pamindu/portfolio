import React from 'react';
import Card3D from './components/Card3D';
import Terminal from './components/Terminal';

function App() {
  const currentDate = new Date().toLocaleString("en-US", {
    month: "numeric", day: "numeric", year: "numeric", 
    hour: "numeric", minute: "numeric", second: "numeric"
  });

  return (
    <div className="app-container">
      <div className="scanlines"></div>
      
      <header className="header">
        <div>
          <h1>Tharinda Pamindu</h1>
          <p>Software Developer</p>
        </div>
        <div className="featured">
          Featured on <span>Portfolio</span> ↗
        </div>
      </header>

      <main className="pane-left">
        <div style={{ position: 'absolute', width: '100%', height: '100%' }}>
          <Card3D />
        </div>
        <div style={{ position: 'absolute', bottom: '15%', color: '#00ff41', fontFamily: '"Space Mono", monospace' }}>
          [Interactive 3D Card]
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
  );
}

export default App;
