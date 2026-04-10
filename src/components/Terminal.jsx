import React, { useState, useRef, useCallback, useEffect } from 'react';

/* ─────────────────────────────────────────────
   Colour map shared across the component
───────────────────────────────────────────── */
const COLOR = {
  system:  '#8b8fa8',
  command: '#00cfff',
  output:  '#ccffd8',
  header:  '#ffd700',
  dim:     '#4a5568',
  error:   '#ff5555',
};

/* ─────────────────────────────────────────────
   Initial boot lines (shown instantly, no anim)
───────────────────────────────────────────── */
const BOOT = [
  { text: "tharinda@portfolio PowerShell", type: "system" },
  { text: "Copyright (C) Tharinda Wickramasinghe. All rights reserved.", type: "system" },
  { text: "", type: "system" },
  { text: "PS C:\\Users\\Tharinda\\portfolio> welcome", type: "command" },
  { text: "Hi, I'm Tharinda Wickramasinghe — Full Stack & Java Developer.", type: "output" },
  { text: "Welcome to my interactive portfolio terminal!", type: "output" },
  { text: "Type 'help' to see available commands.", type: "output" },
];

/* ─────────────────────────────────────────────
   Build response lines for each command
───────────────────────────────────────────── */
function getResponse(cmd) {
  switch (cmd) {
    case 'help':
      return [
        { text: "NAME                DESCRIPTION", type: 'header' },
        { text: "----                -----------", type: 'header' },
        { text: "help              - Show available commands", type: 'output' },
        { text: "about             - About me", type: 'output' },
        { text: "projects          - View my recent work", type: 'output' },
        { text: "skills            - List my technical skills", type: 'output' },
        { text: "experience        - Show my work history", type: 'output' },
        { text: "contact           - Get my contact information", type: 'output' },
        { text: "clear             - Clear terminal", type: 'output' },
      ];
    case 'about':
      return [
        { text: "  Name    : Tharinda Wickramasinghe", type: 'output' },
        { text: "  Role    : Full Stack & Java Developer", type: 'output' },
        { text: "  Location: Ratnapura, Sri Lanka", type: 'output' },
        { text: "  Passion : Creating immersive 3D web experiences", type: 'output' },
      ];
    case 'projects':
      return [
        { text: "  [1] 3D Interactive Portfolio", type: 'output' },
        { text: "      Stack : React, Vite, Three.js", type: 'dim' },
        { text: "  [2] E-Commerce Dashboard", type: 'output' },
        { text: "      Stack : Next.js, Node.js, PostgreSQL", type: 'dim' },
      ];
    case 'skills':
      return [
        { text: "  Frontend  : React, Next.js, HTML/CSS, Three.js, Framer Motion", type: 'output' },
        { text: "  Backend   : Node.js, Express, Java, Spring Boot", type: 'output' },
        { text: "  Databases : MySQL, PostgreSQL, Firebase", type: 'output' },
        { text: "  Tools     : Git, Docker, Figma, VS Code", type: 'output' },
      ];
    case 'experience':
      return [
        { text: "  [2023–Present]  Software Developer @ Tech Corp", type: 'output' },
        { text: "                  Built responsive real-time dashboards", type: 'dim' },
        { text: "  [2021–2023]     Junior Front-End Dev @ Web Studio", type: 'output' },
        { text: "                  Developed interactive UIs & optimized performance", type: 'dim' },
      ];
    case 'contact':
      return [
        { text: "  Email   : tharindapamindu@gmail.com", type: 'output' },
        { text: "  Phone   : +94 70 116 9524", type: 'output' },
        { text: "  GitHub  : github.com/Tharinda-Pamindu", type: 'output' },
        { text: "  Web     : tharinda-wickramasinghe.me", type: 'output' },
      ];
    case 'sudo':
      return [{ text: "  sudo: command not found. Nice try.", type: 'error' }];
    default:
      return [
        { text: `  '${cmd}' is not recognized as a command.`, type: 'error' },
        { text: "  Type 'help' for available commands.", type: 'dim' },
      ];
  }
}

/* ─────────────────────────────────────────────
   Main Terminal Component
───────────────────────────────────────────── */
export default function Terminal() {
  const [history, setHistory]       = useState(BOOT);
  const [input, setInput]           = useState('');
  const [streaming, setStreaming]   = useState(false);  // disables input during typing
  const [cmdHistory, setCmdHistory] = useState([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const bottomRef  = useRef(null);
  const inputRef   = useRef(null);
  const queueRef   = useRef([]);         // pending lines to animate
  const activeRef  = useRef(false);      // is the typewriter currently running?

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history]);

  /* ── Typewriter engine ── */
  const processQueue = useCallback(() => {
    if (queueRef.current.length === 0) {
      activeRef.current = false;
      setStreaming(false);
      return;
    }

    const line = queueRef.current.shift();

    // Empty / spacer lines: add instantly then keep going
    if (!line.text || line.type === 'spacer') {
      setHistory(prev => [...prev, line]);
      setTimeout(processQueue, 80);
      return;
    }

    // Append an empty shell entry that will be filled char-by-char
    setHistory(prev => [...prev, { ...line, text: '' }]);

    let idx = 0;
    const CHAR_DELAY = 18; // ms per character — feels like fast streaming

    const tick = () => {
      idx++;
      setHistory(prev => {
        const updated = [...prev];
        updated[updated.length - 1] = { ...line, text: line.text.slice(0, idx) };
        return updated;
      });

      if (idx < line.text.length) {
        setTimeout(tick, CHAR_DELAY);
      } else {
        // Line done → next line after a short pause
        setTimeout(processQueue, 60);
      }
    };

    setTimeout(tick, CHAR_DELAY);
  }, []);

  /* ── Enqueue lines and start engine if idle ── */
  const stream = useCallback((lines) => {
    queueRef.current.push(...lines);
    if (!activeRef.current) {
      activeRef.current = true;
      setStreaming(true);
      processQueue();
    }
  }, [processQueue]);

  /* ── Handle submitted command ── */
  const handleCommand = (e) => {
    e.preventDefault();
    if (!input.trim() || streaming) return;

    const raw = input.trim();
    const cmd = raw.toLowerCase();

    setCmdHistory(prev => [raw, ...prev]);
    setHistoryIdx(-1);

    if (cmd === 'clear') {
      setHistory([]);
      setInput('');
      return;
    }

    const response = getResponse(cmd);

    // Add spacer + command line instantly, then stream the response
    setHistory(prev => [
      ...prev,
      { text: '', type: 'spacer' },
      { text: `PS C:\\Users\\Tharinda\\portfolio> ${raw}`, type: 'command' },
    ]);
    setInput('');
    stream(response);
  };

  /* ── ↑ / ↓ for command history ── */
  const handleKeyDown = (e) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const idx = Math.min(historyIdx + 1, cmdHistory.length - 1);
      setHistoryIdx(idx);
      setInput(cmdHistory[idx] ?? '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const idx = Math.max(historyIdx - 1, -1);
      setHistoryIdx(idx);
      setInput(idx === -1 ? '' : cmdHistory[idx]);
    }
  };

  return (
    <div
      className="terminal-wrapper"
      onClick={() => inputRef.current?.focus()}
      style={{
        border: '1px solid rgba(0,255,65,0.25)',
        borderRadius: '10px',
        overflow: 'hidden',
        boxShadow: '0 0 30px rgba(0,255,65,0.15), 0 8px 32px rgba(0,0,0,0.6)',
        height: '78vh',
        maxWidth: '850px',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: '"Space Mono", monospace',
        cursor: 'text',
      }}
    >
      {/* ── Title bar ── */}
      <div style={{
        background: '#1a1b2e',
        padding: '10px 16px',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        borderBottom: '1px solid rgba(255,255,255,0.06)',
        flexShrink: 0,
      }}>
        <div style={{ display: 'flex', gap: '7px' }}>
          {['#ff5f57','#ffbd2e','#28c840'].map(c => (
            <span key={c} style={{ width: 12, height: 12, borderRadius: '50%', background: c, display: 'block' }} />
          ))}
        </div>
        <div style={{
          background: 'rgba(0,255,65,0.08)',
          border: '1px solid rgba(0,255,65,0.2)',
          borderRadius: '6px 6px 0 0',
          padding: '4px 16px',
          fontSize: '0.72rem',
          color: '#00ff41',
          letterSpacing: '0.05em',
        }}>
          tharinda@portfolio — PowerShell
        </div>
      </div>

      {/* ── History ── */}
      <div style={{
        flex: 1,
        background: '#0d0e1a',
        padding: '14px 20px',
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '1px',
      }}>
        {history.map((line, i) => {
          if (line.type === 'spacer' || line.text === '') {
            return <div key={i} style={{ height: '10px' }} />;
          }

          const isLast = !history[i+1] || history[i+1].type === 'spacer' || history[i+1].type === 'command';
          const isLastOutputInBlock = (line.type === 'output' || line.type === 'dim' || line.type === 'error') && isLast;

          return (
            <div
              key={i}
              style={{
                color: COLOR[line.type] ?? COLOR.output,
                fontSize: '0.82rem',
                lineHeight: '1.65',
                marginBottom: isLastOutputInBlock ? '6px' : '0',
                whiteSpace: 'pre-wrap',
              }}
            >
              {line.text}
              {/* Blinking cursor on the last line while streaming */}
              {streaming && i === history.length - 1 && (
                <span style={{ animation: 'term-blink 0.7s steps(1) infinite', color: '#00ff41' }}>█</span>
              )}
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {/* ── Input row ── */}
      <form
        onSubmit={handleCommand}
        style={{
          display: 'flex',
          alignItems: 'center',
          padding: '10px 20px',
          background: '#0d0e1a',
          borderTop: '1px solid rgba(255,255,255,0.05)',
          flexShrink: 0,
          opacity: streaming ? 0.5 : 1,
          transition: 'opacity 0.2s',
        }}
      >
        <span style={{ color: '#00cfff', marginRight: '8px', whiteSpace: 'nowrap', fontSize: '0.82rem' }}>
          PS C:\Users\Tharinda\portfolio&gt;
        </span>
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={streaming}
          autoFocus
          style={{
            flex: 1,
            background: 'transparent',
            border: 'none',
            color: '#ffffff',
            outline: 'none',
            fontFamily: '"Space Mono", monospace',
            fontSize: '0.82rem',
            caretColor: '#00ff41',
          }}
        />
      </form>
    </div>
  );
}
