import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CARD_H, CARD_W, LanyardSim, STRAP_JOINTS } from './physics';
import { loadFonts, loadImage, paintBack, paintFront, paintGrain, paintStrap, paintWeave, type ArtContent } from './art';

/* ───── Lanyard engine ─────
   Plain three.js: one renderer, one scene, one requestAnimationFrame loop that only runs while
   something is actually moving and the canvas is on screen in a visible tab.

   The canvas itself never takes pointer events, so everything behind it stays clickable. A
   transparent "hit" element sits on top, clipped (clip-path) to the card's projected outline each
   frame — only that quad is grabbable, and only it sets touch-action: none, so page scrolling on
   touch screens is untouched everywhere else. */

export type Finish = 'glossy' | 'matte' | 'holographic' | 'metallic';
export type Intro = 'drop' | 'fade' | 'none';

export interface LanyardOptions extends ArtContent {
  photo?: string;          // cut-out portrait (transparent PNG/WebP) drawn on the front
  frontImage?: string;     // replaces the generated front art entirely
  backImage?: string;      // replaces the generated back art entirely
  strapImage?: string;     // replaces the generated strap print (tiled along the strap)
  finish: Finish;
  cornerRadius: number;    // px
  size: number;            // card width, px
  anchor: { x: number; y: number };   // x: 0–1 across the container, y: px from its top
  strapLength: number;     // px
  strapColor: string;
  strapWidth: number;      // px
  metalColor: string;
  gravity: number;
  damping: number;
  elasticity: number;
  breeze: number;
  intro: Intro;
  hold: boolean;
}

export interface LanyardHandle {
  setLive(o: Pick<LanyardOptions, 'gravity' | 'damping' | 'elasticity' | 'breeze' | 'hold'>): void;
  flip(): void;
  destroy(): void;
}

const CAM_DIST   = 9;
const RIB_SEGS   = 48;
const CARD_DEPTH = 0.03;
const BEVEL      = 0.008;
const SLOT_W     = 0.34, SLOT_H = 0.07, SLOT_Y = CARD_H / 2 - 0.17;
const CLICK_MS   = 260, CLICK_PX = 7;

function roundedRect(path: THREE.Shape | THREE.Path, cx: number, cy: number, w: number, h: number, r: number) {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  r = Math.min(r, w / 2, h / 2);
  path.moveTo(x0 + r, y0);
  path.lineTo(x1 - r, y0); path.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  path.lineTo(x1, y1 - r); path.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  path.lineTo(x0 + r, y1); path.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(x0, y0 + r); path.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return path;
}

function cardShape(inset: number, radius: number) {
  const s = roundedRect(new THREE.Shape(), 0, 0, CARD_W - inset * 2, CARD_H - inset * 2, Math.max(0.01, radius - inset)) as THREE.Shape;
  s.holes.push(roundedRect(new THREE.Path(), 0, SLOT_Y, SLOT_W + inset * 2, SLOT_H + inset * 2, SLOT_H / 2 + inset) as THREE.Path);
  return s;
}

const FINISHES: Record<Finish, THREE.MeshPhysicalMaterialParameters> = {
  glossy:      { roughness: 0.7,  metalness: 0,    clearcoat: 0.55, clearcoatRoughness: 0.12 },
  matte:       { roughness: 0.92, metalness: 0,    clearcoat: 0,   clearcoatRoughness: 0.6 },
  holographic: { roughness: 0.45, metalness: 0.15, clearcoat: 1,   clearcoatRoughness: 0.05,
                 iridescence: 1, iridescenceIOR: 1.6, iridescenceThicknessRange: [120, 620] },
  metallic:    { roughness: 0.34, metalness: 0.85, clearcoat: 0.5, clearcoatRoughness: 0.2 },
};

export function createLanyard(container: HTMLElement, opts: LanyardOptions): LanyardHandle {
  let destroyed = false;
  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(x: T) => { disposables.push(x); return x; };

  const ppu = opts.size / CARD_W;                         // pixels per world unit
  const strapW = opts.strapWidth / ppu;
  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduced = reducedQuery.matches;

  // ── Renderer ──
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;        // keeps the accent's saturation, unlike ACES
  renderer.toneMappingExposure = 1.05;
  const canvas = renderer.domElement;
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', display: 'block' });
  canvas.setAttribute('aria-hidden', 'true');
  container.appendChild(canvas);

  const hit = document.createElement('div');
  Object.assign(hit.style, {
    position: 'absolute', inset: '0', cursor: 'grab', touchAction: 'none', clipPath: 'polygon(0 0,0 0,0 0)',
    pointerEvents: 'auto',     // the host is pointer-events: none; only this clipped quad opts back in
    userSelect: 'none', webkitUserSelect: 'none', webkitTapHighlightColor: 'transparent',
  });
  hit.setAttribute('role', 'button');
  hit.setAttribute('tabindex', '0');
  hit.setAttribute('aria-label', `ID card for ${opts.name}. Drag to swing it, press Enter to flip it over.`);
  container.appendChild(hit);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(0, 0, CAM_DIST);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const envRT = track(pmrem.fromScene(room, 0.04));
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.28;      // enough for a moving highlight; more washes the print out when the card tilts
  room.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose?.(); });
  pmrem.dispose();
  const key = new THREE.DirectionalLight(0xffffff, 1.1);
  key.position.set(2.5, 4, 6);
  scene.add(key, new THREE.AmbientLight(0xffffff, 0.7));

  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const canvasTex = (c: HTMLCanvasElement | HTMLImageElement, color = true) => {
    const t = track(new THREE.CanvasTexture(c as HTMLCanvasElement));
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = maxAniso;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  };

  // ── Materials ──
  const metal = track(new THREE.MeshStandardMaterial({ color: opts.metalColor, metalness: 1, roughness: 0.24 }));
  const grain = canvasTex(paintGrain(), false);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.repeat.set(10, 14);
  const faceParams: THREE.MeshPhysicalMaterialParameters = {
    ...FINISHES[opts.finish], color: 0xffffff, roughnessMap: grain, bumpMap: grain, bumpScale: 0.35,
  };
  const frontMat = track(new THREE.MeshPhysicalMaterial(faceParams));
  const backMat = track(new THREE.MeshPhysicalMaterial(faceParams));
  const bodyMat = track(new THREE.MeshPhysicalMaterial({ color: 0x0b0b0b, roughness: 0.5, clearcoat: opts.finish === 'matte' ? 0 : 0.6 }));
  const strapMat = track(new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.88, metalness: 0, side: THREE.DoubleSide,
    sheen: 1, sheenRoughness: 0.55, sheenColor: new THREE.Color(0x8a8a8a),
  }));
  const weave = canvasTex(paintWeave(), false);
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
  strapMat.bumpMap = weave;
  strapMat.bumpScale = 0.6;

  // ── Card ──
  const radius = Math.max(0.01, opts.cornerRadius / ppu);
  const card = new THREE.Group();
  const bodyGeo = track(new THREE.ExtrudeGeometry(cardShape(BEVEL, radius), {
    depth: CARD_DEPTH, bevelEnabled: true, bevelThickness: BEVEL, bevelSize: BEVEL, bevelSegments: 3, curveSegments: 20,
  }));
  bodyGeo.translate(0, 0, -CARD_DEPTH / 2);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  const faceGeo = track(new THREE.ShapeGeometry(cardShape(BEVEL, radius), 20));
  {
    // ShapeGeometry's UVs are raw x/y — remap them onto the whole card so the art lines up with the slot
    const p = faceGeo.attributes.position, uv = faceGeo.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / CARD_W + 0.5, p.getY(i) / CARD_H + 0.5);
  }
  const faceZ = CARD_DEPTH / 2 + BEVEL + 0.0012;
  const front = new THREE.Mesh(faceGeo, frontMat);
  front.position.z = faceZ;
  const back = new THREE.Mesh(faceGeo, backMat);
  back.position.z = -faceZ;
  back.rotation.y = Math.PI;
  // Split ring through the slot: two coils, lying in the card's Y–Z plane
  const ringGeo = track(new THREE.TorusGeometry(0.12, 0.011, 10, 48));
  const ringY = CARD_H / 2 - 0.07;
  const ring1 = new THREE.Mesh(ringGeo, metal), ring2 = new THREE.Mesh(ringGeo, metal);
  ring1.position.set(-0.011, ringY, 0); ring1.rotation.set(0, Math.PI / 2 + 0.05, 0);
  ring2.position.set(0.011, ringY, 0);  ring2.rotation.set(0, Math.PI / 2 - 0.05, 0);
  card.add(body, front, back, ring1, ring2);

  // ── Clamp (rides the strap's end) ──
  const clamp = new THREE.Group();
  const clampBox = new THREE.Mesh(track(new THREE.BoxGeometry(strapW + 0.07, 0.17, 0.055)), metal);
  clampBox.position.y = 0.155;
  const clampLoop = new THREE.Mesh(track(new THREE.TorusGeometry(0.045, 0.012, 8, 24)), metal);
  clampLoop.position.y = 0.035;
  const rivetGeo = track(new THREE.CylinderGeometry(0.018, 0.018, 0.07, 12));
  const rivet = new THREE.Mesh(rivetGeo, metal);
  rivet.rotation.x = Math.PI / 2; rivet.position.y = 0.155;
  clamp.add(clampBox, clampLoop, rivet);

  // ── Strap ribbon ──
  const ribGeo = track(new THREE.BufferGeometry());
  const ribPos = new Float32Array((RIB_SEGS + 1) * 2 * 3);
  const ribUv = new Float32Array((RIB_SEGS + 1) * 2 * 2);
  const ribIdx: number[] = [];
  for (let i = 0; i <= RIB_SEGS; i++) {
    const t = i / RIB_SEGS;
    ribUv.set([0, 1 - t, 1, 1 - t], i * 4);
    if (i < RIB_SEGS) { const b = i * 2; ribIdx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
  }
  ribGeo.setAttribute('position', new THREE.BufferAttribute(ribPos, 3).setUsage(THREE.DynamicDrawUsage));
  ribGeo.setAttribute('uv', new THREE.BufferAttribute(ribUv, 2));
  ribGeo.setIndex(ribIdx);
  const ribbon = new THREE.Mesh(ribGeo, strapMat);
  ribbon.frustumCulled = false;

  // ── Rod + fold at the anchor ──
  const rod = new THREE.Group();
  const rodBar = new THREE.Mesh(track(new THREE.CylinderGeometry(0.026, 0.026, strapW + 0.5, 16)), metal);
  rodBar.rotation.z = Math.PI / 2;
  const capGeo = track(new THREE.SphereGeometry(0.042, 14, 10));
  const capL = new THREE.Mesh(capGeo, metal), capR = new THREE.Mesh(capGeo, metal);
  capL.position.x = -(strapW + 0.5) / 2; capR.position.x = (strapW + 0.5) / 2;
  rod.add(rodBar, capL, capR);
  const fold = new THREE.Group();
  const foldWrap = new THREE.Mesh(track(new THREE.CylinderGeometry(0.046, 0.046, strapW, 18)), strapMat);
  foldWrap.rotation.z = Math.PI / 2;
  const foldTail = new THREE.Mesh(track(new THREE.BoxGeometry(strapW, 0.2, 0.05)), strapMat);
  foldTail.position.y = -0.12;
  const stitch = new THREE.Mesh(track(new THREE.BoxGeometry(strapW * 0.86, 0.012, 0.056)), track(new THREE.MeshStandardMaterial({ color: opts.accent, roughness: 0.8 })));
  stitch.position.y = -0.19;
  fold.add(foldWrap, foldTail, stitch);

  const hanging = new THREE.Group();      // everything that is hidden until the intro starts
  hanging.add(card, clamp, ribbon);
  hanging.visible = false;
  scene.add(rod, fold, hanging);

  // ── Simulation ──
  const sim = new LanyardSim({ gravity: opts.gravity, damping: opts.damping, elasticity: opts.elasticity, breeze: opts.breeze });
  sim.setStrapLength(opts.strapLength / ppu);
  let liveBreeze = opts.breeze;
  let hold = opts.hold;
  const clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);

  // ── Layout ──
  let cssW = 1, cssH = 1;
  const layout = () => {
    const r = container.getBoundingClientRect();
    cssW = Math.max(1, r.width); cssH = Math.max(1, r.height);
    renderer.setSize(cssW, cssH, false);
    const worldH = cssH / ppu, worldW = cssW / ppu;
    camera.aspect = cssW / cssH;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(worldH / 2 / CAM_DIST));   // z = 0 plane ↔ CSS px
    camera.updateProjectionMatrix();
    const ax = (opts.anchor.x - 0.5) * worldW, ay = worldH / 2 - opts.anchor.y / ppu;
    const dx = ax - sim.anchor.x, dy = ay - sim.anchor.y;
    sim.anchor.set(ax, ay, 0);
    // Carry the whole rig with the anchor so a resize doesn't yank it
    sim.pos.x += dx; sim.pos.y += dy;
    for (const j of sim.joints) { j.x += dx; j.y += dy; }
    rod.position.copy(sim.anchor);
    fold.position.copy(sim.anchor);
    clip.constant = ay + 0.05;
  };

  // ── Per-frame sync: physics → meshes ──
  const pts: THREE.Vector3[] = Array.from({ length: STRAP_JOINTS + 3 }, () => new THREE.Vector3());
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const samples: THREE.Vector3[] = Array.from({ length: RIB_SEGS + 1 }, () => new THREE.Vector3());
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
  const VIEW = new THREE.Vector3(0, 0, 1), DOWN = new THREE.Vector3(0, -1, 0);
  const m4 = new THREE.Matrix4();
  const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([x, y]) => new THREE.Vector3(x * CARD_W / 2, y * CARD_H / 2, 0));
  let lastClip = '';

  const sync = () => {
    card.position.copy(sim.pos);
    card.quaternion.copy(sim.quat);

    // Strap path: anchor → joints → ring top → a little way into the clamp
    const attach = sim.attachWorld(v1);
    const lastJ = sim.joints[STRAP_JOINTS];
    const endDir = v2.subVectors(lastJ, attach);
    if (endDir.lengthSq() < 1e-8) endDir.set(0, 1, 0); else endDir.normalize();
    for (let i = 0; i <= STRAP_JOINTS; i++) pts[i].copy(sim.joints[i]);
    pts[STRAP_JOINTS + 1].copy(attach).addScaledVector(endDir, 0.2);
    pts[STRAP_JOINTS + 2].copy(attach).addScaledVector(endDir, 0.1);

    // Clamp: its up axis follows the strap's last stretch, its face turns with the card
    const right = v3.set(1, 0, 0).applyQuaternion(sim.quat);
    right.addScaledVector(endDir, -right.dot(endDir));
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0); else right.normalize();
    const fwd = v4.crossVectors(right, endDir);
    m4.makeBasis(right, endDir, fwd);
    clamp.quaternion.setFromRotationMatrix(m4);
    clamp.position.copy(attach);

    // Fold at the rod tilts with the strap's first stretch
    v4.subVectors(sim.joints[1], sim.anchor);
    if (v4.lengthSq() > 1e-8) fold.quaternion.setFromUnitVectors(DOWN, v4.normalize());

    // Ribbon: faces the camera at the top, and carries the card's twist down its length
    for (let i = 0; i <= RIB_SEGS; i++) curve.getPoint(i / RIB_SEGS, samples[i]);
    for (let i = 0; i <= RIB_SEGS; i++) {
      const t = i / RIB_SEGS;
      const tan = v1.subVectors(samples[Math.min(RIB_SEGS, i + 1)], samples[Math.max(0, i - 1)]).normalize();
      const side = v2.crossVectors(tan, VIEW);
      if (side.lengthSq() < 1e-6) side.set(-1, 0, 0); else side.normalize();
      // tan runs downward, so tan × view points to screen-left; flip to get +x at rest
      side.multiplyScalar(-1).applyAxisAngle(tan, -sim.yaw * t * t * (3 - 2 * t)).multiplyScalar(strapW / 2);
      const p = samples[i], b = i * 6;
      ribPos[b] = p.x - side.x; ribPos[b + 1] = p.y - side.y; ribPos[b + 2] = p.z - side.z;
      ribPos[b + 3] = p.x + side.x; ribPos[b + 4] = p.y + side.y; ribPos[b + 5] = p.z + side.z;
    }
    ribGeo.attributes.position.needsUpdate = true;
    ribGeo.computeVertexNormals();

    // Hit area = the card's projected outline
    let poly = '';
    for (const c of corners) {
      v1.copy(c).applyQuaternion(sim.quat).add(sim.pos).project(camera);
      poly += `${poly ? ',' : ''}${((v1.x + 1) / 2 * cssW).toFixed(1)}px ${((1 - v1.y) / 2 * cssH).toFixed(1)}px`;
    }
    if (poly !== lastClip) { lastClip = poly; hit.style.clipPath = hanging.visible ? `polygon(${poly})` : 'polygon(0 0,0 0,0 0)'; }
  };

  // ── Loop ──
  let raf = 0, last = 0, awake = false, restTime = 0;
  let inView = false, started = false, ready = false, introClip = false;
  let dragging = false;

  const breezeNow = () => (reduced || dragging ? 0 : liveBreeze);
  const canRun = () => !destroyed && ready && awake && inView && !document.hidden;

  const frame = (now: number) => {
    raf = 0;
    if (!canRun()) return;
    const dt = Math.min(1 / 30, Math.max(0, (now - last) / 1000) || 1 / 60);
    last = now;
    if (started) {
      sim.params.breeze = breezeNow();
      sim.step(dt);
      if (introClip) {
        // Stop clipping at the divider once the whole card has fallen clear of it
        let top = -Infinity;
        for (const c of corners) top = Math.max(top, v1.copy(c).applyQuaternion(sim.quat).add(sim.pos).y);
        if (top < sim.anchor.y - 0.05) { introClip = false; renderer.clippingPlanes = []; }
      }
    }
    sync();
    renderer.render(scene, camera);
    // With no breeze the scene comes to a true rest and the loop stops until something wakes it
    if (started && !dragging && breezeNow() === 0 && sim.energy() < 2e-4) {
      restTime += dt;
      if (restTime > 0.5) { awake = false; return; }
    } else restTime = 0;
    raf = requestAnimationFrame(frame);
  };
  const wake = () => {
    awake = true; restTime = 0;
    if (!raf && canRun()) { last = performance.now(); raf = requestAnimationFrame(frame); }
  };

  const maybeStart = () => {
    if (started || !ready || !inView || hold || destroyed) return;
    started = true;
    hanging.visible = true;
    const intro: Intro = reduced ? 'none' : opts.intro;
    if (intro === 'drop') {
      sim.resetDrop();
      introClip = true;
      renderer.clippingPlanes = [clip];
    } else {
      sim.resetHanging();
      if (intro === 'fade') {
        canvas.style.opacity = '0';
        canvas.style.transition = 'opacity 0.6s ease';
        requestAnimationFrame(() => { canvas.style.opacity = '1'; });
      }
    }
    lastClip = '';
    wake();
  };

  // ── Pointer ──
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const dragPlane = new THREE.Plane();
  const hitPoint = new THREE.Vector3();
  let downAt = 0, downX = 0, downY = 0, moved = 0, pointerId = -1;

  const setRay = (e: PointerEvent) => {
    const r = container.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
  };
  const flip = () => {
    if (!started) return;
    sim.targetYaw = Math.abs(sim.targetYaw) < 1e-3 ? Math.PI : 0;
    wake();
  };
  const onDown = (e: PointerEvent) => {
    if (!started || dragging || (e.pointerType === 'mouse' && e.button !== 0)) return;
    setRay(e);
    const hits = ray.intersectObject(card, true);
    if (hits.length) hitPoint.copy(hits[0].point);
    else if (!ray.ray.intersectPlane(dragPlane.setFromNormalAndCoplanarPoint(VIEW, sim.pos), hitPoint)) return;
    e.preventDefault();
    dragPlane.setFromNormalAndCoplanarPoint(VIEW, hitPoint);    // drag in the plane the card was grabbed in
    sim.startGrab(hitPoint);
    dragging = true; pointerId = e.pointerId;
    downAt = performance.now(); downX = e.clientX; downY = e.clientY; moved = 0;
    try { hit.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    hit.style.cursor = 'grabbing';
    if (introClip) { introClip = false; renderer.clippingPlanes = []; }
    wake();
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging || e.pointerId !== pointerId) return;
    moved = Math.max(moved, Math.hypot(e.clientX - downX, e.clientY - downY));
    setRay(e);
    if (ray.ray.intersectPlane(dragPlane, v1)) {
      // Keep the target within reach of the anchor, so the strap is stretched but never torn away
      const reach = sim.strapLength * 1.35 + CARD_H * 1.1;
      v2.subVectors(v1, sim.anchor);
      const d = v2.length();
      if (d > reach) v1.copy(sim.anchor).addScaledVector(v2, reach / d);
      sim.grabTarget.copy(v1);
    }
    wake();
  };
  const onUp = (e: PointerEvent) => {
    if (!dragging || e.pointerId !== pointerId) return;
    dragging = false; pointerId = -1;
    sim.endGrab();
    hit.style.cursor = 'grab';
    try { hit.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    if (e.type === 'pointerup' && performance.now() - downAt < CLICK_MS && moved < CLICK_PX) flip();
    wake();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); }
  };
  hit.addEventListener('pointerdown', onDown);
  hit.addEventListener('pointermove', onMove);
  hit.addEventListener('pointerup', onUp);
  hit.addEventListener('pointercancel', onUp);
  hit.addEventListener('keydown', onKey);

  // ── Observers ──
  const io = new IntersectionObserver((entries) => {
    inView = entries[entries.length - 1].isIntersecting;
    if (inView) { maybeStart(); if (started) wake(); }
  }, { threshold: 0.15 });
  io.observe(container);
  const ro = new ResizeObserver(() => { if (destroyed) return; layout(); if (ready) { sync(); renderer.render(scene, camera); wake(); } });
  ro.observe(container);
  const onVisibility = () => { if (!document.hidden) wake(); };
  document.addEventListener('visibilitychange', onVisibility);
  const onReduced = () => { reduced = reducedQuery.matches; wake(); };
  reducedQuery.addEventListener('change', onReduced);

  // ── Assets: fonts first, then paint ──
  layout();
  sim.resetHanging();
  (async () => {
    const [, photo, frontImg, backImg, strapImg] = await Promise.all([
      loadFonts(), loadImage(opts.photo), loadImage(opts.frontImage), loadImage(opts.backImage), loadImage(opts.strapImage),
    ]);
    if (destroyed) return;
    frontMat.map = canvasTex(frontImg ?? paintFront(opts, photo));
    backMat.map = canvasTex(backImg ?? paintBack(opts));
    let aspect = 8;
    if (strapImg) aspect = strapImg.naturalHeight / Math.max(1, strapImg.naturalWidth);
    const strapSrc = strapImg ?? (() => { const s = paintStrap(opts, opts.strapColor); aspect = s.aspect; return s.canvas; })();
    const strapTex = canvasTex(strapSrc);
    strapTex.wrapS = strapTex.wrapT = THREE.RepeatWrapping;
    const reps = sim.strapLength / (strapW * aspect);
    strapTex.repeat.set(1, reps);
    weave.repeat.set(6, Math.max(1, (sim.strapLength / strapW) * 6));
    strapMat.map = strapTex;
    frontMat.needsUpdate = backMat.needsUpdate = strapMat.needsUpdate = true;
    ready = true;
    sync();
    renderer.render(scene, camera);      // the rod is visible even before the card drops
    maybeStart();
  })();

  return {
    setLive(o) {
      sim.params.gravity = o.gravity;
      sim.params.damping = o.damping;
      sim.params.elasticity = o.elasticity;
      liveBreeze = o.breeze;
      hold = o.hold;
      maybeStart();
      wake();
    },
    flip,
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      io.disconnect(); ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      reducedQuery.removeEventListener('change', onReduced);
      hit.removeEventListener('pointerdown', onDown);
      hit.removeEventListener('pointermove', onMove);
      hit.removeEventListener('pointerup', onUp);
      hit.removeEventListener('pointercancel', onUp);
      hit.removeEventListener('keydown', onKey);
      for (const d of disposables) d.dispose();
      scene.environment = null;
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      hit.remove();
    },
  };
}
