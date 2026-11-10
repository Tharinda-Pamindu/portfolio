import * as THREE from 'three';
import { STRAP_JOINTS } from './physics';
import { paintWeaveNormal } from './art';

/* ───── The strap ─────
   A woven band, not a line: a thin extruded ribbon (front face, back face, two edges) swept along
   a chordal Catmull-Rom curve through the rope joints. Its width is in world units and the engine
   maps world units to CSS pixels, so the strap is the same width on every screen and after every
   resize with nothing to update.

   What makes it read as fabric rather than a stick:
   • the joints it is drawn through are not the raw physics joints. Each one is followed by a
     lightly under-damped spring, weighted toward the middle of the strap, so the band lags the
     swing, bows, overshoots a little and settles — while both ends stay exactly where the pin
     and the clamp are;
   • it carries the card's twist down its length and ends in the clamp's own frame;
   • the back face has its own mirrored UVs, so the print reads correctly from both sides.

   Nothing here allocates per frame. */

const THICK      = 0.018;   // total thickness, world units — a hint, not a slab
const FOLLOW_K   = 230;     // spring pulling a drawn joint toward its physics joint
const FOLLOW_ZETA = 0.55;   // damping ratio: a small overshoot, then rest
const MAX_LAG    = 0.42;    // drawn joints never stray further than this from the physics
const CLAMP_DEPTH = 0.13;   // how far past the ring top the strap runs into the clamp
/** Print starts this far below the pin, clear of the sewn fold, so the first word is never cut. */
export const PRINT_LEAD = 0.3;

export interface StrapOptions {
  width: number;            // world units
  length: number;           // rest length, world units
  color: string;
  accent: string;
  lowEnd: boolean;
  maxAnisotropy: number;
  track: <T extends { dispose(): void }>(x: T) => T;
}

export interface Strap {
  ribbon: THREE.Mesh;
  fold: THREE.Group;
  /** Print tile: `aspect` = its length / width. */
  setPrint(source: HTMLCanvasElement | HTMLImageElement, aspect: number): void;
  /** Put the drawn joints exactly on the physics joints (after a reset). */
  snap(joints: readonly THREE.Vector3[]): void;
  /** `lag` 0–1 scales the fabric follow-through (0 under prefers-reduced-motion). */
  update(dt: number, joints: readonly THREE.Vector3[], attach: THREE.Vector3, endDir: THREE.Vector3,
         clampRight: THREE.Vector3, yaw: number, lag: number): void;
  /** How much the fabric is still moving relative to the physics — part of the sleep test. */
  energy(): number;
}

const VIEW = new THREE.Vector3(0, 0, 1);
const DOWN = new THREE.Vector3(0, -1, 0);
const smooth = (t: number) => t * t * (3 - 2 * t);

export function createStrap(o: StrapOptions): Strap {
  const SEGS = o.lowEnd ? 40 : 80;            // curve samples − 1
  const hw = o.width / 2, ht = THICK / 2;
  const N = SEGS + 1;

  // ── Materials ──
  const fabric: THREE.MeshPhysicalMaterialParameters = {
    color: 0xffffff, roughness: 0.75, metalness: 0, side: THREE.DoubleSide,
    sheen: 0.35, sheenRoughness: 0.6, sheenColor: new THREE.Color(0x9a9a9a),
  };
  const mat = o.track(new THREE.MeshPhysicalMaterial(fabric));
  const foldMat = o.track(new THREE.MeshPhysicalMaterial({ ...fabric, color: new THREE.Color(o.color) }));
  let weave: THREE.CanvasTexture | null = null;
  if (!o.lowEnd) {
    weave = o.track(new THREE.CanvasTexture(paintWeaveNormal()));
    weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
    weave.anisotropy = o.maxAnisotropy;
    weave.repeat.set(7, Math.max(1, (o.length / o.width) * 7));
    mat.normalMap = weave;
    mat.normalScale.set(0.45, 0.45);
    const foldWeave = o.track(weave.clone());
    foldWeave.repeat.set(7, 3);
    foldMat.normalMap = foldWeave;
    foldMat.normalScale.set(0.45, 0.45);
  }

  // ── Ribbon geometry: 8 vertices per sample (front L/R, back L/R, left edge F/B, right edge F/B) ──
  const geo = o.track(new THREE.BufferGeometry());
  const pos = new Float32Array(N * 8 * 3);
  const uv = new Float32Array(N * 8 * 2);
  const idx: number[] = [];
  const HEM_U = 0.035;                        // the edges take the hem's colour from the print
  for (let i = 0; i < N; i++) {
    const v = 1 - i / SEGS, b = i * 16;
    uv[b] = 0;      uv[b + 1] = v;   uv[b + 2] = 1;       uv[b + 3] = v;     // front
    uv[b + 4] = 1;  uv[b + 5] = v;   uv[b + 6] = 0;       uv[b + 7] = v;     // back: mirrored, so it reads
    uv[b + 8] = HEM_U; uv[b + 9] = v; uv[b + 10] = HEM_U; uv[b + 11] = v;    // left edge
    uv[b + 12] = HEM_U; uv[b + 13] = v; uv[b + 14] = HEM_U; uv[b + 15] = v;  // right edge
    if (i < SEGS) {
      const a = i * 8, n = a + 8;
      idx.push(a, n, a + 1, a + 1, n, n + 1);                   // front (faces +normal)
      idx.push(a + 2, a + 3, n + 2, a + 3, n + 3, n + 2);       // back
      idx.push(a + 4, a + 5, n + 4, a + 5, n + 5, n + 4);       // left edge
      idx.push(a + 6, n + 6, a + 7, a + 7, n + 6, n + 7);       // right edge
    }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const ribbon = new THREE.Mesh(geo, mat);
  ribbon.frustumCulled = false;

  // ── Fold over the pin: the strap wraps the rod and is sewn back onto itself ──
  const fold = new THREE.Group();
  const wrap = new THREE.Mesh(o.track(new THREE.CylinderGeometry(0.05, 0.05, o.width, 20, 1, true)), foldMat);
  wrap.rotation.z = Math.PI / 2;
  // Two layers lying on each other below the pin, a touch thicker than the strap itself
  const lap = new THREE.Mesh(o.track(new THREE.BoxGeometry(o.width, 0.2, THICK * 2.6)), foldMat);
  lap.position.y = -0.13;
  const thread = o.track(new THREE.MeshStandardMaterial({ color: o.accent, roughness: 0.85 }));
  const stitchGeo = o.track(new THREE.BoxGeometry(o.width * 0.84, 0.011, THICK * 2.6 + 0.006));
  const stitchA = new THREE.Mesh(stitchGeo, thread), stitchB = new THREE.Mesh(stitchGeo, thread);
  stitchA.position.y = -0.085;
  stitchB.position.y = -0.2;
  fold.add(wrap, lap, stitchA, stitchB);

  // ── Drawn joints (spring followers) ──
  const drawn: THREE.Vector3[] = Array.from({ length: STRAP_JOINTS + 1 }, () => new THREE.Vector3());
  const vel: THREE.Vector3[] = Array.from({ length: STRAP_JOINTS + 1 }, () => new THREE.Vector3());
  const weight = drawn.map((_, i) => Math.sin((Math.PI * i) / (STRAP_JOINTS + 1)) ** 0.8);   // 0 at the pin
  const pts: THREE.Vector3[] = Array.from({ length: STRAP_JOINTS + 2 }, () => new THREE.Vector3());
  const curve = new THREE.CatmullRomCurve3(pts, false, 'chordal');
  const samples: THREE.Vector3[] = Array.from({ length: N }, () => new THREE.Vector3());
  const tan = new THREE.Vector3(), side = new THREE.Vector3(), nor = new THREE.Vector3(), tmp = new THREE.Vector3();
  let primed = false, lagEnergy = 0;
  const damp = 2 * FOLLOW_ZETA * Math.sqrt(FOLLOW_K);

  const snap = (joints: readonly THREE.Vector3[]) => {
    for (let i = 0; i <= STRAP_JOINTS; i++) { drawn[i].copy(joints[i]); vel[i].set(0, 0, 0); }
    primed = true; lagEnergy = 0;
  };

  return {
    ribbon, fold, snap,
    energy: () => lagEnergy,

    setPrint(source, aspect) {
      const t = o.track(new THREE.CanvasTexture(source as HTMLCanvasElement));
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = o.maxAnisotropy;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.wrapS = THREE.ClampToEdgeWrapping;
      t.wrapT = THREE.RepeatWrapping;
      // One tile covers `width × aspect` of strap, so the print is never stretched whatever the
      // strap's length. The offset pins the TOP of the tile to the pin (v runs 1 → 0 down the strap).
      const reps = o.length / (o.width * aspect);
      t.repeat.set(1, reps);
      t.offset.set(0, 1 - reps);
      mat.map = t;
      mat.needsUpdate = true;
    },

    update(dt, joints, attach, endDir, clampRight, yaw, lag) {
      if (!primed) snap(joints);

      // 1. Fabric follow-through: integrate the followers in small fixed pieces so the feel
      //    doesn't depend on the display's refresh rate
      lagEnergy = 0;
      const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
      const h = dt / steps;
      for (let i = 1; i <= STRAP_JOINTS; i++) {
        const d = drawn[i], v = vel[i], target = joints[i];
        if (lag <= 0 || dt <= 0) { d.copy(target); v.set(0, 0, 0); }
        else {
          for (let s = 0; s < steps; s++) {
            v.x += (FOLLOW_K * (target.x - d.x) - damp * v.x) * h;
            v.y += (FOLLOW_K * (target.y - d.y) - damp * v.y) * h;
            v.z += (FOLLOW_K * (target.z - d.z) - damp * v.z) * h;
            d.addScaledVector(v, h);
          }
          tmp.subVectors(d, target);
          const off = tmp.length();
          if (off > MAX_LAG) { d.copy(target).addScaledVector(tmp, MAX_LAG / off); v.multiplyScalar(0.5); }
          lagEnergy += v.lengthSq() + off * off;
        }
        // Blend by position along the strap: the ends are held, the middle is free to bow
        pts[i].lerpVectors(target, d, weight[i] * Math.min(1, lag));
      }
      pts[0].copy(joints[0]);
      pts[STRAP_JOINTS + 1].copy(attach).addScaledVector(endDir, CLAMP_DEPTH);

      // 2. Fold tilts with the strap's first stretch
      tmp.subVectors(pts[1], pts[0]);
      if (tmp.lengthSq() > 1e-8) fold.quaternion.setFromUnitVectors(DOWN, tmp.normalize());

      // 3. Sweep the band along the curve
      for (let i = 0; i < N; i++) curve.getPoint(i / SEGS, samples[i]);
      for (let i = 0; i < N; i++) {
        const t = i / SEGS;
        tan.subVectors(samples[Math.min(SEGS, i + 1)], samples[Math.max(0, i - 1)]);
        if (tan.lengthSq() < 1e-10) tan.copy(DOWN); else tan.normalize();
        // Faces the camera at the pin; tan runs downward, so view × tan is screen-right
        side.crossVectors(VIEW, tan);
        if (side.lengthSq() < 1e-6) side.set(1, 0, 0); else side.normalize();
        side.applyAxisAngle(tan, -yaw * smooth(t));
        // Over the last stretch, settle into the clamp's own frame so it enters squarely
        const k = t <= 0.82 ? 0 : smooth((t - 0.82) / 0.18);
        if (k > 0) {
          side.lerp(clampRight, k);
          side.addScaledVector(tan, -side.dot(tan));
          if (side.lengthSq() < 1e-6) side.copy(clampRight); else side.normalize();
        }
        nor.crossVectors(tan, side);          // +z at rest: toward the camera

        const p = samples[i], b = i * 24;
        const sx = side.x * hw, sy = side.y * hw, sz = side.z * hw;
        const nx = nor.x * ht, ny = nor.y * ht, nz = nor.z * ht;
        // front L, front R
        pos[b]      = p.x - sx + nx; pos[b + 1]  = p.y - sy + ny; pos[b + 2]  = p.z - sz + nz;
        pos[b + 3]  = p.x + sx + nx; pos[b + 4]  = p.y + sy + ny; pos[b + 5]  = p.z + sz + nz;
        // back L, back R
        pos[b + 6]  = p.x - sx - nx; pos[b + 7]  = p.y - sy - ny; pos[b + 8]  = p.z - sz - nz;
        pos[b + 9]  = p.x + sx - nx; pos[b + 10] = p.y + sy - ny; pos[b + 11] = p.z + sz - nz;
        // left edge F, B
        pos[b + 12] = pos[b];     pos[b + 13] = pos[b + 1];  pos[b + 14] = pos[b + 2];
        pos[b + 15] = pos[b + 6]; pos[b + 16] = pos[b + 7];  pos[b + 17] = pos[b + 8];
        // right edge F, B
        pos[b + 18] = pos[b + 3]; pos[b + 19] = pos[b + 4];  pos[b + 20] = pos[b + 5];
        pos[b + 21] = pos[b + 9]; pos[b + 22] = pos[b + 10]; pos[b + 23] = pos[b + 11];
      }
      geo.attributes.position.needsUpdate = true;
      geo.computeVertexNormals();
    },
  };
}
