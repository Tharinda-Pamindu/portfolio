import { Quaternion, Vector3 } from 'three';

/* ───── Lanyard physics ─────
   Hand-written, no library. Two things are simulated together:

   • the strap — a short chain of light particles joined by UNILATERAL distance constraints
     (they only pull when stretched, like fabric) with a little compliance, so it is elastic;
   • the card — a rigid body (position + quaternion, linear + angular velocity, box inertia).

   The solver is XPBD with many small substeps and one constraint pass per substep. Positions are
   corrected directly and velocities are derived from the positions afterwards, which is what makes
   it unconditionally stable: a hard yank stretches the strap, it cannot make it explode.

   Units: the card is CARD_W × CARD_H world units; the engine maps units to pixels. */

export const CARD_W = 1.6;
export const CARD_H = 2.25;
/** Where the strap meets the card: the top of the split ring, just above the card's top edge. */
export const ATTACH_Y = CARD_H / 2 + 0.05;

const JOINTS       = 5;        // free strap particles between the anchor and the card
const SUBSTEPS     = 10;
const JOINT_MASS   = 0.04;     // card mass is 1
const HARD_STRETCH = 1.45;     // beyond this the strap stops being elastic
const COLLIDE_HZ   = 0.07;     // half-thickness of the card as the strap sees it
const MAX_SPEED    = 40;
const MAX_SPIN     = 28;
const STRAP_DAMPING = 2.6;     // per second, on top of the air damping (≈3 in total by default)
const TORSION_K    = 3.2;      // the strap resisting being wound up
const TORSION_C    = 0.75;

export interface SimParams {
  gravity: number;      // units / s²
  damping: number;      // air damping, per second
  elasticity: number;   // 0 = stiff strap, 1 = very stretchy
  breeze: number;       // 0 = still air
}

const _a = new Vector3(), _b = new Vector3(), _c = new Vector3(), _d = new Vector3();
const _n = new Vector3(), _r = new Vector3(), _t = new Vector3(), _tau = new Vector3();
const _m = new Vector3(), _m0 = new Vector3(), _imp = new Vector3();
const _q = new Quaternion(), _qi = new Quaternion();

const wrapPi = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

export class LanyardSim {
  readonly anchor = new Vector3();
  /** joints[0] is the anchor; joints[1..JOINTS] are free. */
  readonly joints: Vector3[] = [];
  private readonly jPrev: Vector3[] = [];
  private readonly jVel: Vector3[] = [];

  readonly pos = new Vector3();
  readonly quat = new Quaternion();
  readonly vel = new Vector3();
  readonly omega = new Vector3();
  private readonly prevPos = new Vector3();
  private readonly prevQuat = new Quaternion();

  private readonly attachLocal = new Vector3(0, ATTACH_Y, 0);
  private readonly invInertia = new Vector3();
  private readonly inertia = new Vector3();

  /** Unwrapped facing angle about the vertical: 0 = front to camera, π = back. Winds past ±π. */
  yaw = 0;
  /** Where the strap's torsion wants the card to face. Flipping the card sets this to π. */
  targetYaw = 0;

  grabbing = false;
  private readonly grabLocal = new Vector3();
  readonly grabTarget = new Vector3();

  private time = 0;
  private segLen = 0.4;
  strapLength = 2.4;
  params: SimParams;

  constructor(params: SimParams) {
    this.params = params;
    for (let i = 0; i <= JOINTS; i++) {
      this.joints.push(new Vector3());
      this.jPrev.push(new Vector3());
      this.jVel.push(new Vector3());
    }
    // Box inertia for mass 1. The thickness is inflated a little so the thin axis isn't twitchy.
    const w = CARD_W, h = CARD_H, d = 0.12;
    this.inertia.set((h * h + d * d) / 12, (w * w + d * d) / 12, (w * w + h * h) / 12);
    this.invInertia.set(1 / this.inertia.x, 1 / this.inertia.y, 1 / this.inertia.z);
  }

  setStrapLength(len: number) {
    this.strapLength = Math.max(0.3, len);
    this.segLen = this.strapLength / (JOINTS + 1);
  }

  /** Card hanging straight down at rest, facing `targetYaw`. */
  resetHanging() {
    for (let i = 0; i <= JOINTS; i++) {
      this.joints[i].set(this.anchor.x, this.anchor.y - i * this.segLen, this.anchor.z);
      this.jPrev[i].copy(this.joints[i]);
      this.jVel[i].set(0, 0, 0);
    }
    this.pos.set(this.anchor.x, this.anchor.y - this.strapLength - ATTACH_Y, this.anchor.z);
    this.quat.setFromAxisAngle(_a.set(0, 1, 0), this.targetYaw);
    this.yaw = this.targetYaw;
    this.vel.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    this.grabbing = false;
  }

  /** Card parked just above the anchor line, strap slack, with a little tilt and spin, ready to fall. */
  resetDrop() {
    this.targetYaw = 0;
    this.yaw = 0;
    this.pos.set(this.anchor.x + 0.12, this.anchor.y + CARD_H / 2 + 0.25, this.anchor.z + 0.02);
    this.quat.setFromAxisAngle(_a.set(0, 0, 1), 0.22);
    this.vel.set(0.25, 0, 0);
    this.omega.set(0.5, 0.35, 1.1);
    this.attachWorld(_b);
    for (let i = 0; i <= JOINTS; i++) {
      this.joints[i].lerpVectors(this.anchor, _b, i / (JOINTS + 1));
      this.jPrev[i].copy(this.joints[i]);
      this.jVel[i].set(0, 0, 0);
    }
    this.grabbing = false;
  }

  attachWorld(out: Vector3) {
    return out.copy(this.attachLocal).applyQuaternion(this.quat).add(this.pos);
  }

  startGrab(worldPoint: Vector3) {
    _qi.copy(this.quat).invert();
    this.grabLocal.copy(worldPoint).sub(this.pos).applyQuaternion(_qi);
    this.grabTarget.copy(worldPoint);
    this.grabbing = true;
  }
  endGrab() { this.grabbing = false; }

  /** Kinetic "how much is still moving" measure, used to decide when the scene may sleep. */
  energy() {
    let e = this.vel.lengthSq() + this.omega.lengthSq() * 0.3;
    for (let i = 1; i <= JOINTS; i++) e += this.jVel[i].lengthSq() * 0.05;
    return e + Math.abs(this.yaw - this.targetYaw) * 0.01;
  }

  step(dt: number) {
    const h = dt / SUBSTEPS;
    for (let s = 0; s < SUBSTEPS; s++) this.substep(h);
    if (!Number.isFinite(this.pos.x + this.pos.y + this.pos.z + this.quat.w)) this.resetHanging();
  }

  // out = I⁻¹ · v, in world space
  private applyInvInertia(v: Vector3, out: Vector3) {
    _qi.copy(this.quat).invert();
    out.copy(v).applyQuaternion(_qi).multiply(this.invInertia).applyQuaternion(this.quat);
    return out;
  }

  // Generalised inverse mass of the body for a correction along n applied at offset r
  private bodyW(r: Vector3, n: Vector3) {
    _c.crossVectors(r, n);
    this.applyInvInertia(_c, _d);
    return 1 + _c.dot(_d);
  }

  // Apply a positional impulse p at offset r
  private bodyCorrect(p: Vector3, r: Vector3) {
    this.pos.add(p);                                   // inverse mass is 1
    _c.crossVectors(r, p);
    this.applyInvInertia(_c, _d);
    const len = _d.length();
    if (len > 0.5) _d.multiplyScalar(0.5 / len);       // never rotate more than ~30° in one correction
    _q.set(_d.x, _d.y, _d.z, 0).multiply(this.quat);
    this.quat.set(
      this.quat.x + 0.5 * _q.x, this.quat.y + 0.5 * _q.y,
      this.quat.z + 0.5 * _q.z, this.quat.w + 0.5 * _q.w,
    ).normalize();
  }

  // Distance constraint between two strap particles. Only acts when stretched past `rest`.
  private solveRope(i: number, j: number, rest: number, alpha: number) {
    const a = this.joints[i], b = this.joints[j];
    const wa = i === 0 ? 0 : 1 / JOINT_MASS, wb = 1 / JOINT_MASS;
    _n.subVectors(b, a);
    const dist = _n.length();
    if (dist <= rest || dist < 1e-7) return;
    _n.multiplyScalar(1 / dist);
    const dl = (dist - rest) / (wa + wb + alpha);
    a.addScaledVector(_n, dl * wa);
    b.addScaledVector(_n, -dl * wb);
  }

  // Distance constraint between a point (inverse mass wp; 0 = immovable target) and a point on the card.
  private solveBodyPoint(p: Vector3, wp: number, local: Vector3, rest: number, alpha: number, unilateral: boolean) {
    _r.copy(local).applyQuaternion(this.quat);
    _n.copy(_r).add(this.pos).sub(p);                  // from the point toward the card
    const dist = _n.length();
    if (dist < 1e-7 || (unilateral && dist <= rest)) return;
    _n.multiplyScalar(1 / dist);
    const dl = (dist - rest) / (wp + this.bodyW(_r, _n) + alpha);
    if (wp > 0) p.addScaledVector(_n, dl * wp);
    _t.copy(_n).multiplyScalar(-dl);
    this.bodyCorrect(_t, _r);
  }

  // Keep a strap point out of the card's volume, pushing the card back with equal and opposite weight.
  private collide(p: Vector3, wp: number, q: Vector3 | null) {
    _qi.copy(this.quat).invert();
    _a.copy(p).sub(this.pos).applyQuaternion(_qi);
    const hx = CARD_W / 2 + 0.03, hy = CARD_H / 2;
    if (Math.abs(_a.x) >= hx || Math.abs(_a.y) >= hy || Math.abs(_a.z) >= COLLIDE_HZ) return;
    // Leave through the nearest face: front/back, or out over the top edge by the ring.
    const dz = COLLIDE_HZ - Math.abs(_a.z), dy = hy - _a.y;
    let depth: number;
    if (dy < dz) { _n.set(0, 1, 0); depth = dy; }
    else { _n.set(0, 0, _a.z >= 0 ? 1 : -1); depth = dz; }
    _n.applyQuaternion(this.quat);
    _r.copy(p).sub(this.pos);
    const dl = depth / (wp + this.bodyW(_r, _n));
    p.addScaledVector(_n, dl * wp);
    if (q) q.addScaledVector(_n, dl * wp);
    _imp.copy(_n).multiplyScalar(-dl);
    this.bodyCorrect(_imp, _r);
  }

  private substep(h: number) {
    const { gravity, damping, elasticity, breeze } = this.params;
    this.time += h;
    const t = this.time;
    // Extra damping only at very low speed (like the friction in a real clasp): a lively swing is
    // untouched, but the long tail of millimetre wobble dies in a couple of seconds, so the scene
    // can actually come to rest and stop rendering.
    const calm = this.grabbing ? 0 : 2.2 * Math.max(0, 1 - (this.vel.length() + this.omega.length() * 0.5) / 0.6);
    const lin = Math.exp(-(damping + calm) * h);
    const ang = Math.exp(-(damping * 1.4 + calm + (this.grabbing ? 2.5 : 0)) * h);

    // ── Strap particles ──
    for (let i = 1; i <= JOINTS; i++) {
      const v = this.jVel[i];
      v.y -= gravity * h;
      v.multiplyScalar(Math.exp(-(damping + STRAP_DAMPING) * h));   // webbing sheds motion fast
      this.jPrev[i].copy(this.joints[i]);
      this.joints[i].addScaledVector(v, h);
    }

    // ── Card: forces ──
    this.vel.y -= gravity * h;
    _tau.set(0, 0, 0);

    // Air. A flat card only feels the air along its normal, and the pressure centre sits toward
    // the leading edge — that offset is the torque that makes a card flutter when it moves broadside.
    _n.set(0, 0, 1).applyQuaternion(this.quat);
    const vn = this.vel.dot(_n);
    const k = Math.min(0.9, (0.35 + 0.55 * Math.abs(vn)) * h);   // implicit-ish: can never reverse vn
    const dv = -vn * k;
    this.vel.addScaledVector(_n, dv);
    _t.copy(this.vel).addScaledVector(_n, -this.vel.dot(_n));    // in-plane velocity
    const vt = _t.length();
    if (vt > 1e-4) {
      _t.multiplyScalar((0.2 * CARD_H * Math.min(1, vt / 3)) / vt);  // pressure-centre offset
      _a.copy(_n).multiplyScalar(dv / h);                             // the drag force
      _tau.add(_b.crossVectors(_t, _a));
    }

    // Breeze: a slow, never-repeating push and turn. Deliberately tiny.
    if (breeze > 0) {
      this.vel.x += breeze * 0.55 * (Math.sin(t * 0.61) + 0.5 * Math.sin(t * 1.37 + 1.3)) * h;
      this.vel.z += breeze * 0.35 * Math.sin(t * 0.43 + 2.1) * h;
      _tau.y += breeze * 0.11 * (Math.sin(t * 0.29 + 0.7) + 0.6 * Math.sin(t * 0.83));
    }

    // Strap torsion: wound-up webbing wants to unwind toward targetYaw.
    const twist = Math.max(-Math.PI * 2, Math.min(Math.PI * 2, this.yaw - this.targetYaw));
    _tau.y += -TORSION_K * twist - TORSION_C * this.omega.y;

    // ω += h · I⁻¹(τ − ω × Iω), done in the card's own frame where I is diagonal
    _qi.copy(this.quat).invert();
    _a.copy(this.omega).applyQuaternion(_qi);
    _b.copy(_tau).applyQuaternion(_qi);
    _c.copy(_a).multiply(this.inertia);
    _d.crossVectors(_a, _c);
    _b.sub(_d).multiply(this.invInertia);
    _a.addScaledVector(_b, h).applyQuaternion(this.quat);
    this.omega.copy(_a).multiplyScalar(ang);
    this.vel.multiplyScalar(lin);

    const sp = this.vel.length();
    if (sp > MAX_SPEED) this.vel.multiplyScalar(MAX_SPEED / sp);
    const sw = this.omega.length();
    if (sw > MAX_SPIN) this.omega.multiplyScalar(MAX_SPIN / sw);

    // ── Card: integrate ──
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    this.pos.addScaledVector(this.vel, h);
    _q.set(this.omega.x, this.omega.y, this.omega.z, 0).multiply(this.quat);
    this.quat.set(
      this.quat.x + 0.5 * h * _q.x, this.quat.y + 0.5 * h * _q.y,
      this.quat.z + 0.5 * h * _q.z, this.quat.w + 0.5 * h * _q.w,
    ).normalize();

    // ── Constraints ──
    this.joints[0].copy(this.anchor);
    const alpha = (0.00005 + elasticity * 0.001) / (h * h);   // ≈3% stretch at rest by default
    for (let i = 0; i < JOINTS; i++) this.solveRope(i, i + 1, this.segLen, alpha);
    this.solveBodyPoint(this.joints[JOINTS], 1 / JOINT_MASS, this.attachLocal, this.segLen, alpha, true);
    // Hard stop: elastic up to a point, then it simply holds
    for (let i = 0; i < JOINTS; i++) this.solveRope(i, i + 1, this.segLen * HARD_STRETCH, 0);
    this.solveBodyPoint(this.joints[JOINTS], 1 / JOINT_MASS, this.attachLocal, this.segLen * HARD_STRETCH, 0, true);

    if (this.grabbing) this.solveBodyPoint(this.grabTarget, 0, this.grabLocal, 0, 0.0006 / (h * h), false);

    for (let i = 1; i <= JOINTS; i++) {
      this.collide(this.joints[i], 1 / JOINT_MASS, null);
      if (i < JOINTS) {
        // Segment midpoints too, so the card's edge can't slip between two particles
        _m.addVectors(this.joints[i], this.joints[i + 1]).multiplyScalar(0.5);
        _m0.copy(_m);
        this.collide(_m, 1 / JOINT_MASS, null);
        _m.sub(_m0);
        this.joints[i].add(_m);
        this.joints[i + 1].add(_m);
      }
    }
    this.joints[0].copy(this.anchor);

    // ── Velocities from positions ──
    for (let i = 1; i <= JOINTS; i++) {
      this.jVel[i].subVectors(this.joints[i], this.jPrev[i]).multiplyScalar(1 / h);
      const s = this.jVel[i].length();
      if (s > MAX_SPEED) this.jVel[i].multiplyScalar(MAX_SPEED / s);
    }
    this.vel.subVectors(this.pos, this.prevPos).multiplyScalar(1 / h);
    _q.copy(this.prevQuat).invert().premultiply(this.quat);        // Δq = q · q_prev⁻¹
    const s = (_q.w >= 0 ? 2 : -2) / h;
    this.omega.set(_q.x * s, _q.y * s, _q.z * s);

    // ── Facing angle, unwrapped so a flip winds the strap instead of snapping ──
    _n.set(0, 0, 1).applyQuaternion(this.quat);
    if (_n.x * _n.x + _n.z * _n.z > 0.04) this.yaw += wrapPi(Math.atan2(_n.x, _n.z) - this.yaw);
  }
}

export const STRAP_JOINTS = JOINTS;
