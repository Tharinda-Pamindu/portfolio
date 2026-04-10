import React, { useState, useEffect, useRef } from 'react';

export default function Terminal() {
  const [history, setHistory] = useState([
    { text: "SYSTEM BOOT... [OK]", type: "system" },
    { text: "tharinda@portfolio:~$ welcome", type: "command" },
    { text: "Hi, I'm Tharinda Wickramasinghe, a Software Developer.", type: "output" },
    { text: "Welcome to my interactive portfolio terminal!", type: "output" },
    { text: "Type 'help' to see available commands.", type: "output" }
  ]);
  const [input, setInput] = useState('');
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history]);

  const handleCommand = (e) => {
    e.preventDefault();
    if (!input.trim()) return;

    const newHistory = [...history, { text: `tharinda@portfolio:~$ ${input}`, type: "command" }];
    
    const cmd = input.trim().toLowerCase();
    
    // Command logic
    switch(cmd) {
      case 'help':
        newHistory.push({ text: "  help       - Show available commands", type: "output" });
        newHistory.push({ text: "  about      - Display information about me", type: "output" });
        newHistory.push({ text: "  projects   - View my recent work", type: "output" });
        newHistory.push({ text: "  skills     - List my technical skills", type: "output" });
        newHistory.push({ text: "  experience - Show my work history", type: "output" });
        newHistory.push({ text: "  contact    - Get my contact information", type: "output" });
        newHistory.push({ text: "  clear      - Clear the terminal screen", type: "output" });
        break;
      case 'about':
        newHistory.push({ text: "I'm a passionate developer creating interactive web experiences.", type: "output" });
        newHistory.push({ text: "I specialize in React, Vite, and Three.js.", type: "output" });
        break;
      case 'projects':
        newHistory.push({ text: "> Project 1: 3D Interactive Portfolio", type: "output" });
        newHistory.push({ text: "  Tech: React, Three.js, TailwindCSS", type: "output" });
        newHistory.push({ text: "> Project 2: E-Commerce Dashboard", type: "output" });
        newHistory.push({ text: "  Tech: Next.js, Node.js, PostgreSQL", type: "output" });
        break;
      case 'skills':
        newHistory.push({ text: "Frontend: React, Next.js, HTML/CSS, Three.js, Framer Motion", type: "output" });
        newHistory.push({ text: "Backend: Node.js, Express, Python", type: "output" });
        newHistory.push({ text: "Tools: Git, Docker, Figma", type: "output" });
        break;
      case 'experience':
        newHistory.push({ text: "[2023 - Present] Software Developer @ Tech Corp", type: "output" });
        newHistory.push({ text: "  - Built responsive real-time dashboards", type: "output" });
        newHistory.push({ text: "[2021 - 2023] Junior Front-End Dev @ Web Studio", type: "output" });
        newHistory.push({ text: "  - Developed interactive UIs and optimized performance", type: "output" });
        break;
      case 'contact':
        newHistory.push({ text: "Email: tharinda@example.com", type: "output" });
        newHistory.push({ text: "LinkedIn: linkedin.com/in/tharinda-pamindu", type: "output" });
        newHistory.push({ text: "GitHub: github.com/tharinda", type: "output" });
        break;
      case 'clear':
        setHistory([]);
        setInput('');
        return;
      case 'sudo':
        newHistory.push({ text: "Nice try. This incident will be reported.", type: "output" });
        break;
      default:
        newHistory.push({ text: `Command not found: ${cmd}. Type 'help' for available commands.`, type: "output" });
    }

    setHistory(newHistory);
    setInput('');
  };

  return (
    <div className="terminal-wrapper" style={{
      border: '1px solid #00ff41',
      borderRadius: '8px',
      padding: '20px',
      backgroundColor: 'var(--panel-bg)',
      boxShadow: 'var(--border-glow)',
      height: '60vh',
      maxWidth: '800px',
      width: '100%',
      display: 'flex',
      flexDirection: 'column',
      fontFamily: '"Space Mono", monospace'
    }}>
      <div className="terminal-commands" style={{
        color: '#00ff41',
        marginBottom: '20px',
        borderBottom: '1px solid #00ff41',
        paddingBottom: '10px'
      }}>
        help | about | projects | skills | experience | contact | sudo | clear
      </div>
      
      <div className="terminal-history" style={{
        flex: 1,
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        marginBottom: '10px',
        whiteSpace: 'pre-wrap'
      }}>
        {history.map((line, i) => (
          <div key={i} style={{ 
            color: line.type === 'system' ? '#888' : '#00ff41',
            opacity: line.type === 'system' ? 0.7 : 1
          }}>
            {line.text}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={handleCommand} style={{ display: 'flex', alignItems: 'center' }}>
        <span style={{ marginRight: '10px', whiteSpace: 'nowrap' }}>tharinda@portfolio:~$</span>
        <input 
          type="text" 
          value={input}
          onChange={(e) => setInput(e.target.value)}
          autoFocus
          style={{
            flex: 1,
            background: 'transparent',
            border: 'none',
            color: '#00ff41',
            outline: 'none',
            fontFamily: '"Space Mono", monospace',
            fontSize: '1rem',
            width: '100%'
          }}
        />
      </form>
    </div>
  );
}
