import React, { useState, useRef, useCallback, useEffect } from 'react';
import { useProfile } from '../hooks/useProfile';
import { useTheme } from '../hooks/useTheme';

/* ─────────────────────────────────────────────
   Colour map shared across the component
───────────────────────────────────────────── */
// (CSS variables — dark/light values live in index.css)
const COLOR = {
  system:  'var(--term-system)',
  command: 'var(--term-command)',
  output:  'var(--term-output)',
  header:  'var(--term-header)',
  dim:     'var(--term-dim)',
  error:   'var(--term-error)',
};

/* ─────────────────────────────────────────────
   Initial boot lines (shown instantly, no anim)
───────────────────────────────────────────── */
const BOOT = [
  { text: "PS C:\\Users\\Tharinda\\portfolio> welcome", type: "command" },
  { text: "Hi, I'm Tharinda Wickramasinghe — Full-stack Developer and AI/ML Engineer.", type: "output" },
  { text: "Welcome to my interactive portfolio terminal!", type: "output" },
  { text: "Type 'help' to see available commands.", type: "output" },
];

// Module-level cache — updated by the Terminal component via useEffect
// so getResponse() (defined outside the component) can access Firestore data
let _profile = null;

/* ─────────────────────────────────────────────
   Inquiry Wizard Questions
───────────────────────────────────────────── */
const INQUIRY_QUESTIONS = [
  { key: 'Client Name', text: "What is your name?" },
  { key: 'Email Address', text: "What is your email address?" },
  { key: 'Project Description', text: "What is your project about?" }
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
        { text: "education         - View my education background", type: 'output' },
        { text: "projects          - View my recent work", type: 'output' },
        { text: "skills            - List my technical skills", type: 'output' },
        { text: "experience        - Show my work history", type: 'output' },
        { text: "certifications    - View my certifications", type: 'output' },
        { text: "contact           - Get my contact information", type: 'output' },
        { text: "inquiry           - Submit a project inquiry", type: 'output' },
        { text: "sudo              - Something special", type: 'output' },
        { text: "theme             - Switch light / dark mode", type: 'output' },
        { text: "clear             - Clear terminal", type: 'output' },
      ];

    case 'about': {
      const aboutText = _profile?.about?.me || _profile?.about?.description || _profile?.about?.text;

      // Shown whenever Firestore gives us nothing usable — the fetch failed, the doc is missing, or
      // the text parses to no lines at all. `useProfile` swallows its own errors and leaves DEFAULTS
      // in place, so "no about text" is the only signal we get that the data layer is down.
      // This was referenced twice below but never defined, so those paths threw a ReferenceError.
      const fallback = [{ text: "  Now I'm sleeping", type: 'dim' }];

      if (!aboutText || typeof aboutText !== 'string') return fallback;

      // Smart Parsing: Convert "{+}" into newline bullet points
      try {
        const parts = aboutText.split('{+}').map(p => p.trim()).filter(Boolean);
        if (!parts.length) return fallback;
        
        // Handle explicit literal '\n' characters just in case the user typed \n manually
        const firstSection = parts[0].replace(/\\n/g, '\n');
        const introSubParts = firstSection.split('\n').map(s => s.trim()).filter(Boolean);
        const res = [];
        for (const p of introSubParts) {
           res.push({ text: `  ${p}`, type: 'output' });
        }

        for (let i = 1; i < parts.length; i++) {
          const section = parts[i].replace(/\\n/g, '\n');
          const subParts = section.split('\n').map(p => p.trim()).filter(Boolean);
          
          if (!subParts.length) continue;
          
          res.push({ text: `    • ${subParts[0]}`, type: 'dim' });

          for (let j = 1; j < subParts.length; j++) {
             res.push({ text: `  ${subParts[j]}`, type: 'output' });
          }
        }
        return res;
      } catch (err) {
        console.error("Error parsing about text:", err);
        return fallback;
      }
    }

    case 'projects': {
      const projects = _profile?.projects ?? [];
      if (!projects.length) return [{ text: "  No projects found. Add them in Firestore!", type: 'dim' }];
      return projects.flatMap((p, i) => {
        const title = p.name || p.title || p.id || 'Project';
        const lines = [{ text: `  [${i + 1}] ${title}`, type: 'output' }];
        
        if ((p.description || p.about) && String(p.description || p.about).trim()) {
          lines.push({ text: `       ${p.description || p.about}`, type: 'system' });
        }

        if ((p.stack || p.technologies) && String(p.stack || p.technologies).trim()) {
           const label = p.stack ? "Stack" : "Technologies";
           lines.push({ text: `       ${label.padEnd(12)}: ${p.stack || p.technologies}`, type: 'dim' });
        }

        for (const [key, val] of Object.entries(p)) {
          if (!['id', 'name', 'title', 'stack', 'technologies', 'description', 'about', 'order'].includes(key)) {
             if (val && String(val).trim() !== '') {
                 // Replace underscores with spaces
                 const cleanKey = key.replace(/_/g, ' ');
                 const formattedKey = cleanKey.charAt(0).toUpperCase() + cleanKey.slice(1);
                 
                 // Identify links
                 const isLink = typeof val === 'string' && (val.startsWith('http://') || val.startsWith('https://') || val.startsWith('www.'));
                 // Ensure valid URL for href
                 const href = isLink ? (val.startsWith('www.') ? `http://${val}` : val) : undefined;
                 
                 lines.push({ 
                     text: isLink ? `       ${formattedKey} ↗` : `       ${formattedKey.padEnd(12)}: ${val}`, 
                     type: isLink ? 'command' : 'dim',
                     link: href
                 });
             }
          }
        }
        if (i < projects.length - 1) lines.push({ text: '', type: 'spacer' });
        return lines;
      });
    }

    case 'skills': {
      const skills = _profile?.skills ?? [];
      if (!skills.length) return [{ text: "  No skills found. Add them in Firestore!", type: 'dim' }];
      // Each skill doc: { category: "Frontend", items: "React, Next.js..." }
      return skills.map(s => ({
        text: `  ${(s.category ?? s.id ?? 'Skill').padEnd(12)}: ${s.items ?? '—'}`,
        type: 'output',
      }));
    }

    case 'experience': {
      const exp = _profile?.experience ?? [];
      if (!exp.length) return [{ text: "  No experience found. Add them in Firestore!", type: 'dim' }];
      return exp.flatMap((e, i) => {
        const title = e.role || e.title || e.position || e.id || 'Experience';
        const lines = [{ text: `  [${i + 1}] ${title}`, type: 'output' }];
        
        if (e.period && String(e.period).trim()) {
          lines.push({ text: `       ${"Period".padEnd(12)}: ${e.period}`, type: 'dim' });
        }
        if ((e.company || e.where) && String(e.company || e.where).trim()) {
          lines.push({ text: `       ${"Company".padEnd(12)}: ${e.company || e.where}`, type: 'dim' });
        }

        // Display remaining custom fields ONLY IF they are not empty
        for (const [key, val] of Object.entries(e)) {
          if (!['id', 'role', 'title', 'position', 'company', 'where', 'description', 'work', 'period', 'order'].includes(key)) {
             if (val && String(val).trim() !== '') {
                 // Replace underscores with spaces for prettier output (e.g. "related_to" -> "Related to")
                 const cleanKey = key.replace(/_/g, ' ');
                 const formattedKey = cleanKey.charAt(0).toUpperCase() + cleanKey.slice(1);
                 lines.push({ text: `       ${formattedKey.padEnd(12)}: ${val}`, type: 'dim' });
             }
          }
        }

        // Add 'work' or 'description' as a paragraph at the end
        if ((e.description || e.work) && String(e.description || e.work).trim()) {
          lines.push({ text: ``, type: 'dim' }); // Empty line for neatness
          lines.push({ text: `       ${e.description || e.work}`, type: 'dim' });
        }
        if (i < exp.length - 1) lines.push({ text: '', type: 'spacer' });
        return lines;
      });
    }

    case 'certifications': {
      const certs = _profile?.certifications ?? [];
      if (!certs.length) return [{ text: "  No certifications found. Add them in Firestore!", type: 'dim' }];
      return certs.flatMap((c, i) => {
        // Fallback to title, or the document ID if they entered the name as the ID
        const title = c.name || c.title || c.id || 'Unknown Certification';
        const lines = [{ text: `  [${i + 1}] ${title}`, type: 'output' }];
        
        if (c.issuer || c.organization) {
          lines.push({ text: `       ${"Issued by".padEnd(12)}: ${c.issuer || c.organization}`, type: 'dim' });
        }
        if (c.year || c.date) {
          lines.push({ text: `       ${"Date".padEnd(12)}: ${c.year || c.date}`, type: 'dim' });
        }

        // Catch any other custom fields they might have added
        for (const [key, val] of Object.entries(c)) {
          if (!['id', 'name', 'title', 'issuer', 'organization', 'year', 'date', 'order'].includes(key)) {
             if (val && String(val).trim() !== '') {
                 const cleanKey = key.replace(/_/g, ' ');
                 const formattedKey = cleanKey.charAt(0).toUpperCase() + cleanKey.slice(1);
                 lines.push({ text: `       ${formattedKey.padEnd(12)}: ${val}`, type: 'dim' });
             }
          }
        }
        if (i < certs.length - 1) lines.push({ text: '', type: 'spacer' });
        return lines;
      });
    }

    case 'education': {
      const edu = _profile?.education ?? [];
      if (!edu.length) return [{ text: "  No education found. Add them in Firestore!", type: 'dim' }];
      return edu.flatMap((e, i) => {
        // Fallback robust names
        const title = e.degree || e.course || e.title || e.name || e.id || 'Unknown Education';
        const lines = [{ text: `  [${i + 1}] ${title}`, type: 'output' }];
        
        if (e.school || e.institution || e.university || e.institute) {
          lines.push({ text: `       ${"Institution".padEnd(12)}: ${e.school || e.institution || e.university || e.institute}`, type: 'dim' });
        }
        if (e.year || e.period || e.date) {
          lines.push({ text: `       ${"Period".padEnd(12)}: ${e.year || e.period || e.date}`, type: 'dim' });
        }

        // Display remaining custom fields
        for (const [key, val] of Object.entries(e)) {
          if (!['id', 'degree', 'course', 'title', 'name', 'school', 'institution', 'university', 'institute', 'year', 'period', 'date', 'order'].includes(key)) {
             if (val && String(val).trim() !== '') {
                 const cleanKey = key.replace(/_/g, ' ');
                 const formattedKey = cleanKey.charAt(0).toUpperCase() + cleanKey.slice(1);
                 lines.push({ text: `       ${formattedKey.padEnd(12)}: ${val}`, type: 'dim' });
             }
          }
        }
        if (i < edu.length - 1) lines.push({ text: '', type: 'spacer' });
        return lines;
      });
    }

    case 'contact': {
      const email = _profile?.['Email (work)'] || _profile?.email || 'contact@tharinda-wickramasinghe.me';
      const mobile = _profile?.Mobile || _profile?.phone || '+94 70 116 9524';
      const web = _profile?.Website || _profile?.website || 'tharinda-wickramasinghe.me';
      
      const github = _profile?.Github || 'https://github.com/Tharinda-Pamindu';
      const linkedin = _profile?.LinkedIn || 'https://www.linkedin.com/in/tharinda-pamindu';
      const xUrl = _profile?.X || 'https://x.com/TharindaPamindu';

      return [
        { text: `  ${"Email".padEnd(8)}: ${email}`, type: 'output' },
        { text: `  ${"Mobile".padEnd(8)}: ${mobile}`, type: 'output' },
        { text: `  ${"Website".padEnd(8)}: ${web}`, type: 'output' },
        { text: `  GitHub ↗`, type: 'command', link: github },
        { text: `  LinkedIn ↗`, type: 'command', link: linkedin },
        { text: `  X ↗`, type: 'command', link: xUrl },
      ];
    }

    case 'sudo': {
      const sudoMsg = _profile?.sudo?.message;
      if (sudoMsg) {
        return [
          { text: "Authenticating user...", type: 'system' },
          { text: "Access granted.", type: 'output' },
          { text: "", type: 'system' },
          { text: `  ${sudoMsg}`, type: 'output' }
        ];
      }
      return [
        { text: "Authenticating user...", type: 'system' },
        { text: "Access granted. (No additional content found).", type: 'output' }
      ];
    }

    default:
      return [
        { text: `  '${cmd}' is not recognized as a command.`, type: 'error' },
        { text: "  Type 'help' for available commands.", type: 'dim' },
      ];
  }
}

/* ─────────────────────────────────────────────
   Isolated streaming line — only THIS re-renders
   per character, not the entire Terminal.
───────────────────────────────────────────── */
function StreamingLine({ line, onDone }) {
  const [text, setText] = useState('');
  const idxRef = useRef(0);
  // Kept in a ref so the typing effect below never restarts just because the parent passed a new
  // `onDone` identity. Assigned in an effect, not during render — writing a ref while rendering is
  // what React's rules of hooks forbid.
  const onDoneRef = useRef(onDone);
  useEffect(() => { onDoneRef.current = onDone; }, [onDone]);

  // No reset of `text`/`idxRef` here: the render site keys this component on `history.length`,
  // which grows by one for every line that finishes, so a new line always gets a fresh mount and
  // therefore fresh state. If that key ever stops changing per line, this effect has to reset both.
  useEffect(() => {
    let cancelled = false;
    // Reduced motion: the whole line lands at once instead of being typed out
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const CHAR_DELAY = reduced ? 0 : 18;

    const tick = () => {
      if (cancelled) return;
      if (reduced) {
        idxRef.current = line.text.length;
        setText(line.text);
        setTimeout(() => { if (!cancelled) onDoneRef.current(); }, 0);
        return;
      }
      idxRef.current++;
      setText(line.text.slice(0, idxRef.current));
      if (idxRef.current < line.text.length) {
        setTimeout(tick, CHAR_DELAY);
      } else {
        setTimeout(() => { if (!cancelled) onDoneRef.current(); }, 60);
      }
    };
    const timerId = setTimeout(tick, CHAR_DELAY);

    return () => { cancelled = true; clearTimeout(timerId); };
  }, [line]); // only re-run when a NEW line is assigned

  const leadingSpaces = (line.text.match(/^( +)/) || ['', ''])[1].length;

  return (
    <div style={{
      color: COLOR[line.type] ?? COLOR.output,
      fontSize: '0.82rem',
      lineHeight: '1.65',
      whiteSpace: 'pre-wrap',
      paddingLeft: leadingSpaces > 0 ? `${leadingSpaces}ch` : undefined,
      textIndent: leadingSpaces > 0 ? `-${leadingSpaces}ch` : undefined,
    }}>
      {line.link ? (
        <>
          <a
            href={line.link}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${line.text.trim()} (opens in new tab)`}
            style={{ color: 'inherit', textDecoration: 'none' }}
          >
            {text}
          </a>
        </>
      ) : text}
      <span style={{ animation: 'term-blink 0.7s steps(1) infinite', color: 'var(--term-caret)' }}>█</span>
    </div>
  );
}

/* ─────────────────────────────────────────────
   Main Terminal Component
───────────────────────────────────────────── */
export default function Terminal() {
  const [history, setHistory]       = useState(BOOT);
  const [input, setInput]           = useState('');
  const [streaming, setStreaming]   = useState(false);
  const [streamingLine, setStreamingLine] = useState(null); // currently animating line
  const [cmdHistory, setCmdHistory] = useState([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [caretPos, setCaretPos]     = useState(0);
  const [inquiryState, setInquiryState] = useState({ active: false, step: 0, answers: {} });
  const { data: profile }           = useProfile();
  const { theme, setTheme }         = useTheme();

  // Keep module-level cache in sync so getResponse() can access it
  useEffect(() => { _profile = profile; }, [profile]);

  const bottomRef   = useRef(null);
  const inputRef    = useRef(null);
  const fakeTextRef = useRef(null);
  const queueRef    = useRef([]);         // pending lines to animate
  const activeRef   = useRef(false);      // is the typewriter currently running?

  const handleCaret = (e) => setCaretPos(e.target.selectionStart || 0);
  const syncScroll = (e) => {
    if (fakeTextRef.current) {
      fakeTextRef.current.style.transform = `translateX(-${e.target.scrollLeft}px)`;
    }
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history]);

  /* ── Typewriter engine (optimized — no per-char history updates) ── */
  const processQueue = useCallback(() => {
    if (queueRef.current.length === 0) {
      activeRef.current = false;
      setStreaming(false);
      setStreamingLine(null);
      return;
    }

    const line = queueRef.current.shift();

    // Empty / spacer lines: add instantly then keep going
    if (!line.text || line.type === 'spacer') {
      setHistory(prev => [...prev, { ...line, type: 'spacer' }]);
      setTimeout(processQueue, 80);
      return;
    }

    // Set the streaming line — StreamingLine component handles per-char animation
    setStreamingLine(line);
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

  const VALID_COMMANDS = ['help', 'about', 'education', 'projects', 'skills', 'experience', 'certifications', 'contact', 'sudo', 'clear', 'inquiry', 'theme'];

  /* ── Handle submitted command ── */
  const handleCommand = async (e) => {
    e.preventDefault();
    if (!input.trim() || streaming) return;

    const raw = input.trim();
    let cmd = raw.toLowerCase();

    // If inquiry mode is active, handle answers
    if (inquiryState.active) {
      if (cmd === 'cancel' || cmd === 'exit') {
        setHistory(prev => [...prev, { text: `> ${raw}`, type: 'command' }, { text: "  Inquiry cancelled.", type: 'error' }]);
        setInquiryState({ active: false, step: 0, answers: {} });
        setInput('');
        return;
      }

      setHistory(prev => [...prev, { text: `> ${raw}`, type: 'command' }]);
      setInput('');

      const newAnswers = { ...inquiryState.answers, [INQUIRY_QUESTIONS[inquiryState.step].key]: raw };
      const nextStep = inquiryState.step + 1;

      if (nextStep < INQUIRY_QUESTIONS.length) {
        setInquiryState({ ...inquiryState, step: nextStep, answers: newAnswers });
        stream([{ text: `  ${INQUIRY_QUESTIONS[nextStep].text}`, type: 'output' }, { text: "  (Type 'cancel' to exit)", type: 'dim' }]);
      } else {
        // Complete! Send to EmailJS
        setInquiryState({ active: false, step: 0, answers: {} });
        stream([{ text: "  Submitting your inquiry...", type: 'system' }]);

        try {
          const serviceId = import.meta.env.VITE_EMAILJS_SERVICE_ID;
          const templateId = import.meta.env.VITE_EMAILJS_TEMPLATE_ID;
          const publicKey = import.meta.env.VITE_EMAILJS_PUBLIC_KEY;

          if (!serviceId || !templateId || !publicKey) {
             throw new Error("EmailJS keys are missing in .env");
          }

          const payload = {
            service_id: serviceId,
            template_id: templateId,
            user_id: publicKey,
            template_params: {
              from_name: newAnswers['Client Name'],
              reply_to: newAnswers['Email Address'],
              message: newAnswers['Project Description']
            }
          };

          const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          
          if (res.ok) {
            stream([{ text: "  ✅ Inquiry submitted successfully! I will get back to you soon.", type: 'output' }]);
          } else {
            const errorText = await res.text();
            stream([{ text: `  ❌ Failed to submit: ${errorText}`, type: 'error' }]);
          }
        } catch (err) {
          stream([{ text: `  ❌ Error: ${err.message}`, type: 'error' }]);
        }
      }
      return;
    }

    // Strip "ask" or "ai" prefix if user still types it
    let question = raw;
    if (cmd.startsWith('ask ') || cmd.startsWith('ai ')) {
      question = raw.replace(/^(ask|ai)\s+/i, '').trim();
      cmd = question.toLowerCase();
    }

    setCmdHistory(prev => [raw, ...prev]);
    setHistoryIdx(-1);

    if (cmd === 'clear') {
      setHistory([]);
      setInput('');
      return;
    }

    // Add spacer + command line instantly
    setHistory(prev => [
      ...prev,
      { text: '', type: 'spacer' },
      { text: `PS C:\\Users\\Tharinda\\portfolio> ${raw}`, type: 'command' },
    ]);
    setInput('');

    // Handle Greetings
    if (cmd === 'hi' || cmd === 'hello' || cmd === 'hey') {
       stream([
         { text: "  Hello there! 👋", type: 'output' },
         { text: "  I'm an AI assistant built into this terminal.", type: 'output' },
         { text: "  Feel free to ask me anything about Tharinda, or type 'help' for standard commands.", type: 'dim' }
       ]);
       return;
    }

    // Theme switch: `theme` shows the current one, `theme light|dark|toggle` changes it
    if (cmd === 'theme' || cmd.startsWith('theme ')) {
      const arg = cmd.slice('theme'.length).trim();
      const usage = { text: "  Usage: theme light | theme dark | theme toggle", type: 'dim' };

      if (!arg) {
        stream([{ text: `  Current theme: ${theme}`, type: 'output' }, usage]);
      } else if (!['light', 'dark', 'toggle'].includes(arg)) {
        stream([{ text: `  Unknown theme '${arg}'.`, type: 'error' }, usage]);
      } else {
        const next = arg === 'toggle' ? (theme === 'light' ? 'dark' : 'light') : arg;
        if (next === theme) {
          stream([{ text: `  Theme is already ${next}.`, type: 'dim' }]);
        } else {
          setTheme(next);
          stream([{ text: `  Theme set to ${next}.`, type: 'output' }]);
        }
      }
      return;
    }

    // Handle inquiry start
    if (cmd === 'inquiry') {
      setInquiryState({ active: true, step: 0, answers: {} });
      stream([
        { text: "  --- PROJECT INQUIRY ---", type: 'header' },
        { text: `  ${INQUIRY_QUESTIONS[0].text}`, type: 'output' },
        { text: "  (Type 'cancel' to exit)", type: 'dim' }
      ]);
      return;
    }

    // Determine if it's a known static command
    if (VALID_COMMANDS.includes(cmd)) {
      const response = getResponse(cmd);
      stream(response);
      return;
    }

    // --- AI Assistant Integration for Unknown Inputs ---
    if (!question) return;

    // ── Input validation: reject short / meaningless inputs before hitting the API ──
    const trimmedQ = question.trim();
    const isTooshort = trimmedQ.length < 3;
    const isSingleWord = !trimmedQ.includes(' ');
    const looksLikeGibberish = isSingleWord && trimmedQ.length < 4 && !/^[a-z]{3,}$/i.test(trimmedQ);

    if (isTooshort || looksLikeGibberish) {
      stream([
        { text: `  Hmm, "${trimmedQ}" doesn't look like a command or question.`, type: 'error' },
        { text: "  Try typing 'help' to see available commands,", type: 'dim' },
        { text: "  or ask me something like: 'What projects has Tharinda built?'", type: 'dim' },
      ]);
      return;
    }

    // Same cap the server enforces (api/chat.js MAX_PROMPT) — fail here rather than round-trip
    if (trimmedQ.length > 500) {
      stream([
        { text: "  That question is too long — keep it under 500 characters.", type: 'error' },
      ]);
      return;
    }

    const thinkingId = Date.now();
    setHistory(prev => [...prev, { id: thinkingId, text: "  Thinking...", type: 'system' }]);

    try {
      // Only the question goes over the wire. The profile context is built server-side in
      // api/chat.js — sending it from here let anyone spoof "facts" about Tharinda.
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: question })
      });

      const data = await res.json();
      setHistory(prev => prev.filter(line => line.id !== thinkingId));

      if (res.status === 429) {
          stream([
            { text: "  Slow down — too many questions at once.", type: 'error' },
            { text: "  Give it a minute, or type 'help' for commands that need no AI.", type: 'dim' },
          ]);
      } else if (data.error) {
          stream([
            { text: "  Sorry, I couldn't process your request right now.", type: 'error' },
            { text: "  Please try again in a moment, or type 'help' for available commands.", type: 'dim' },
          ]);
      } else {
          const lines = data.answer.split('\n').map(l => ({ text: `  ${l}`, type: 'output' }));
          stream(lines);
      }
    } catch (err) {
      console.error('AI request failed:', err);
      setHistory(prev => prev.filter(line => line.id !== thinkingId));
      stream([
        { text: "  Oops! Something went wrong on my end.", type: 'error' },
        { text: "  Please check your connection and try again.", type: 'dim' },
      ]);
    }
  };

  /* ── Keyboard Shortcuts (Arrows & Ctrl+C) ── */
  const handleKeyDown = (e) => {
    // Handle Ctrl+C to cancel stream or clear input
    if (e.key === 'c' && e.ctrlKey) {
      // Allow default copy behavior if text is actually selected
      if (window.getSelection().toString().length > 0) return;
      
      e.preventDefault();

      if (streaming) {
        // Cancel active streaming
        queueRef.current = [];
        activeRef.current = false;
        setStreaming(false);
        setStreamingLine(null);
        setHistory(prev => [...prev, { text: '^C', type: 'error' }]);
      } else {
        // Clear current input prompt
        setHistory(prev => [
          ...prev, 
          { text: `PS C:\\Users\\Tharinda\\portfolio> ${input}^C`, type: 'command' }
        ]);
        setInput('');
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const idx = Math.min(historyIdx + 1, cmdHistory.length - 1);
      setHistoryIdx(idx);
      setInput(cmdHistory[idx] ?? '');
      setTimeout(() => handleCaret({ target: inputRef.current }), 0);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const idx = Math.max(historyIdx - 1, -1);
      setHistoryIdx(idx);
      setInput(idx === -1 ? '' : cmdHistory[idx]);
      setTimeout(() => handleCaret({ target: inputRef.current }), 0);
    }
  };

  /* ── Force focus back to input when typing animation finishes ── */
  useEffect(() => {
    if (!streaming) {
      inputRef.current?.focus();
    }
  }, [streaming]);

  return (
    <div
      role="region"
      aria-label="Interactive portfolio terminal"
      className="terminal-wrapper"
      onClick={() => inputRef.current?.focus()}
      style={{
        border: '1px solid var(--term-border)',
        borderRadius: '16px',   // matches the badge's corner radius at its rendered size
        overflow: 'hidden',
        boxShadow: 'var(--term-shadow)',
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
        background: 'var(--term-titlebar)',
        padding: '10px 16px',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        borderBottom: '1px solid var(--term-titlebar-divider)',
        flexShrink: 0,
      }}>
        <div style={{ display: 'flex', gap: '7px' }} aria-hidden="true">
          {['#ff5f57','#ffbd2e','#28c840'].map(c => (
            <span key={c} style={{ width: 12, height: 12, borderRadius: '50%', background: c, display: 'block' }} />
          ))}
        </div>
        <div style={{
          background: 'var(--term-tab-bg)',
          border: '1px solid var(--term-tab-border)',
          borderRadius: '6px 6px 0 0',
          padding: '4px 16px',
          fontSize: '0.72rem',
          color: 'var(--term-tab-text)',
          letterSpacing: '0.05em',
        }}>
          tharinda@portfolio — PowerShell
        </div>
      </div>

      {/* ── History ── */}
      <div
        role="log"
        aria-label="Terminal output"
        aria-live="polite"
        aria-atomic="false"
        style={{
          flex: 1,
          background: 'var(--term-bg)',
          padding: '14px 20px',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '1px',
        }}
      >
        {history.map((line, i) => {
          // Use strict type check so typing animation lines don't get treated as spacers
          if (line.type === 'spacer') {
            return <div key={i} style={{ minHeight: '24px', flexShrink: 0 }} />;
          }

          const isLast = !history[i+1] || history[i+1].type === 'spacer' || history[i+1].type === 'command';
          const isLastOutputInBlock = (line.type === 'output' || line.type === 'dim' || line.type === 'error') && isLast;

          const leadingSpaces = (line.text.match(/^( +)/) || ['', ''])[1].length;

          return (
            <div
              key={i}
              style={{
                color: COLOR[line.type] ?? COLOR.output,
                fontSize: '0.82rem',
                lineHeight: '1.65',
                marginBottom: isLastOutputInBlock ? '6px' : '0',
                whiteSpace: 'pre-wrap',
                paddingLeft: leadingSpaces > 0 ? `${leadingSpaces}ch` : undefined,
                textIndent: leadingSpaces > 0 ? `-${leadingSpaces}ch` : undefined,
              }}
            >
              {line.link ? (
                <a 
                  href={line.link} 
                  target="_blank" 
                  rel="noopener noreferrer" 
                  aria-label={`${line.text.trim()} (opens in new tab)`}
                  style={{ color: 'inherit', textDecoration: 'none' }}
                >
                  {line.text}
                </a>
              ) : (
                line.text
              )}
            </div>
          );
        })}
        {/* Streaming line renders in isolation — only this component re-renders per character */}
        {streamingLine && (
          <StreamingLine
            key={`stream-${history.length}`}
            line={streamingLine}
            onDone={() => {
              setHistory(prev => [...prev, streamingLine]);
              setStreamingLine(null);
              processQueue();
            }}
          />
        )}
        <div ref={bottomRef} />
      </div>

      {/* ── Input row ── */}
      <form
        onSubmit={handleCommand}
        aria-label="Terminal command input"
        style={{
          display: 'flex',
          alignItems: 'center',
          padding: '10px 20px',
          background: 'var(--term-bg)',
          borderTop: '1px solid var(--term-input-divider)',
          flexShrink: 0,
          opacity: streaming ? 0.5 : 1,
          transition: 'opacity 0.2s',
        }}
      >
        <span style={{ color: 'var(--term-prompt)', marginRight: '8px', whiteSpace: 'nowrap', fontSize: '0.82rem' }}>
          PS C:\Users\Tharinda\portfolio&gt;
        </span>
        <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center', overflow: 'hidden' }}>
          <div
            ref={fakeTextRef}
            style={{
              position: 'absolute',
              left: 0,
              pointerEvents: 'none',
              color: streaming ? 'transparent' : 'var(--term-input)',
              fontFamily: '"Space Mono", monospace',
              fontSize: '0.82rem',
              whiteSpace: 'pre',
              display: 'flex',
              alignItems: 'center',
            }}
          >
            {input.slice(0, caretPos)}
            <span style={{ 
              display: 'inline-block',
              background: streaming ? 'transparent' : 'var(--term-caret)',
              color: streaming ? 'transparent' : 'var(--term-bg)',
              minWidth: '8px',
              animation: streaming ? 'none' : 'term-blink 1s steps(1) infinite'
            }}>
              {input[caretPos] || ' '}
            </span>
            {input.slice(caretPos + 1)}
          </div>
          {/* Visually-hidden label satisfies accessibility requirement */}
          <label
            htmlFor="terminal-cmd-input"
            style={{
              position: 'absolute', width: 1, height: 1,
              padding: 0, margin: -1, overflow: 'hidden',
              clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0,
            }}
          >
            Type a command and press Enter
          </label>
          <input
            id="terminal-cmd-input"
            ref={inputRef}
            type="text"
            value={input}
            onChange={e => { setInput(e.target.value); handleCaret(e); }}
            onKeyDown={handleKeyDown}
            onKeyUp={handleCaret}
            onClick={handleCaret}
            onFocus={handleCaret}
            onScroll={syncScroll}
            readOnly={streaming}
            autoFocus
            aria-label="Terminal command — type a command and press Enter"
            aria-describedby="terminal-hint"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              color: 'transparent',
              caretColor: 'transparent',
              outline: 'none',
              fontFamily: '"Space Mono", monospace',
              fontSize: '0.82rem',
            }}
          />
          <span
            id="terminal-hint"
            style={{
              position: 'absolute', width: 1, height: 1,
              padding: 0, margin: -1, overflow: 'hidden',
              clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0,
            }}
          >
            Use arrow up and down keys to navigate command history.
          </span>
        </div>
      </form>
    </div>
  );
}
