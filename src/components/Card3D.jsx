import React, { useRef, useEffect, useMemo, useState } from 'react';
import { Canvas, useThree, useFrame } from '@react-three/fiber';
import { Preload, RoundedBox, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { useProfile } from '../hooks/useProfile';

// Camera sits closer with a wider FOV than a "flat" 40° setup, so the card shows real perspective.
// Distances keep the same framing as before (visible height ∝ z · tan(fov/2)).
function ResponsiveCamera() {
  const { camera, size } = useThree();
  useEffect(() => {
    if (size.width < 480)      camera.position.z = 5.85;
    else if (size.width < 768) camera.position.z = 6.1;
    else                        camera.position.z = 6.25;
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
// Highest the card can be dragged: any higher and the rope can't reach, so the strap folds over itself
const MAX_DRAG_Y     = ANCHOR_Y + SEG_COUNT * SEG_LEN - CARD_OFFSET - 0.15;

// Intro drop. The rope links are rigid, so the badge can't start bunched up at the anchor —
// instead the anchor itself starts above the frame and eases down, and the physics does the fall.
const DROP_HEIGHT    =  7.2;     // clearance so nothing peeks into frame during DROP_DELAY
const DROP_DELAY     =  0.3;     // let the page finish fading in first, so the fall isn't half-hidden
const DROP_TIME      =  0.7;     // seconds of falling
const DROP_SWAY      =  0.08;    // slight sideways offset, so it settles with a small swing

// 3D pose on top of the 2D swing. Static at rest (no idle animation).
const REST_YAW        =  0.22;   // resting ¾ turn so the card reads as a solid object
const REST_PITCH      = -0.08;   // bottom edge tipped slightly toward the viewer
const YAW_PER_SPEED   =  0.08;   // twist per unit of sideways speed
const PITCH_PER_SPEED =  0.03;   // tilt per unit of vertical speed
const MAX_YAW         =  0.6;
const MAX_PITCH       =  0.25;
const POSE_RESPONSE   =  6;      // how quickly twist/tilt follow (per second)

const TIP  = SEG_COUNT;          // last rope node — the card's hinge
const CARD = SEG_COUNT + 1;      // extra heavy node at the card's centre

// Nodes hang straight down from the anchor. They start from the lifted intro anchor,
// so the badge is already out of frame before the drop begins.
function initNodes(anchorY = ANCHOR_Y + DROP_HEIGHT) {
  const nodes = Array.from({ length: SEG_COUNT + 1 }, (_, i) => ({
    x: 0, y: anchorY - i * SEG_LEN, z: 0,
  }));
  nodes.push({ x: 0, y: nodes[TIP].y - CARD_OFFSET, z: 0 });
  return nodes;
}

const invMass = (i) => (i === 0 ? 0 : i === CARD ? CARD_INV_MASS : 1);

// One fixed-size physics step. `drag` is the card's target position, or null.
// The anchor is passed in because the intro animates it down from above the frame.
function stepRope(nodes, prev, drag, anchorX, anchorY) {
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
    nodes[0].x = anchorX; nodes[0].y = anchorY; nodes[0].z = 0;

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

// Mutate ribbon geometry from a CatmullRomCurve3 each frame. `twist` (radians) turns the
// strap toward the card's yaw near the clasp, so it doesn't stay paper-flat to the camera.
const _right = new THREE.Vector3();
const _fwd   = new THREE.Vector3();
function updateRibbonGeo(geo, curve, twist) {
  const pos = geo.attributes.position.array;
  for (let i = 0; i <= RIBBON_SEGS; i++) {
    const t = i / RIBBON_SEGS;
    const pt  = curve.getPoint(t);
    const tan = curve.getTangent(t);
    const angle = twist * t * t;
    _fwd.set(Math.sin(angle), 0, Math.cos(angle));
    _right.crossVectors(tan, _fwd).normalize().multiplyScalar(RIBBON_W / 2);
    const b = i * 2;
    pos[b*3]   = pt.x - _right.x; pos[b*3+1] = pt.y - _right.y; pos[b*3+2] = pt.z - _right.z;
    pos[b*3+3] = pt.x + _right.x; pos[b*3+4] = pt.y + _right.y; pos[b*3+5] = pt.z + _right.z;
  }
  geo.attributes.position.needsUpdate = true;
  geo.computeVertexNormals();
}

// ─── Badge design ─────────────────────────────────────────────────────────────
// Glossy black card with a bevelled edge + black webbing strap with neon accents: brand word
// down the card edge, B/W portrait with a rim glow, angled name panel, gunmetal clasp hardware.
const BRAND      = 'portfolio';               // printed on the strap and down the card's left edge
const ACCENT     = '#00ff41';
const FONT       = '"Space Mono", monospace';
const FONT_FACES = ['700 64px "Space Mono"', '400 64px "Space Mono"'];
const CARD_W     = 2.8;
const CARD_R     = 0.16;
const CARD_DEPTH = 0.05;                      // flat core; the bevel adds to both faces
const CARD_BEVEL = 0.015;                     // rounded edge that catches the light
const PRINT_W    = CARD_W - 2 * CARD_BEVEL;   // flat front face the print sits on
const PRINT_H    = CARD_H - 2 * CARD_BEVEL;
const FACE_Z     = CARD_DEPTH / 2 + CARD_BEVEL;
const HOLE_Y     = 1.82;                      // punched hole the clasp hooks through
const HOLE_R     = 0.1;
const HOOK_R     = 0.16;                      // hook loops through the hole and over the top edge
const CRIMP_Y    = CARD_OFFSET + 0.04;        // metal plate crimped onto the strap end
const TEX_PX     = 1024 / PRINT_W;            // card-face texture pixels per world unit
const PHOTO_W    = 2.6;                       // portrait width in world units; height follows the source ratio
const PHOTO_X    = 0.35;                      // centred a little right of the card's middle
const PHOTO_TOP  = 1.3;                       // top edge, just below the punched hole
const METAL      = { color: '#2f3238', metalness: 0.45, roughness: 0.42 };  // black hardware, light enough to still read
const EYELET     = { color: '#cfd4dc', metalness: 0.5, roughness: 0.35 };   // silver rings (strap end + card hole)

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

// Card body. The shape is inset by the bevel, so the finished card is exactly CARD_W × CARD_H
// and its flat front face is exactly PRINT_W × PRINT_H.
function buildCardGeo() {
  const b = CARD_BEVEL;
  const shape = traceRoundedRect(new THREE.Shape(), 0, 0, PRINT_W, PRINT_H, CARD_R - b);
  shape.holes.push(new THREE.Path().absarc(0, HOLE_Y, HOLE_R + b, 0, Math.PI * 2, true));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: CARD_DEPTH, curveSegments: 24,
    bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 4,
  });
  geo.translate(0, 0, -CARD_DEPTH / 2);
  return geo;
}

// Swivel J-hook: a straight shank, then an open hook that threads the card's punched hole.
// The curve lies in the Y–Z plane, so it crosses the card twice: at the hole, and over the top edge.
function buildHookGeo() {
  const cy = HOLE_Y + HOOK_R;
  const pts = [new THREE.Vector3(0, cy + HOOK_R + 0.22, 0)];   // shank up to the swivel
  for (let deg = 0; deg <= 300; deg += 15) {                    // open hook, gap at the back
    const a = (deg * Math.PI) / 180;
    pts.push(new THREE.Vector3(0, cy + HOOK_R * Math.cos(a), HOOK_R * Math.sin(a)));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 96, 0.028, 10, false);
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
    const W = 1024, H = Math.round(PRINT_H * TEX_PX);
    const family = fontsReady ? FONT : 'monospace';
    const px = (x) => (x + PRINT_W / 2) * TEX_PX;   // world x → canvas x
    const py = (y) => (PRINT_H / 2 - y) * TEX_PX;   // world y → canvas y
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    const cornerR = (CARD_R - CARD_BEVEL) * TEX_PX;

    // Rounded face outline with the punched hole left transparent (cut by alphaTest)
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, cornerR);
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

    // Portrait: cut-out faded out at the bottom, with a neon rim light behind it.
    // Drawn at the source's own aspect ratio — the photo is portrait, not square.
    const pw = Math.round(PHOTO_W * TEX_PX);
    const srcW = photo.naturalWidth || photo.width;
    const srcH = photo.naturalHeight || photo.height;
    const ph = Math.round(pw * (srcH / srcW));
    const portrait = document.createElement('canvas');
    portrait.width = pw; portrait.height = ph;
    const pctx = portrait.getContext('2d');
    // B/W like the reference — only the rim light carries colour
    pctx.filter = 'grayscale(1) contrast(1.08) brightness(0.95)';
    pctx.drawImage(photo, 0, 0, pw, ph);
    pctx.filter = 'none';
    const fade = pctx.createLinearGradient(0, 0, 0, ph);
    fade.addColorStop(0.72, 'rgba(0,0,0,1)');
    fade.addColorStop(0.98, 'rgba(0,0,0,0)');
    pctx.globalCompositeOperation = 'destination-in';
    pctx.fillStyle = fade;
    pctx.fillRect(0, 0, pw, ph);

    const rim = document.createElement('canvas');
    rim.width = pw; rim.height = ph;
    const rctx = rim.getContext('2d');
    rctx.drawImage(portrait, 0, 0);
    rctx.globalCompositeOperation = 'source-in';
    rctx.fillStyle = ACCENT;
    rctx.fillRect(0, 0, pw, ph);

    // A crisp rim light: the silhouette peeking out a few px behind the portrait.
    // (The reference has a thin hard edge, not a blurry glow.)
    const photoX = px(PHOTO_X) - pw / 2, photoY = py(PHOTO_TOP);
    ctx.drawImage(rim, photoX - 3, photoY - 3, pw + 6, ph + 6);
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

    // The reference card has no outline (it's shot on white). Keep a faint neutral edge so the
    // silhouette still reads against the dark page — invisible in light mode, subtle in dark.
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, cornerR);
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 4;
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
function Badge({ started }) {
  const { data: profile } = useProfile();
  const fontsReady = useFontsReady();
  const photo      = useTexture(`${import.meta.env.BASE_URL}tharinda.png`);
  const faceTex    = useCardFaceTexture(photo.image, profile?.name, profile?.title, fontsReady);
  const strapTex   = useStrapTexture(fontsReady);
  const fabricTex  = useFabricTexture();
  const cardGeo    = useMemo(() => buildCardGeo(), []);
  const hookGeo    = useMemo(() => buildHookGeo(), []);

  // Physics nodes
  const pos         = useRef(initNodes());
  const prevPos     = useRef(initNodes());
  const accumulator = useRef(0);
  const dragging    = useRef(false);
  const lastPt      = useRef({ x: 0, y: 0 });
  const grabOffset  = useRef({ x: 0, y: 0 });
  const yaw         = useRef(REST_YAW);
  const pitch       = useRef(REST_PITCH);
  const dropT       = useRef(0);

  // Refs for 3D objects
  const strapMeshRef = useRef();
  const cardRef      = useRef();
  const anchorRef    = useRef();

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
        // Clamped so the card can't be hauled above its own hook
        y: Math.min((ndcY * vp.height / 2) / GROUP_SCALE - grabOffset.current.y, MAX_DRAG_Y),
      };
    }

    // Intro: the hook starts above the frame and eases down, so the badge drops in and settles
    if (started) dropT.current = Math.min(dropT.current + delta, DROP_DELAY + DROP_TIME);
    // Accelerating like a real fall (fastest at the end), so it reads as dropped rather than
    // lowered. The anchor then stops dead and the rope catches the badge, which gives the settle.
    const s = THREE.MathUtils.clamp((dropT.current - DROP_DELAY) / DROP_TIME, 0, 1);
    const k = s * s;
    const anchorX = DROP_SWAY * (1 - k);
    const anchorY = ANCHOR_Y + DROP_HEIGHT * (1 - k);
    if (anchorRef.current) anchorRef.current.position.set(anchorX, anchorY, 0);

    // Fixed-timestep physics: the same feel at 60, 120 or 144 Hz
    accumulator.current += Math.min(delta, 0.1);
    let steps = 0;
    while (accumulator.current >= FIXED_DT && steps < MAX_SUBSTEPS) {
      stepRope(nodes, prev, drag, anchorX, anchorY);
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

    // 3D pose: resting ¾ turn + twist/tilt driven by how fast the card moves
    const vx = (nodes[CARD].x - prev[CARD].x) / FIXED_DT;
    const vy = (nodes[CARD].y - prev[CARD].y) / FIXED_DT;
    const ease = 1 - Math.exp(-delta * POSE_RESPONSE);
    const targetYaw   = THREE.MathUtils.clamp(REST_YAW + vx * YAW_PER_SPEED, -MAX_YAW, MAX_YAW);
    const targetPitch = THREE.MathUtils.clamp(REST_PITCH - vy * PITCH_PER_SPEED, -MAX_PITCH, MAX_PITCH);
    yaw.current   += (targetYaw - yaw.current) * ease;
    pitch.current += (targetPitch - pitch.current) * ease;

    // Update ribbon geometry in-place — just attribute needsUpdate, no dispose
    if (strapMeshRef.current) {
      for (let i = 0; i <= TIP; i++) lerpNode(i, curvePts[i]);
      updateRibbonGeo(strapGeo, curve, yaw.current);
    }

    // Card hangs from the rope tip: the group's origin is the hinge, so twist and tilt
    // pivot around the clasp instead of pulling the hook away from the strap
    if (cardRef.current) {
      lerpNode(TIP, _tip);
      lerpNode(CARD, _card);
      cardRef.current.position.set(_tip.x, _tip.y, 0);
      // atan2 gives the pendulum angle — safe for any direction
      cardRef.current.rotation.z = Math.atan2(_card.x - _tip.x, _tip.y - _card.y);
      cardRef.current.rotation.y = yaw.current;
      cardRef.current.rotation.x = pitch.current;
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
      {/* Anchor eyelet — moved by the intro drop, then fixed at ANCHOR_Y */}
      <mesh ref={anchorRef} position={[0, ANCHOR_Y + DROP_HEIGHT, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.13, 0.038, 16, 32]} />
        <meshStandardMaterial color="#777" metalness={0.95} roughness={0.15} />
      </mesh>

      {/* Black webbing strap — geometry mutated each frame to bend and twist */}
      <mesh ref={strapMeshRef}>
        <primitive object={strapGeo} attach="geometry" />
        <meshStandardMaterial
          map={strapTex}
          roughness={0.95}
          metalness={0}
          bumpMap={fabricTex}
          bumpScale={0.012}      // keep the weave subtle so it doesn't swallow the print
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Badge — origin at the hinge; rotation order ZYX = tilt, then twist on its own axis, then swing */}
      <group
        ref={cardRef}
        rotation-order="ZYX"
        onPointerDown={onPointerDown}
        onPointerEnter={() => { document.body.style.cursor = 'grab'; }}
        onPointerLeave={() => { if (!dragging.current) document.body.style.cursor = 'auto'; }}
      >
        <group position={[0, -CARD_OFFSET, 0]}>
          {/* ── Clasp, top to bottom: crimp plate on the strap end → bail ring → swivel → J-hook ── */}
          <RoundedBox args={[0.6, 0.26, 0.06]} radius={0.025} smoothness={4} position={[0, CRIMP_Y, 0]}>
            <meshStandardMaterial {...METAL} />
          </RoundedBox>
          <mesh position={[0, CRIMP_Y - 0.02, 0.035]}>
            <torusGeometry args={[0.05, 0.016, 10, 24]} />
            <meshStandardMaterial {...EYELET} />
          </mesh>
          <mesh position={[0, 2.56, 0]}>
            <torusGeometry args={[0.09, 0.022, 12, 32]} />
            <meshStandardMaterial {...METAL} />
          </mesh>
          <mesh position={[0, 2.47, 0]}>
            <cylinderGeometry args={[0.07, 0.07, 0.05, 20]} />
            <meshStandardMaterial {...METAL} />
          </mesh>
          <mesh position={[0, 2.4, 0]}>
            <cylinderGeometry args={[0.05, 0.05, 0.12, 20]} />
            <meshStandardMaterial {...METAL} />
          </mesh>
          <mesh geometry={hookGeo}>
            <meshStandardMaterial {...METAL} />
          </mesh>

          {/* Silver eyelet reinforcing the punched hole, like the reference */}
          <mesh position={[0, HOLE_Y, 0]}>
            <torusGeometry args={[HOLE_R + 0.016, 0.022, 12, 36]} />
            <meshStandardMaterial {...EYELET} />
          </mesh>

          {/* ── Card: matte bevelled body + flat print on the front face ── */}
          <mesh geometry={cardGeo}>
            <meshStandardMaterial color="#0b0b10" roughness={0.85} metalness={0} />
          </mesh>
          <mesh position={[0, 0, FACE_Z + 0.0015]}>
            <planeGeometry args={[PRINT_W, PRINT_H]} />
            {/* Unlit, so the print never picks up glare and keeps its exact colours */}
            <meshBasicMaterial map={faceTex} alphaTest={0.5} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

// ─── Canvas ───────────────────────────────────────────────────────────────────
export default function Card3D({ started = true }) {
  return (
    <Canvas
      flat                                   // no tone mapping — keeps the neon print and B/W photo true
      camera={{ position: [0, 0, 6.25], fov: 50 }}
      style={{ touchAction: 'pan-y' }}
    >
      <ResponsiveCamera />
      {/* Flat, even light only: no shadows, no environment reflections, no glare on the card.
          Just enough directional fill for the bevelled edge and the clasp to read as solid. */}
      <ambientLight intensity={1.1} />
      <directionalLight position={[3, 5, 6]} intensity={0.6} />
      <directionalLight position={[-4, 1, 4]} intensity={0.25} />

      <React.Suspense fallback={null}>
        <Badge started={started} />
        <Preload all />
      </React.Suspense>
    </Canvas>
  );
}
