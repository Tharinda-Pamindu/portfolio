import * as THREE from 'three';
import { STRAP_JOINTS } from './physics';
import { paintWeaveNormal } from './art';

/* ───── The strap ─────
   Modelled on how a lanyard actually hangs from a peg: ONE length of webbing looped over the pin,
   both ends crimped into the clamp. So there are two layers. They part around the pin (a small
   teardrop), come together a little way down, and run as a doubled band into the clamp.

   Each layer is a sheet swept along a chordal Catmull-Rom curve through the rope joints, offset
   either side of it. Widths are world units and the engine maps world units to CSS pixels, so the
   strap is the same width on every screen and after every resize with nothing to update.

   What makes it read as fabric rather than a stick:
   • the joints it is drawn through are not the raw physics joints. Each is followed by a lightly
     under-damped spring, weighted toward the middle of the strap, so the band lags the swing,
     bows, overshoots a little and settles — while both ends stay exactly on the pin and the clamp;
   • it carries the card's twist down its length and ends in the clamp's own frame;
   • the rear layer has mirrored UVs, so the print reads correctly from both sides.

   Nothing here allocates per frame. */

const PIN_GAP     = 0.05;    // half the distance between the layers where they pass the pin
const LAYER_GAP   = 0.007;   // …and where they lie together
const MERGE_AT    = 0.34;    // fraction of the strap over which the teardrop closes
const FOLLOW_K    = 230;     // spring pulling a drawn joint toward its physics joint
const FOLLOW_ZETA = 0.55;    // damping ratio: a small overshoot, then rest
const MAX_LAG     = 0.42;    // drawn joints never stray further than this from the physics
const CLAMP_DEPTH = 0.13;    // how far past the ring top the strap runs into the clamp
/** Print starts this far below the pin, so the first letter is clear of the bend. */
export const PRINT_LEAD = 0.16;

export interface StrapOptions {
  width: number;            // world units
  length: number;           // rest length, world units
  color: string;
  lowEnd: boolean;
  maxAnisotropy: number;
  track: <T extends { dispose(): void }>(x: T) => T;
}

export interface Strap {
  ribbon: THREE.Mesh;
  /** The bend over the pin. Lives at the anchor and tilts with the strap. */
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
  const hw = o.width / 2;
  const N = SEGS + 1;

  // ── Materials: matte webbing with a light sheen ──
  const fabric: THREE.MeshPhysicalMaterialParameters = {
    color: 0xffffff, roughness: 0.75, metalness: 0, side: THREE.DoubleSide,
    sheen: 0.35, sheenRoughness: 0.6, sheenColor: new THREE.Color(0x9a9a9a),
  };
  const mat = o.track(new THREE.MeshPhysicalMaterial(fabric));
  const bendMat = o.track(new THREE.MeshPhysicalMaterial({ ...fabric, color: new THREE.Color(o.color) }));
  if (!o.lowEnd) {
    const weave = o.track(new THREE.CanvasTexture(paintWeaveNormal()));
    weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
    weave.anisotropy = o.maxAnisotropy;
    const across = Math.max(6, Math.round(o.width * 28));    // rib density stays the same at any width
    weave.repeat.set(across, Math.max(1, (o.length / o.width) * across));
    mat.normalMap = weave;
    mat.normalScale.set(0.45, 0.45);
    const bendWeave = o.track(weave.clone());
    bendWeave.repeat.set(across, 4);
    bendMat.normalMap = bendWeave;
    bendMat.normalScale.set(0.45, 0.45);
  }

  // ── Geometry: 4 vertices per sample — front layer L/R, rear layer L/R ──
  const geo = o.track(new THREE.BufferGeometry());
  const pos = new Float32Array(N * 4 * 3);
  const uv = new Float32Array(N * 4 * 2);
  const idx: number[] = [];
  for (let i = 0; i < N; i++) {
    const v = 1 - i / SEGS, b = i * 8;
    uv[b] = 0;     uv[b + 1] = v;   uv[b + 2] = 1;   uv[b + 3] = v;     // front layer
    uv[b + 4] = 1; uv[b + 5] = v;   uv[b + 6] = 0;   uv[b + 7] = v;     // rear layer: mirrored, so it reads
    if (i < SEGS) {
      const a = i * 4, n = a + 4;
      idx.push(a, n, a + 1, a + 1, n, n + 1);                 // front layer faces the camera
      idx.push(a + 2, a + 3, n + 2, a + 3, n + 3, n + 2);     // rear layer faces away
    }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const ribbon = new THREE.Mesh(geo, mat);
  ribbon.frustumCulled = false;

  // ── The bend over the pin: half a tube joining the front layer to the rear one ──
  const fold = new THREE.Group();
  const bend = new THREE.Mesh(
    o.track(new THREE.CylinderGeometry(PIN_GAP, PIN_GAP, o.width, 24, 1, true, 0, Math.PI)), bendMat,
  );
  bend.rotation.z = Math.PI / 2;      // tube axis along the pin; the open half faces down the strap
  fold.add(bend);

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

      // 2. The bend over the pin tilts with the strap's first stretch
      tmp.subVectors(pts[1], pts[0]);
      if (tmp.lengthSq() > 1e-8) fold.quaternion.setFromUnitVectors(DOWN, tmp.normalize());

      // 3. Sweep both layers along the curve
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

        // Teardrop: wide apart at the pin, together by MERGE_AT, zero slope at both ends of the blend
        const gap = LAYER_GAP + (PIN_GAP - LAYER_GAP) * (1 - smooth(Math.min(1, t / MERGE_AT)));
        const p = samples[i], b = i * 12;
        const sx = side.x * hw, sy = side.y * hw, sz = side.z * hw;
        const nx = nor.x * gap, ny = nor.y * gap, nz = nor.z * gap;
        pos[b]      = p.x - sx + nx; pos[b + 1]  = p.y - sy + ny; pos[b + 2]  = p.z - sz + nz;   // front L
        pos[b + 3]  = p.x + sx + nx; pos[b + 4]  = p.y + sy + ny; pos[b + 5]  = p.z + sz + nz;   // front R
        pos[b + 6]  = p.x - sx - nx; pos[b + 7]  = p.y - sy - ny; pos[b + 8]  = p.z - sz - nz;   // rear L
        pos[b + 9]  = p.x + sx - nx; pos[b + 10] = p.y + sy - ny; pos[b + 11] = p.z + sz - nz;   // rear R
      }
      geo.attributes.position.needsUpdate = true;
      geo.computeVertexNormals();
    },
  };
}
