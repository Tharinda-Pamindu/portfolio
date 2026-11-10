import React, { useRef, useEffect, useMemo, useState } from 'react';
import { Canvas, useThree, useFrame } from '@react-three/fiber';
import { PerspectiveCamera, Preload, RoundedBox, useTexture, PerformanceMonitor } from '@react-three/drei';
import * as THREE from 'three';
import { useProfile } from '../hooks/useProfile';

// Camera sits closer with a wider FOV than a "flat" 40° setup, so the card shows real perspective.
// Distances keep the same framing as before (visible height ∝ z · tan(fov/2)).
// Declared rather than mutated: a drei camera with `makeDefault` replaces the Canvas default, so
// there is no reaching into the three.js camera object from an effect to move it.
function ResponsiveCamera() {
  const width = useThree((state) => state.size.width);
  const z = width < 480 ? 5.85 : width < 768 ? 6.1 : 6.25;
  return <PerspectiveCamera makeDefault position={[0, 0, z]} fov={50} />;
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
const RIBBON_W    = 0.62;  // webbing strap (was 0.8: a narrower band shows more of the repeating print)
const RIBBON_SEGS = SEG_COUNT * 8;   // 64 cross-sections: the bend near the clasp stays round, not faceted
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
const BRAND      = 'Tharinda';                // printed on the strap and down the card's left edge
const ACCENT     = '#00ff41';
// "r,g,b" for rgba() fades — a gradient to transparent *black* would tint the fade dark
const rgbOf      = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',');
const ACCENT_RGB = rgbOf(ACCENT);
// The page behind the badge is #050510 in dark mode, so a truly black card has no silhouette at all
// — only its print would show. These stay near-black but clear of the page, and the faint edge
// stroke on the face finishes the outline, so the card reads by its own value, not by the theme.
const CARD_BG     = '#0e0e14';                // printed face base
const CARD_BG_RGB = rgbOf(CARD_BG);
const CARD_BODY   = '#16161d';                // extruded body: the bevel and back edge catch light
const CARD_EDGE   = 'rgba(255,255,255,0.28)'; // neutral, not neon — the reference has no glow
// The badge is a printed ID card, not a terminal — a geometric sans reads like the real thing.
const FONT       = '"Poppins", "Space Mono", sans-serif';
// The strap's print is the page's own monospace, not the card's Poppins
const STRAP_FONT = '"Space Mono", monospace';
const FONT_FACES = ['700 64px "Poppins"', '600 64px "Poppins"', '400 64px "Poppins"', '700 64px "Space Mono"'];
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
// Metal plate crimped onto the strap end. Its size is tied to RIBBON_W, never a literal: a plate
// narrower than the webbing leaves the strap's cut edges sticking out past the metal meant to cap
// them, and one too shallow lets the twisted end poke through its front face.
const CRIMP_W    = RIBBON_W + 0.08;
const CRIMP_H    = 0.30;
const CRIMP_D    = 0.09;
// How far the plate sits above the rope tip, so it laps over the strap's cut end.
const CRIMP_LAP  = 0.07;
const CRIMP_Y    = CARD_OFFSET + CRIMP_LAP;   // the same height, in the card's own frame
// Swivel chain hanging off the plate: bail ring → collar → barrel. Derived from the plate, so the
// links keep overlapping (and the hook's shank stays hidden inside the barrel) if CRIMP_Y moves.
const BAIL_Y     = CRIMP_Y - CRIMP_H / 2 - 0.06;
const SWIVEL_Y   = BAIL_Y - 0.09;
const BARREL_Y   = BAIL_Y - 0.16;
const BASE_TEX_W = 1024;                      // the resolution the face layout below was tuned at
// Card-face texture width for this screen: 1024 at 1x, up to 2048 at 2x. The card renders at
// ~400 CSS px wide, so a 1x texture goes soft on a 2x display. Capped at 2048 (25 MB RGBA).
const faceTexWidth = () =>
  Math.min(2048, Math.round(BASE_TEX_W * Math.min(2, Math.max(1, window.devicePixelRatio || 1))));
// The 1500 px portrait covers the 1x face (it draws ~1440 px wide); above that the 2400 px export
// is used, so the photo is never upscaled into the texture.
const photoSrcFor = (texW) => `${import.meta.env.BASE_URL}${texW > 1200 ? 'tharinda@2x.webp' : 'tharinda.webp'}`;
// The portrait is deliberately wider than the card (CARD_W = 2.8), so the shoulders bleed off
// both edges like the reference and the left one overlaps the brand word.
const PHOTO_W    = 3.9;                       // portrait width in world units; height follows the source ratio
const PHOTO_X    = 0.15;                      // centred a little right of the card's middle
const PHOTO_TOP  = 1.45;                      // top edge, just below the punched hole
const METAL      = { color: '#2f3238', metalness: 0.45, roughness: 0.42 };  // black hardware, light enough to still read
const EYELET     = { color: '#cfd4dc', metalness: 0.5, roughness: 0.35 };   // silver rings (strap end + card hole)
// Strap clip plate: brushed silver, like the owner's reference. There is no environment map in this
// scene (by design), so a high metalness would have nothing to reflect and go dark — it stays low
// and the colour itself carries the silver.
const CLIP       = { color: '#b4bac4', metalness: 0.3, roughness: 0.48 };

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
  const pts = [new THREE.Vector3(0, BARREL_Y + 0.02, 0)];      // shank up into the swivel barrel
  for (let deg = 0; deg <= 300; deg += 15) {                    // open hook, gap at the back
    const a = (deg * Math.PI) / 180;
    pts.push(new THREE.Vector3(0, cy + HOOK_R * Math.cos(a), HOOK_R * Math.sin(a)));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 96, 0.028, 10, false);
}

// Same sampling setup for every canvas texture: trilinear mipmaps + the GPU's full anisotropy, so
// the print stays sharp when the card tilts away from the camera (the badge rests in a 3/4 turn).
function finishTexture(t, maxAnisotropy) {
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = Math.max(1, maxAnisotropy || 1);
  t.needsUpdate = true;
  return t;
}

// Canvas text can't wait for CSS web fonts on its own — re-render once Poppins is loaded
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
function useCardFaceTexture(photo, name, title, fontsReady, texW, maxAnisotropy) {
  const tex = useMemo(() => {
    // Everything below was laid out in 1024-wide texture px; S scales those literals to texW.
    const S = texW / BASE_TEX_W;
    const TEX_PX = texW / PRINT_W;                  // texture pixels per world unit
    const W = texW, H = Math.round(PRINT_H * TEX_PX);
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
    ctx.fillStyle = CARD_BG;
    ctx.fillRect(0, 0, W, H);
    const lift = ctx.createRadialGradient(px(0.4), py(0.4), 0, px(0.4), py(0.4), W * 0.8);
    lift.addColorStop(0, 'rgba(255,255,255,0.07)');
    lift.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = lift;
    ctx.fillRect(0, 0, W, H);

    // Brand word running up the left edge, bleeding off both ends.
    // Poppins is proportional, so the size is measured — BRAND.length × 0.6em only holds for a monospace.
    ctx.font = `700 100px ${family}`;
    const brandUnitW = Math.max(1, ctx.measureText(BRAND).width);
    // Cap: bigger than this and the cap height no longer clears the baseline offset below
    const brandSize  = Math.round(Math.min(420 * S, (100 * H * 1.2) / brandUnitW));
    const brandStart = (H + (brandSize / 100) * brandUnitW) / 2;   // baseline origin, near the card's foot
    ctx.save();
    // The baseline is the word's right edge once rotated: the caps grow toward the card's left
    // edge, so this offset has to clear the cap height or the first letter is clipped off.
    ctx.translate(Math.round(brandSize * 0.82), brandStart);
    ctx.rotate(-Math.PI / 2);
    ctx.font = `700 ${brandSize}px ${family}`;
    ctx.textBaseline = 'alphabetic';
    // The word only works where the portrait covers most of it. Past the portrait's fade it sits
    // alone on empty black and its first letters read as stray green shapes, so fade it out first.
    // In this rotated frame the card's y axis runs along local −x, hence the horizontal gradient.
    const brandFade = ctx.createLinearGradient(brandStart - py(-1.25), 0, brandStart - py(-0.35), 0);
    brandFade.addColorStop(0, `rgba(${ACCENT_RGB},0)`);
    brandFade.addColorStop(1, `rgba(${ACCENT_RGB},1)`);
    ctx.fillStyle = brandFade;
    ctx.fillText(BRAND, 0, 0);
    ctx.restore();

    // Portrait: cut-out faded out at the bottom, with a neon rim light behind it.
    // Drawn at the source's own aspect ratio — the photo is portrait, not square.
    const pw = Math.round(PHOTO_W * TEX_PX);
    const srcW = photo.naturalWidth || photo.width;
    const srcH = photo.naturalHeight || photo.height;
    const ph = Math.round(pw * (srcH / srcW));
    const photoX = px(PHOTO_X) - pw / 2, photoY = py(PHOTO_TOP);
    const portrait = document.createElement('canvas');
    portrait.width = pw; portrait.height = ph;
    const pctx = portrait.getContext('2d');
    // B/W like the reference — only the rim light carries colour
    pctx.filter = 'grayscale(1) contrast(1.08) brightness(0.95)';
    pctx.drawImage(photo, 0, 0, pw, ph);
    pctx.filter = 'none';
    // Fade anchored to the card, not to the image: a wider portrait runs past the card's bottom
    // edge, so a fixed fraction of its height would put the fade in the wrong place.
    const fadeAt = (worldY) => THREE.MathUtils.clamp((py(worldY) - photoY) / ph, 0, 1);
    const fadeFrom = fadeAt(-1.35), fadeTo = Math.max(fadeFrom, fadeAt(-2.3));

    // Accent rim: an outline traced on the cut-out's edge, built from the portrait while it is
    // still opaque. It is a real line, not a silhouette showing from behind — a filled silhouette
    // washes the whole body green wherever the portrait fades out. Stamping the shape at 8 offsets
    // and punching it back out keeps the line an even width; a scaled-up copy thins toward the centre.
    const RIM_PX = Math.round(6 * S);   // line width in texture px (≈0.6% of the card's width, like the reference)
    const rim = document.createElement('canvas');
    rim.width = pw + RIM_PX * 2; rim.height = ph + RIM_PX * 2;
    const rctx = rim.getContext('2d');
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      rctx.drawImage(portrait, RIM_PX + Math.cos(a) * RIM_PX, RIM_PX + Math.sin(a) * RIM_PX);
    }
    rctx.globalCompositeOperation = 'source-in';
    rctx.fillStyle = ACCENT;
    rctx.fillRect(0, 0, rim.width, rim.height);
    rctx.globalCompositeOperation = 'destination-out';
    rctx.drawImage(portrait, RIM_PX, RIM_PX);

    // Same fade for both, so the line ends exactly where the body does
    const fadeStops = (g) => {
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(fadeFrom, 'rgba(0,0,0,1)');
      g.addColorStop(fadeTo, 'rgba(0,0,0,0)');
      return g;
    };
    rctx.globalCompositeOperation = 'destination-in';
    rctx.fillStyle = fadeStops(rctx.createLinearGradient(0, RIM_PX, 0, ph + RIM_PX));
    rctx.fillRect(0, 0, rim.width, rim.height);

    pctx.globalCompositeOperation = 'destination-in';
    pctx.fillStyle = fadeStops(pctx.createLinearGradient(0, 0, 0, ph));
    pctx.fillRect(0, 0, pw, ph);

    // Portrait goes down now; the accent rim is drawn later, on top of the footer shade, so the
    // outline keeps its full brightness instead of being dimmed away with the body it traces.
    ctx.drawImage(portrait, photoX, photoY);

    // ── Name + role ──
    // Measured first, drawn second: the footer shade and the accent block are both sized from the
    // type, so the block hugs its longest line and the shade always starts above the name.
    const [first = '', ...others] = String(name ?? '').trim().split(/\s+/);
    const last = others.join(' ');
    // Two roles joined by and/&/+/, split onto their own lines ("Full-stack Developer" /
    // "AI/ML Engineer"). Never split on "/" — that would cut "AI/ML" in half. With no joiner,
    // just drop the last word to the accent line, like BUSINESS / CONSULTANT on the reference.
    const role = String(title ?? '').trim();
    const joined = role.match(/^(.+?)\s*(?:\band\b|&|\+|,)\s*(.+)$/i);
    const words = role.split(/\s+/);
    const roleTop    = (joined ? joined[1] : words.slice(0, -1).join(' ')).toUpperCase();
    const roleBottom = (joined ? joined[2] : words[words.length - 1] ?? '').toUpperCase();

    const right = px(1.20);              // right margin, mirrored by the gap below the block
    const maxW  = right - px(-0.40);     // the name may run most of the card's width, so it stays
                                         // large instead of shrinking into a narrow right-hand column
    const TRACK = 3 * S;                 // tracking on the small role line, like a printed label
    ctx.textBaseline = 'alphabetic';
    // Largest size ≤ base at which every line fits within maxW
    const fitSize = (lines, weight, base, tracking = 0) => {
      ctx.letterSpacing = `${tracking}px`;
      ctx.font = `${weight} ${base}px ${family}`;
      const widest = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));
      ctx.letterSpacing = '0px';
      return Math.floor(Math.min(base, (base * maxW) / widest));
    };
    const nameSize   = fitSize([first, last], 700, 92 * S);
    const topSize    = fitSize([roleTop], 600, 38 * S, TRACK);   // semi-bold: both roles carry weight
    const bottomSize = fitSize([roleBottom], 700, 56 * S);

    // The role sits in a solid accent block with black type — the card's one loud element, so the
    // name above it stays white and the green isn't competing with itself.
    const PAD_X   = Math.round(0.075 * TEX_PX);
    const PAD_Y   = Math.round(0.065 * TEX_PX);
    const CAP     = 0.70;                // cap height as a fraction of the font size (Poppins)
    ctx.letterSpacing = `${TRACK}px`;
    ctx.font = `600 ${topSize}px ${family}`;
    const topW = ctx.measureText(roleTop).width;
    ctx.letterSpacing = '0px';
    ctx.font = `700 ${bottomSize}px ${family}`;
    const bottomW = ctx.measureText(roleBottom).width;

    const blockW      = Math.round(Math.max(topW, bottomW)) + PAD_X * 2;
    const blockX      = right - blockW;
    const blockBottom = H - Math.round(0.2 * TEX_PX);
    const bottomBase  = blockBottom - PAD_Y;
    const topBase     = bottomBase - Math.round(bottomSize * CAP + topSize * 0.55);
    const blockTop    = Math.round(topBase - topSize * CAP - PAD_Y);

    // Name, right-aligned above the block
    const lastY   = blockTop - Math.round(0.09 * TEX_PX);
    const firstY  = lastY - Math.round(nameSize * 1.06);
    const nameTop = Math.round(firstY - nameSize * CAP);

    // Footer shade instead of an angled panel: the block reads on any background, and the card's
    // bottom corners stay clean. Fully opaque by the time it reaches the name.
    const shadeTop = Math.round(nameTop - 0.55 * TEX_PX);
    const shade = ctx.createLinearGradient(0, shadeTop, 0, nameTop);
    shade.addColorStop(0, `rgba(${CARD_BG_RGB},0)`);
    shade.addColorStop(1, `rgba(${CARD_BG_RGB},0.97)`);
    ctx.fillStyle = shade;
    ctx.fillRect(0, shadeTop, W, nameTop - shadeTop);
    ctx.fillStyle = `rgba(${CARD_BG_RGB},0.97)`;
    ctx.fillRect(0, nameTop, W, H - nameTop);

    // Accent rim on top of the shade — the green edge line stays crisp all the way down, and only
    // its own fade ends it. Under the shade it went muddy exactly where the body needs definition.
    ctx.drawImage(rim, photoX - RIM_PX, photoY - RIM_PX);

    ctx.fillStyle = ACCENT;
    ctx.beginPath();
    ctx.roundRect(blockX, blockTop, blockW, blockBottom - blockTop, 8 * S);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#07070b';
    ctx.letterSpacing = `${TRACK}px`;
    ctx.font = `600 ${topSize}px ${family}`;
    ctx.fillText(roleTop, blockX + PAD_X, topBase);
    ctx.letterSpacing = '0px';
    ctx.font = `700 ${bottomSize}px ${family}`;
    ctx.fillText(roleBottom, blockX + PAD_X, bottomBase);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${nameSize}px ${family}`;
    ctx.fillText(first, right, firstY);
    ctx.fillText(last, right, lastY);

    // The reference card has no outline (it's shot on white). Keep a neutral edge so the silhouette
    // reads against the dark page — subtle in light mode, and the card's only outline in dark.
    // The clip is still active, so only the inner half of this stroke survives.
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, cornerR);
    ctx.strokeStyle = CARD_EDGE;
    ctx.lineWidth = 6 * S;
    ctx.stroke();

    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return finishTexture(t, maxAnisotropy);
  }, [photo, name, title, fontsReady, texW, maxAnisotropy]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

// Lanyard strap: black webbing with the brand word printed large along it
// Roles for the strap print: "Full-stack Developer and AI/ML Engineer" → two roles. Same joiners
// the card face splits on (never "/", which would cut "AI/ML" in half).
const strapRoles = (title) =>
  String(title ?? '').split(/\s*(?:\band\b|&|\+|,)\s*/i).map((r) => r.trim()).filter(Boolean);

// Lanyard strap, after the owner's reference: dark webbing, the roles repeating along it in bold
// tracked monospace capitals with bullets between them, and a dotted row of stitches inside each edge.
function useStrapTexture(title, fontsReady, texW, maxAnisotropy) {
  const tex = useMemo(() => {
    // 256 px across at 1x, 512 on high-DPR screens. The tile is exactly one run of the text long,
    // so it repeats seamlessly and the glyphs keep their proportions at any strap length.
    const W = texW >= 1536 ? 512 : 256, S = W / 256;
    const family = fontsReady ? STRAP_FONT : 'monospace';
    const roles = strapRoles(title);
    const text = (roles.length ? roles : [BRAND]).map((r) => `${r.toUpperCase()}  \u2022  `).join('');
    const size = Math.round(84 * S);                 // about a third of the strap's width
    const probe = document.createElement('canvas').getContext('2d');
    probe.font = `700 ${size}px ${family}`;
    probe.letterSpacing = `${Math.round(size * 0.08)}px`;
    const H = Math.min(4096, Math.max(W, Math.ceil(probe.measureText(text).width)));
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');

    // Charcoal, not black. The page is #050510 in dark mode, so a truly black strap has no edge to
    // see and simply vanishes — the card still reads because of the print, the webbing does not.
    // This is lit by its own texture rather than by the theme, so it works on either background.
    ctx.fillStyle = '#17171f';
    ctx.fillRect(0, 0, W, H);

    // The print goes down first: top → bottom, letter tops facing the strap's right edge
    ctx.save();
    ctx.translate(W / 2, 0);
    ctx.rotate(Math.PI / 2);
    ctx.font = `700 ${size}px ${family}`;
    ctx.letterSpacing = `${Math.round(size * 0.08)}px`;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ACCENT;
    // Squeezed to the tile's exact length if the cap above shortened it, so the repeat stays seamless
    ctx.fillText(text, 0, 4 * S, H);
    ctx.restore();

    // …then the weave over it, so the ink sits in the fabric instead of floating on top of it
    for (let y = 0; y < H; y += 8 * S) {
      ctx.fillStyle = `rgba(255,255,255,${0.02 + hash(y) * 0.02})`;
      ctx.fillRect(0, y, W, 4 * S);
      ctx.fillStyle = 'rgba(0,0,0,0.13)';
      ctx.fillRect(0, y + 4 * S, W, 4 * S);
    }

    // Cross-strap sheen: brighter down the middle, falling off at the edges, so the webbing reads
    // as a round, woven band instead of a flat cut-out.
    const sheen = ctx.createLinearGradient(0, 0, W, 0);
    sheen.addColorStop(0,    'rgba(255,255,255,0)');
    sheen.addColorStop(0.5,  'rgba(255,255,255,0.07)');
    sheen.addColorStop(1,    'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, W, H);

    // Dotted stitches just inside both edges — these two rows are what make it read as a lanyard
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    const inset = Math.round(W * 0.085), dotW = Math.round(4 * S), dotL = 7 * S;
    const count = Math.max(1, Math.round(H / (18 * S)));   // whole number of stitches per tile
    for (let i = 0; i < count; i++) {
      const y = (i * H) / count;
      ctx.fillRect(inset, y, dotW, dotL);
      ctx.fillRect(W - inset - dotW, y, dotW, dotL);
    }

    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.flipY = false;   // v = 0 at the anchor, so the print reads downward from the top of the tile
    // The ribbon's u runs right-to-left as seen from the camera (its side vector is tangent × forward),
    // so the tile is mirrored across the strap here — without this every glyph reads backwards.
    t.repeat.set(-1, STRAP_LEN / (RIBBON_W * (H / W)));
    t.offset.x = 1;
    t.colorSpace = THREE.SRGBColorSpace;
    return finishTexture(t, maxAnisotropy);
  }, [title, fontsReady, texW, maxAnisotropy]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

// Woven webbing bump map
function useFabricTexture(maxAnisotropy) {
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
    return finishTexture(t, maxAnisotropy);   // bump data: no colorSpace, just the filtering
  }, [maxAnisotropy]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

// ─── Badge ────────────────────────────────────────────────────────────────────
function Badge({ started, reducedMotion }) {
  const { data: profile } = useProfile();
  const fontsReady = useFontsReady();
  const gl         = useThree((state) => state.gl);
  const maxAniso   = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);
  const texW       = useMemo(() => faceTexWidth(), []);
  const photo      = useTexture(photoSrcFor(texW));
  const faceTex    = useCardFaceTexture(photo.image, profile?.name, profile?.title, fontsReady, texW, maxAniso);
  const strapTex   = useStrapTexture(profile?.title, fontsReady, texW, maxAniso);
  const fabricTex  = useFabricTexture(maxAniso);
  const cardGeo    = useMemo(() => buildCardGeo(), []);
  const hookGeo    = useMemo(() => buildHookGeo(), []);

  // Physics nodes. With prefers-reduced-motion the badge starts hanging at rest — no intro drop.
  const restStart   = reducedMotion ? ANCHOR_Y : undefined;
  const pos         = useRef(initNodes(restStart));
  const prevPos     = useRef(initNodes(restStart));
  const accumulator = useRef(0);
  const dragging    = useRef(false);
  const lastPt      = useRef({ x: 0, y: 0 });
  const grabOffset  = useRef({ x: 0, y: 0 });
  const dragTarget  = useRef({ x: 0, y: 0 });   // reused every frame — no allocation in useFrame
  const yaw         = useRef(REST_YAW);
  const pitch       = useRef(REST_PITCH);
  const dropT       = useRef(reducedMotion ? DROP_DELAY + DROP_TIME : 0);

  // Refs for 3D objects
  const strapMeshRef = useRef();
  const cardRef      = useRef();
  const crimpRef     = useRef();
  const anchorRef    = useRef();

  // Flat ribbon geometry + curve — mutated each frame (never recreated)
  const strapGeo = useMemo(() => buildRibbonGeo(), []);
  const curvePts = useMemo(() => initNodes().slice(0, TIP + 1).map(n => new THREE.Vector3(n.x, n.y, n.z)), []);
  // 'chordal' parametrises by segment length, so an unevenly stretched rope still bends smoothly
  const curve    = useMemo(() => new THREE.CatmullRomCurve3(curvePts, false, 'chordal'), [curvePts]);
  const _tip     = useMemo(() => new THREE.Vector3(), []);
  const _card    = useMemo(() => new THREE.Vector3(), []);
  const _lastSeg = useMemo(() => new THREE.Vector3(), []);   // rope node above the tip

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
      drag = dragTarget.current;
      drag.x = (ndcX * vp.width  / 2) / GROUP_SCALE - grabOffset.current.x;
      // Clamped so the card can't be hauled above its own hook
      drag.y = Math.min((ndcY * vp.height / 2) / GROUP_SCALE - grabOffset.current.y, MAX_DRAG_Y);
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

    // The crimp plate is crimped onto the webbing, so it follows the rope's LAST SEGMENT, not the
    // card's hanging angle. Those two diverge the moment the card is dragged — driving the plate
    // from the card is what made it come unstuck from the strap. Its yaw matches the ribbon's
    // twist at t = 1 (updateRibbonGeo uses twist · t², which is exactly yaw at the end).
    if (crimpRef.current) {
      lerpNode(TIP, _tip);
      lerpNode(TIP - 1, _lastSeg);
      crimpRef.current.position.set(_tip.x, _tip.y, 0);
      crimpRef.current.rotation.z = Math.atan2(_tip.x - _lastSeg.x, _lastSeg.y - _tip.y);
      crimpRef.current.rotation.y = yaw.current;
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
        <meshPhysicalMaterial
          map={strapTex}
          // The strap is lit (the card face is not), which left its print visibly duller than the
          // card's. Feeding the same texture back as a little emission lifts the ink to match;
          // the charcoal base is so dark that it barely moves. No bloom, so nothing glows.
          emissive="#ffffff"
          emissiveMap={strapTex}
          emissiveIntensity={0.4}
          roughness={0.8}        // not fully matte: the fill lights need something to catch, or the
                                 // strap reads as a flat silhouette against a dark page
          metalness={0}
          bumpMap={fabricTex}
          bumpScale={0.018}      // keep the weave subtle so it doesn't swallow the print
          // Fabric sheen: the soft grazing-angle lift woven nylon has. Low and rough on purpose —
          // it is cloth catching light, not a reflection, and the badge still has no glare.
          sheen={0.35}
          sheenRoughness={0.85}
          sheenColor="#3a3a46"
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Crimp plate — crimped onto the webbing, so it rides the STRAP's end angle, not the card's.
          That is what a swivel clasp does: the plate stays welded to the strap while the card hangs
          at whatever angle it likes below the swivel. Parenting it to the card instead made the
          plate tear away from the strap's end as soon as the card was dragged. */}
      <group ref={crimpRef} rotation-order="ZYX">
        <RoundedBox args={[CRIMP_W, CRIMP_H, CRIMP_D]} radius={0.04} smoothness={5} position={[0, CRIMP_LAP, 0]}>
          <meshStandardMaterial {...CLIP} />
        </RoundedBox>
        {/* Dark rivet, so it still reads against the silver plate */}
        <mesh position={[0, CRIMP_LAP - 0.02, CRIMP_D / 2 + 0.01]}>
          <torusGeometry args={[0.05, 0.016, 10, 24]} />
          <meshStandardMaterial {...METAL} />
        </mesh>
      </group>

      {/* Badge — origin at the hinge; rotation order ZYX = tilt, then twist on its own axis, then swing */}
      <group
        ref={cardRef}
        rotation-order="ZYX"
        onPointerDown={onPointerDown}
        onPointerEnter={() => { document.body.style.cursor = 'grab'; }}
        onPointerLeave={() => { if (!dragging.current) document.body.style.cursor = 'auto'; }}
      >
        <group position={[0, -CARD_OFFSET, 0]}>
          {/* ── Clasp below the swivel: bail ring → collar → barrel → J-hook.
                 The crimp plate is not here — it belongs to the strap (see below). ── */}
          <mesh position={[0, BAIL_Y, 0]}>
            <torusGeometry args={[0.09, 0.022, 12, 32]} />
            <meshStandardMaterial {...METAL} />
          </mesh>
          <mesh position={[0, SWIVEL_Y, 0]}>
            <cylinderGeometry args={[0.07, 0.07, 0.05, 20]} />
            <meshStandardMaterial {...METAL} />
          </mesh>
          <mesh position={[0, BARREL_Y, 0]}>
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
            <meshStandardMaterial color={CARD_BODY} roughness={0.85} metalness={0} />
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
  // Render at the device's pixel ratio (capped at 2), and only step down to 1x if the frame rate
  // actually falls and stays there — PerformanceMonitor averages over several seconds, so a
  // single hitch doesn't blur the badge. Back up again when it recovers.
  const maxDpr = Math.min(2, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));
  const [dpr, setDpr] = useState(maxDpr);
  const reducedMotion = useMemo(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    [],
  );
  return (
    <Canvas
      flat                                   // no tone mapping — keeps the neon print and B/W photo true
      dpr={dpr}
      gl={{ antialias: true, powerPreference: 'high-performance', alpha: true }}
      camera={{ position: [0, 0, 6.25], fov: 50 }}
      style={{ touchAction: 'pan-y' }}
    >
      <PerformanceMonitor
        onDecline={() => setDpr(1)}
        onIncline={() => setDpr(maxDpr)}
        flipflops={3}                        // after 3 up/down swings, settle low for good
        onFallback={() => setDpr(1)}
      />
      <ResponsiveCamera />
      {/* Flat, even light only: no shadows, no environment reflections, no glare on the card.
          Just enough directional fill for the bevelled edge and the clasp to read as solid. */}
      <ambientLight intensity={1.1} />
      <directionalLight position={[3, 5, 6]} intensity={0.6} />
      <directionalLight position={[-4, 1, 4]} intensity={0.25} />

      <React.Suspense fallback={null}>
        <Badge started={started} reducedMotion={reducedMotion} />
        <Preload all />
      </React.Suspense>
    </Canvas>
  );
}
