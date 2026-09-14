import React, { useRef, useEffect, useMemo, useState } from 'react';
import { Canvas, useThree, useFrame } from '@react-three/fiber';
import { Environment, Preload, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { useProfile } from '../hooks/useProfile';

function ResponsiveCamera() {
  const { camera, size } = useThree();
  useEffect(() => {
    if (size.width < 480)      camera.position.z = 7.5;
    else if (size.width < 768) camera.position.z = 7.8;
    else if (size.width < 900) camera.position.z = 8.0;
    else                        camera.position.z = 8;
    camera.updateProjectionMatrix();
  }, [size.width, camera]);
  return null;
}

// ─── Physics constants ────────────────────────────────────────────────────────
const ANCHOR_Y       =  3.6;
const SEG_COUNT      =  8;       // rope segments (the card hangs below the last one)
const SEG_LEN        =  0.15;    // total strap ≈ 1.20
const CARD_H         =  4.2;
const CARD_OFFSET    =  2.70;    // rope tip → card centre (room for the clip assembly)
const GROUP_SCALE    =  0.82;
const GRAVITY        = -30;
const FIXED_DT       =  1 / 120; // physics runs at a fixed rate, independent of display Hz
const MAX_SUBSTEPS   =  8;       // cap catch-up work after a long frame / tab switch
const DAMPING        =  0.9935;  // per fixed step (≈ 0.987 per 60 Hz frame)
const ITERS          =  12;      // constraint iterations per step — higher = stiffer rope
const CARD_INV_MASS  =  0.25;    // card is 4× heavier than a rope node → real pendulum inertia
const DRAG_STIFFNESS =  0.35;    // how tightly the grabbed card follows the pointer (0–1 per step)
const MAX_STEP_MOVE  =  0.25;    // speed clamp (units per step) so hard flings can't explode
const SLEEP_EPS      =  1e-9;    // squared per-step speed below which the whole rope rests
const YAW_PER_SPEED  =  0.05;    // card twist per unit of sideways speed
const MAX_YAW        =  0.35;
const YAW_RESPONSE   =  6;       // how quickly the twist follows (per second)

const TIP  = SEG_COUNT;          // last rope node — the card's hinge
const CARD = SEG_COUNT + 1;      // extra heavy node at the card's centre

function initNodes() {
  const nodes = Array.from({ length: SEG_COUNT + 1 }, (_, i) => ({
    x: 0, y: ANCHOR_Y - i * SEG_LEN, z: 0,
  }));
  nodes.push({ x: 0, y: nodes[TIP].y - CARD_OFFSET, z: 0 });
  return nodes;
}

const invMass = (i) => (i === 0 ? 0 : i === CARD ? CARD_INV_MASS : 1);

// One fixed-size physics step. `drag` is the card's target position, or null.
function stepRope(nodes, prev, drag) {
  // 1. Verlet integrate gravity + inertia (skip fixed anchor node 0).
  //    The whole rope sleeps together, so a slow swing never sticks axis-by-axis.
  let maxSpeedSq = 0;
  for (let i = 1; i < nodes.length; i++) {
    const dx = nodes[i].x - prev[i].x, dy = nodes[i].y - prev[i].y, dz = nodes[i].z - prev[i].z;
    maxSpeedSq = Math.max(maxSpeedSq, dx*dx + dy*dy + dz*dz);
  }
  const asleep = !drag && maxSpeedSq < SLEEP_EPS;

  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i], p = prev[i];
    let vx = 0, vy = 0, vz = 0;
    if (!asleep) {
      vx = (n.x - p.x) * DAMPING;
      vy = (n.y - p.y) * DAMPING;
      vz = (n.z - p.z) * DAMPING;
      const speedSq = vx*vx + vy*vy + vz*vz;
      if (speedSq > MAX_STEP_MOVE * MAX_STEP_MOVE) {
        const s = MAX_STEP_MOVE / Math.sqrt(speedSq);
        vx *= s; vy *= s; vz *= s;
      }
    }
    p.x = n.x; p.y = n.y; p.z = n.z;
    n.x += vx;
    n.y += vy + GRAVITY * FIXED_DT * FIXED_DT;
    n.z += vz;
  }

  // 2. Pull the grabbed card toward the pointer. Moving position (not prev)
  //    lets Verlet turn pointer motion into momentum, so releasing flings the card.
  if (drag) {
    const c = nodes[CARD];
    c.x += (drag.x - c.x) * DRAG_STIFFNESS;
    c.y += (drag.y - c.y) * DRAG_STIFFNESS;
  }

  // 3. Mass-weighted constraint solver — re-pin anchor each iteration
  for (let iter = 0; iter < ITERS; iter++) {
    nodes[0].x = 0; nodes[0].y = ANCHOR_Y; nodes[0].z = 0;

    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1], b = nodes[i];
      const wa = invMass(i - 1), wb = invMass(i);
      const rest = i === CARD ? CARD_OFFSET : SEG_LEN;
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const dist = Math.sqrt(dx*dx + dy*dy + dz*dz) || 0.0001;
      const k = (dist - rest) / (dist * (wa + wb));
      a.x += dx * k * wa; a.y += dy * k * wa; a.z += dz * k * wa;
      b.x -= dx * k * wb; b.y -= dy * k * wb; b.z -= dz * k * wb;
    }
  }
}

// ─── Flat Ribbon Geometry (matches real lanyard strap shape) ─────────────────
const RIBBON_W    = 0.8;   // wide webbing strap
const RIBBON_SEGS = SEG_COUNT * 4;
const STRAP_LEN   = SEG_COUNT * SEG_LEN;

function buildRibbonGeo() {
  // Pre-allocate flat ribbon — (RIBBON_SEGS+1) * 2 vertices, both sides
  const vertCount = (RIBBON_SEGS + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const normals   = new Float32Array(vertCount * 3);
  const uvs       = new Float32Array(vertCount * 2);
  const indices   = [];

  // Fill with initial straight-down layout
  for (let i = 0; i <= RIBBON_SEGS; i++) {
    const t = i / RIBBON_SEGS;
    const y = ANCHOR_Y - t * STRAP_LEN;
    const b = i * 2;
    positions[b*3]   = -RIBBON_W/2; positions[b*3+1] = y; positions[b*3+2] = 0;
    positions[b*3+3] =  RIBBON_W/2; positions[b*3+4] = y; positions[b*3+5] = 0;
    normals[b*3+2] = 1; normals[b*3+5] = 1;  // face +Z
    uvs[b*2]   = 0; uvs[b*2+1]   = t;
    uvs[b*2+2] = 1; uvs[b*2+3]   = t;
  }
  for (let i = 0; i < RIBBON_SEGS; i++) {
    const b = i * 2;
    indices.push(b, b+1, b+2, b+1, b+3, b+2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal',   new THREE.BufferAttribute(normals,   3));
  geo.setAttribute('uv',       new THREE.BufferAttribute(uvs,       2));
  geo.setIndex(indices);
  return geo;
}

// Mutate ribbon geometry positions from a CatmullRomCurve3 each frame
const _right = new THREE.Vector3();
const _fwd   = new THREE.Vector3(0, 0, 1); // ribbon always faces camera
function updateRibbonGeo(geo, curve) {
  const pos = geo.attributes.position.array;
  for (let i = 0; i <= RIBBON_SEGS; i++) {
    const t = i / RIBBON_SEGS;
    const pt  = curve.getPoint(t);
    const tan = curve.getTangent(t);
    _right.crossVectors(tan, _fwd).normalize().multiplyScalar(RIBBON_W / 2);
    const b = i * 2;
    pos[b*3]   = pt.x - _right.x; pos[b*3+1] = pt.y - _right.y; pos[b*3+2] = pt.z;
    pos[b*3+3] = pt.x + _right.x; pos[b*3+4] = pt.y + _right.y; pos[b*3+5] = pt.z;
  }
  geo.attributes.position.needsUpdate = true;
  geo.computeVertexNormals();
}

// ─── Badge design ─────────────────────────────────────────────────────────────
// Matte black card + black webbing strap with neon accents: brand word down the
// card edge, B/W portrait with a rim glow, angled name panel, black clasp hardware.
const BRAND      = 'portfolio';               // printed on the strap and down the card's left edge
const ACCENT     = '#00ff41';
const FONT       = '"Space Mono", monospace';
const FONT_FACES = ['700 64px "Space Mono"', '400 64px "Space Mono"'];
const CARD_W     = 2.8;
const CARD_R     = 0.16;
const CARD_DEPTH = 0.04;
const HOLE_Y     = 1.82;                      // punched hole the clasp hooks through
const HOLE_R     = 0.1;
const HOOK_R     = 0.16;                      // hook loops through the hole and over the top edge
const BAIL_Y     = CARD_OFFSET - 0.04;        // bar the strap end loops through
const GROMMET_Y  = CARD_OFFSET + 0.2;
const TEX_PX     = 1024 / CARD_W;             // card-face texture pixels per world unit
const METAL      = { color: '#3a3d45', metalness: 0.85, roughness: 0.3 };  // gunmetal: reads on light and dark pages

// Cheap deterministic noise in [0, 1) — keeps textures identical on every render
const hash = (n) => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); };

// Rounded rectangle centred on (cx, cy), traced onto a THREE.Shape or THREE.Path
function traceRoundedRect(path, cx, cy, w, h, r) {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  path.moveTo(x0 + r, y0);
  path.lineTo(x1 - r, y0); path.quadraticCurveTo(x1, y0, x1, y0 + r);
  path.lineTo(x1, y1 - r); path.quadraticCurveTo(x1, y1, x1 - r, y1);
  path.lineTo(x0 + r, y1); path.quadraticCurveTo(x0, y1, x0, y1 - r);
  path.lineTo(x0, y0 + r); path.quadraticCurveTo(x0, y0, x0 + r, y0);
  return path;
}

function buildCardGeo() {
  const shape = traceRoundedRect(new THREE.Shape(), 0, 0, CARD_W, CARD_H, CARD_R);
  shape.holes.push(new THREE.Path().absarc(0, HOLE_Y, HOLE_R, 0, Math.PI * 2, true));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: CARD_DEPTH, bevelEnabled: false, curveSegments: 16 });
  geo.translate(0, 0, -CARD_DEPTH / 2);
  return geo;
}

// Flat rectangular bar the strap end loops through
function buildBailGeo() {
  const w = RIBBON_W / 2 + 0.06, h = 0.09, c = 0.04;
  const pts = [
    [-w, -h + c], [-w + c, -h], [w - c, -h], [w, -h + c],
    [w, h - c], [w - c, h], [-w + c, h], [-w, h - c],
  ].map(([x, y]) => new THREE.Vector3(x, y, 0));
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true, 'centripetal'), 64, 0.024, 8, true);
}

// Canvas text can't wait for CSS web fonts on its own — re-render once Space Mono is loaded
function useFontsReady() {
  const [ready, setReady] = useState(() => FONT_FACES.every((f) => document.fonts.check(f)));
  useEffect(() => {
    if (ready) return;
    let alive = true;
    Promise.all(FONT_FACES.map((f) => document.fonts.load(f)))
      .then(() => { if (alive) setReady(true); })
      .catch(() => { /* font unavailable — keep the monospace fallback */ });
    return () => { alive = false; };
  }, [ready]);
  return ready;
}

// Printed card face. Everything is baked into one texture, so it is redrawn
// when the profile text changes or the web font finishes loading.
function useCardFaceTexture(photo, name, title, fontsReady) {
  const tex = useMemo(() => {
    const W = 1024, H = 1536;
    const family = fontsReady ? FONT : 'monospace';
    const px = (x) => (x + CARD_W / 2) * TEX_PX;   // world x → canvas x
    const py = (y) => (CARD_H / 2 - y) * TEX_PX;   // world y → canvas y
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');

    // Rounded card outline with the punched hole left transparent (cut by alphaTest)
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, CARD_R * TEX_PX);
    ctx.moveTo(W / 2 + HOLE_R * TEX_PX, py(HOLE_Y));
    ctx.arc(W / 2, py(HOLE_Y), HOLE_R * TEX_PX, 0, Math.PI * 2);
    ctx.clip('evenodd');

    // Near-black base with a faint lift behind the portrait
    ctx.fillStyle = '#07070b';
    ctx.fillRect(0, 0, W, H);
    const lift = ctx.createRadialGradient(px(0.4), py(0.4), 0, px(0.4), py(0.4), W * 0.8);
    lift.addColorStop(0, 'rgba(255,255,255,0.07)');
    lift.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = lift;
    ctx.fillRect(0, 0, W, H);

    // Brand word running up the left edge, bleeding off both ends
    ctx.save();
    ctx.translate(215, H + 70);
    ctx.rotate(-Math.PI / 2);
    ctx.font = `700 330px ${family}`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = ACCENT;
    ctx.fillText(BRAND, 0, 0);
    ctx.restore();

    // Portrait: B/W cut-out faded out at the bottom, with a neon rim light behind it
    const size = Math.round(3.0 * TEX_PX);
    const portrait = document.createElement('canvas');
    portrait.width = portrait.height = size;
    const pctx = portrait.getContext('2d');
    pctx.drawImage(photo, 0, 0, size, size);
    const fade = pctx.createLinearGradient(0, 0, 0, size);
    fade.addColorStop(0.72, 'rgba(0,0,0,1)');
    fade.addColorStop(0.98, 'rgba(0,0,0,0)');
    pctx.globalCompositeOperation = 'destination-in';
    pctx.fillStyle = fade;
    pctx.fillRect(0, 0, size, size);

    const rim = document.createElement('canvas');
    rim.width = rim.height = size;
    const rctx = rim.getContext('2d');
    rctx.drawImage(portrait, 0, 0);
    rctx.globalCompositeOperation = 'source-in';
    rctx.fillStyle = ACCENT;
    rctx.fillRect(0, 0, size, size);

    const photoX = px(0.35) - size / 2, photoY = py(1.25);
    ctx.save();
    ctx.shadowColor = 'rgba(0,255,65,0.6)';
    ctx.shadowBlur = 48;
    ctx.drawImage(rim, photoX - 6, photoY - 6, size + 12, size + 12);
    ctx.restore();
    ctx.drawImage(portrait, photoX, photoY);

    // Angled panel for the name block, edged with a thin neon rule
    const ax = px(-0.6), bx = px(0.35), by = py(-0.85);
    ctx.beginPath();
    ctx.moveTo(ax, H);
    ctx.lineTo(bx, by);
    ctx.lineTo(W, by);
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = '#07070b';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(ax, H);
    ctx.lineTo(bx, by);
    ctx.lineTo(W, by);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 4;
    ctx.stroke();

    // Name + role, right-aligned inside the panel and stacked up from the bottom
    const [first = '', ...others] = String(name ?? '').trim().split(/\s+/);
    const last = others.join(' ');
    const words = String(title ?? '').trim().split(/\s+/);
    const roleTop = words.slice(0, -1).join(' ').toUpperCase();
    const roleBottom = (words[words.length - 1] ?? '').toUpperCase();

    const right = px(1.22);
    const maxW = right - px(0.05);
    // Largest size ≤ base at which every line fits within maxW
    const fitSize = (lines, weight, base) => {
      ctx.font = `${weight} ${base}px ${family}`;
      const widest = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));
      return Math.floor(Math.min(base, (base * maxW) / widest));
    };
    const nameSize   = fitSize([first, last], 700, 84);
    const topSize    = fitSize([roleTop], 400, 34);
    const bottomSize = fitSize([roleBottom], 700, 54);

    const bottomY = py(-1.86);
    const topY    = bottomY - bottomSize * 1.15;
    const ruleY   = topY - topSize * 1.3;
    const lastY   = ruleY - 24;
    const firstY  = lastY - nameSize * 1.05;

    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 ${nameSize}px ${family}`;
    const nameW = Math.max(ctx.measureText(first).width, ctx.measureText(last).width);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(first, right, firstY);
    ctx.fillStyle = ACCENT;
    ctx.fillText(last, right, lastY);
    ctx.fillRect(right - nameW, ruleY, nameW, 4);

    ctx.font = `400 ${topSize}px ${family}`;
    ctx.fillStyle = '#e5e7eb';
    ctx.fillText(roleTop, right, topY);
    ctx.font = `700 ${bottomSize}px ${family}`;
    ctx.fillStyle = ACCENT;
    ctx.fillText(roleBottom, right, bottomY);

    // Thin neon edge so the black card still has an outline on the dark page
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, CARD_R * TEX_PX);
    ctx.strokeStyle = 'rgba(0,255,65,0.35)';
    ctx.lineWidth = 6;
    ctx.stroke();

    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [photo, name, title, fontsReady]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

// Lanyard strap: black webbing with the brand word printed large along it
function useStrapTexture(fontsReady) {
  const tex = useMemo(() => {
    // One tile = strap width × 8 widths of length, so glyphs keep their proportions
    const W = 256, H = 2048;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');

    ctx.fillStyle = '#0a0a0e';
    ctx.fillRect(0, 0, W, H);
    // Stitched hems along both edges
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(8, 0, 4, H);
    ctx.fillRect(W - 12, 0, 4, H);

    // Text runs top → bottom with letter tops facing the strap's right edge
    ctx.translate(W / 2, 40);
    ctx.rotate(Math.PI / 2);
    ctx.font = `700 230px ${fontsReady ? FONT : 'monospace'}`;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ACCENT;
    ctx.fillText(BRAND, 0, 0);

    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.flipY = false;   // v = 0 at the anchor, so the print starts at the top of the tile
    t.repeat.set(1, STRAP_LEN / (RIBBON_W * (H / W)));
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [fontsReady]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

// Woven webbing bump map
function useFabricTexture() {
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const ctx = c.getContext('2d');

    // Baseline mid-grey
    ctx.fillStyle = '#888';
    ctx.fillRect(0, 0, 128, 128);

    // Horizontal woven ribs (typical lanyard strap style)
    for (let y = 0; y < 128; y += 4) {
      // Highlight edge of the weave
      ctx.fillStyle = `rgba(255,255,255, ${0.1 + hash(y) * 0.1})`;
      ctx.fillRect(0, y, 128, 2);
      // Shadow valley of the weave
      ctx.fillStyle = `rgba(0,0,0, ${0.3 + hash(y + 0.5) * 0.2})`;
      ctx.fillRect(0, y + 2, 128, 2);
    }

    // Subtle vertical binding threads
    for (let x = 0; x < 128; x += 8) {
      ctx.fillStyle = 'rgba(0,0,0, 0.15)';
      ctx.fillRect(x, 0, 2, 128);
    }

    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1, 25); // Scale repetition tightly along the strap
    return t;
  }, []);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

// ─── Badge ────────────────────────────────────────────────────────────────────
function Badge() {
  const { data: profile } = useProfile();
  const fontsReady = useFontsReady();
  const photo      = useTexture(`${import.meta.env.BASE_URL}2.png`);
  const faceTex    = useCardFaceTexture(photo.image, profile?.name, profile?.title, fontsReady);
  const strapTex   = useStrapTexture(fontsReady);
  const fabricTex  = useFabricTexture();
  const cardGeo    = useMemo(() => buildCardGeo(), []);
  const bailGeo    = useMemo(() => buildBailGeo(), []);

  // Physics nodes
  const pos         = useRef(initNodes());
  const prevPos     = useRef(initNodes());
  const accumulator = useRef(0);
  const dragging    = useRef(false);
  const lastPt      = useRef({ x: 0, y: 0 });
  const grabOffset  = useRef({ x: 0, y: 0 });
  const yaw         = useRef(0);

  // Refs for 3D objects
  const strapMeshRef = useRef();
  const cardRef      = useRef();

  // Flat ribbon geometry + curve — mutated each frame (never recreated)
  const strapGeo = useMemo(() => buildRibbonGeo(), []);
  const curvePts = useMemo(() => initNodes().slice(0, TIP + 1).map(n => new THREE.Vector3(n.x, n.y, n.z)), []);
  const curve    = useMemo(() => new THREE.CatmullRomCurve3(curvePts), [curvePts]);
  const _tip     = useMemo(() => new THREE.Vector3(), []);
  const _card    = useMemo(() => new THREE.Vector3(), []);

  // ── Global drag listeners ────────────────────────────────────────────────
  useEffect(() => {
    const move = (cx, cy) => {
      if (!dragging.current) return;
      lastPt.current = { x: cx, y: cy };
    };
    const up = () => { dragging.current = false; document.body.style.cursor = 'auto'; };
    const mm = (e) => move(e.clientX, e.clientY);
    // Only block touch scrolling while the card is actually held
    const tm = (e) => {
      if (!dragging.current) return;
      e.preventDefault();
      move(e.touches[0].clientX, e.touches[0].clientY);
    };

    window.addEventListener('mousemove', mm);
    window.addEventListener('mouseup',   up);
    window.addEventListener('touchmove', tm, { passive: false });
    window.addEventListener('touchend',  up);
    return () => {
      window.removeEventListener('mousemove', mm);
      window.removeEventListener('mouseup',   up);
      window.removeEventListener('touchmove', tm);
      window.removeEventListener('touchend',  up);
    };
  }, []);

  // ── Physics + render loop ────────────────────────────────────────────────
  useFrame((state, delta) => {
    const nodes = pos.current;
    const prev  = prevPos.current;

    // Pointer → card target in this group's local space (undo GROUP_SCALE,
    // keep the grab offset so the card doesn't jump to the cursor)
    let drag = null;
    if (dragging.current) {
      const rect = state.gl.domElement.getBoundingClientRect();
      const vp   = state.viewport.getCurrentViewport(state.camera);
      const ndcX =  ((lastPt.current.x - rect.left) / rect.width)  * 2 - 1;
      const ndcY = -((lastPt.current.y - rect.top)  / rect.height) * 2 + 1;
      drag = {
        x: (ndcX * vp.width  / 2) / GROUP_SCALE - grabOffset.current.x,
        y: (ndcY * vp.height / 2) / GROUP_SCALE - grabOffset.current.y,
      };
    }

    // Fixed-timestep physics: the same feel at 60, 120 or 144 Hz
    accumulator.current += Math.min(delta, 0.1);
    let steps = 0;
    while (accumulator.current >= FIXED_DT && steps < MAX_SUBSTEPS) {
      stepRope(nodes, prev, drag);
      accumulator.current -= FIXED_DT;
      steps++;
    }
    if (steps === MAX_SUBSTEPS) accumulator.current = 0;

    // Render between the last two physics states so motion stays smooth
    // even when the refresh rate doesn't line up with FIXED_DT
    const alpha = accumulator.current / FIXED_DT;
    const lerpNode = (i, out) => out.set(
      prev[i].x + (nodes[i].x - prev[i].x) * alpha,
      prev[i].y + (nodes[i].y - prev[i].y) * alpha,
      prev[i].z + (nodes[i].z - prev[i].z) * alpha,
    );

    // Update flat ribbon geometry in-place — just attribute needsUpdate, no dispose
    if (strapMeshRef.current) {
      for (let i = 0; i <= TIP; i++) lerpNode(i, curvePts[i]);
      updateRibbonGeo(strapGeo, curve);
    }

    // Card swings freely on its clip below the rope tip
    if (cardRef.current) {
      lerpNode(TIP, _tip);
      lerpNode(CARD, _card);
      cardRef.current.position.set(_card.x, _card.y, 0);
      // atan2 gives the pendulum angle — safe for any direction
      cardRef.current.rotation.z = Math.atan2(_card.x - _tip.x, _tip.y - _card.y);

      // Subtle twist from sideways motion (air resistance) gives the swing depth
      const vx = (nodes[CARD].x - prev[CARD].x) / FIXED_DT;
      const targetYaw = THREE.MathUtils.clamp(vx * YAW_PER_SPEED, -MAX_YAW, MAX_YAW);
      yaw.current += (targetYaw - yaw.current) * (1 - Math.exp(-delta * YAW_RESPONSE));
      cardRef.current.rotation.y = yaw.current;
    }
  });

  const onPointerDown = (e) => {
    e.stopPropagation();
    const card = pos.current[CARD];
    grabOffset.current = {
      x: e.point.x / GROUP_SCALE - card.x,
      y: e.point.y / GROUP_SCALE - card.y,
    };
    dragging.current = true;
    lastPt.current = { x: e.clientX, y: e.clientY };
    document.body.style.cursor = 'grabbing';
  };

  return (
    <group scale={GROUP_SCALE}>
      {/* Fixed anchor eyelet at ceiling */}
      <mesh position={[0, ANCHOR_Y, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.13, 0.038, 16, 32]} />
        <meshStandardMaterial color="#777" metalness={0.95} roughness={0.15} />
      </mesh>

      {/* Black webbing strap — geometry mutated each frame to bend */}
      <mesh ref={strapMeshRef}>
        <primitive object={strapGeo} attach="geometry" />
        <meshPhysicalMaterial
          map={strapTex}
          roughness={0.85}
          bumpMap={fabricTex}
          bumpScale={0.012}      // keep the weave subtle so it doesn't swallow the print
          sheen={0.08}
          sheenColor="#ffffff"
          sheenRoughness={0.9}
          side={THREE.DoubleSide}
          toneMapped={false}     // keep the webbing black and the print neon
        />
      </mesh>

      {/* Badge — positioned + rotated from physics each frame */}
      <group
        ref={cardRef}
        onPointerDown={onPointerDown}
        onPointerEnter={() => { document.body.style.cursor = 'grab'; }}
        onPointerLeave={() => { if (!dragging.current) document.body.style.cursor = 'auto'; }}
      >
        {/* ── Clasp: strap grommet → bail bar → swivel → lobster body → hook through the card hole ── */}
        <mesh position={[0, GROMMET_Y, 0.012]}>
          <torusGeometry args={[0.07, 0.022, 12, 32]} />
          <meshStandardMaterial {...METAL} />
        </mesh>
        <mesh position={[0, BAIL_Y, 0]} geometry={bailGeo}>
          <meshStandardMaterial {...METAL} />
        </mesh>
        <mesh position={[0, 2.52, 0]}>
          <cylinderGeometry args={[0.04, 0.04, 0.1, 20]} />
          <meshStandardMaterial {...METAL} />
        </mesh>
        <mesh position={[0, 2.3, 0]}>
          <capsuleGeometry args={[0.05, 0.22, 6, 16]} />
          <meshStandardMaterial {...METAL} />
        </mesh>
        <mesh position={[0, HOLE_Y + HOOK_R, 0]} rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[HOOK_R, 0.026, 12, 40]} />
          <meshStandardMaterial {...METAL} />
        </mesh>

        {/* ── Card body + printed face (unlit and not tone-mapped, so the print keeps its exact colours) ── */}
        <mesh geometry={cardGeo}>
          <meshStandardMaterial color="#07070b" roughness={0.55} metalness={0.15} />
        </mesh>
        <mesh position={[0, 0, CARD_DEPTH / 2 + 0.002]}>
          <planeGeometry args={[CARD_W, CARD_H]} />
          <meshBasicMaterial map={faceTex} alphaTest={0.5} toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}

// ─── Canvas ───────────────────────────────────────────────────────────────────
export default function Card3D() {
  return (
    <Canvas
      camera={{ position: [0, 0, 8], fov: 40 }}
      style={{ touchAction: 'pan-y' }}
    >
      <ResponsiveCamera />
      <ambientLight intensity={0.4} />
      <directionalLight position={[10, 10, 10]} intensity={1.5} color="#00ff41" />
      <directionalLight position={[-10, 10, 10]} intensity={0.8} />
      <pointLight position={[0, -5, 5]} intensity={1} color="#00ff41" />

      <React.Suspense fallback={null}>
        <Badge />
        <Environment preset="city" />
        <Preload all />
      </React.Suspense>
    </Canvas>
  );
}
