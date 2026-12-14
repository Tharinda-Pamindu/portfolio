import * as THREE from 'three';

/* ───── Lanyard physics for the 3D badge ─────
   Ported from the owner's reference <Lanyard /> (plain three.js) and scaled to this scene.

   • The strap is a short chain of JOINTS rope segments from the anchor to the hang point (the top
     of the split ring). Segments are UNILATERAL — they only pull when stretched — and elastic:
     tension = hold·tanh(stiffness·stretch/hold) + spring·stretch + damping·stretch-rate, applied
     as a capped impulse per substep, so a hard yank stretches the strap instead of exploding it.
   • The card is a rigid body (position, quaternion, linear + angular velocity, box inertia). It
     tumbles, feels broadside air drag, and a torsion spring on its hanging axis winds the strap
     toward `turn` — which is how a click flips it over.
   • A grabbed card is pinned at the grabbed point (so it pivots there) and a grip torque holds the
     orientation it was grabbed in.
   • Strap nodes are pushed out of the card's box, so the strap never passes through it.

   The reference works in a world where the card is 1.6 wide. `scale` is this scene's card width
   divided by 1.6; every length-dependent constant is multiplied (or divided) by it, so the badge
   swings with the same timing as the reference at any size. */

export const JOINTS = 4;
const NODE_WEIGHT = 1 / 0.05;      // inverse mass of a strap node (the card's is 1)
const MAX_STEP = 1 / 960;
const ITERATIONS = 2;
export const FLIP_SPIN = 9;
const DROP_SWING = 0.5;            // the strap starts this far out to the side (radians), so it swings when caught

const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const scratch = {
  a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), d: new THREE.Vector3(),
  e: new THREE.Vector3(), f: new THREE.Vector3(), g: new THREE.Vector3(), pin: new THREE.Vector3(),
  local: new THREE.Vector3(), q: new THREE.Quaternion(), r: new THREE.Quaternion(), inverse: new THREE.Quaternion(),
};
const Z = new THREE.Vector3(0, 0, 1);
const Y = new THREE.Vector3(0, 1, 0);

/** `card`: { width, height, thickness, hangY, boxTop } in scene units; `scale` as described above. */
export function createSimulation(card, scale) {
  const vectors = () => Array.from({ length: JOINTS + 1 }, () => new THREE.Vector3());
  const t = card.thickness;
  return {
    scale,
    card,
    nodes: vectors(),
    previous: vectors(),
    velocities: vectors(),
    lengths: new Float64Array(JOINTS),
    impulses: new Float64Array(JOINTS),
    rest: 1,
    anchor: new THREE.Vector3(),
    body: {
      position: new THREE.Vector3(),
      previous: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      previousQuaternion: new THREE.Quaternion(),
      angular: new THREE.Vector3(),
      mass: 1,
      inverseInertia: new THREE.Vector3(
        12 / (card.height * card.height + t * t),
        12 / (card.width * card.width + t * t),
        12 / (card.width * card.width + card.height * card.height),
      ),
      hang: new THREE.Vector3(0, card.hangY, 0),
    },
    box: {
      halfWidth: card.width / 2 + 0.01 * scale,
      bottom: -card.height / 2 - 0.01 * scale,
      top: card.boxTop,
      face: t / 2 + 0.012 * scale,
    },
    grab: null,
    turn: 0,        // where the strap's torsion wants the card to face (plus restYaw)
    restYaw: 0,
    twist: 0,
    twistRaw: 0,
    calm: 0,
  };
}

/** Physics parameters for this scene. All the reference's knobs at their defaults (0.5). */
export function physicsParams(sim, { gravity = 1, damping = 0.5, elasticity = 0.5, breeze = 0 } = {}) {
  const S = sim.scale;
  const g = 40 * S * clamp(gravity, 0, 3);
  const weight = Math.max(g, 20 * S);
  const springy = clamp(elasticity, 0, 1);
  const settle = clamp(damping, 0, 1);
  return {
    gravity: g,
    hold: weight * mix(2.2, 5.5, springy),
    stiffness: (weight / S) * 10 * JOINTS,
    spring: (weight / S) * mix(0.1, 0.4, springy) * JOINTS,
    bandDamping: (weight / S) * mix(0.3, 0.08, springy) * JOINTS,
    linearDrag: 0.25 * Math.pow(16, settle),
    angularDrag: 0.5 * Math.pow(12, settle),
    air: 0.15 / S,
    broadside: 0.5 / S,
    spinAir: 0.03,
    nodeDrag: 2,
    nodeAir: 0.2 / S,
    twist: 30,
    twistDamping: 3,
    grip: 40 * S * S,          // through the inverse inertia, which shrinks with S²
    gripDamping: 6 * S * S,
    breeze: clamp(breeze, 0, 1),
    maxSpeed: 60 * S,
  };
}

/** Push a strap point that ended up inside the card out to the nearest face. The top of the card,
    where the strap goes into the clamp, is left alone. Returns true if it moved the point. */
export function keepOffCard(sim, point) {
  const { box, body } = sim;
  const local = scratch.local.subVectors(point, body.position).applyQuaternion(scratch.inverse.copy(body.quaternion).invert());
  if (Math.abs(local.x) > box.halfWidth || local.y > box.top || local.y < box.bottom) return false;
  if (Math.abs(local.z) >= box.face) return false;
  local.z = local.z > 1e-4 ? box.face : -box.face;
  point.copy(local.applyQuaternion(body.quaternion).add(body.position));
  return true;
}

const applyInverseInertia = (body, vector, out) => {
  scratch.r.copy(body.quaternion).invert();
  out.copy(vector).applyQuaternion(scratch.r);
  out.set(out.x * body.inverseInertia.x, out.y * body.inverseInertia.y, out.z * body.inverseInertia.z);
  return out.applyQuaternion(body.quaternion);
};

const rotateBody = (q, w) => {
  const { x: qx, y: qy, z: qz, w: qw } = q;
  q.x += 0.5 * (w.x * qw + w.y * qz - w.z * qy);
  q.y += 0.5 * (w.y * qw + w.z * qx - w.x * qz);
  q.z += 0.5 * (w.z * qw + w.x * qy - w.y * qx);
  q.w += 0.5 * (-w.x * qx - w.y * qy - w.z * qz);
  q.normalize();
};

const bodyWeight = (body, r, normal) => {
  const rn = scratch.c.crossVectors(r, normal);
  return 1 / body.mass + rn.dot(applyInverseInertia(body, rn, scratch.d));
};

const pushBody = (body, r, impulse) => {
  body.position.addScaledVector(impulse, 1 / body.mass);
  rotateBody(body.quaternion, applyInverseInertia(body, scratch.e.crossVectors(r, impulse), scratch.f));
};

function solveSegment(sim, i, h, physics) {
  const { nodes, body } = sim;
  const a = nodes[i];
  const wa = i === 0 ? 0 : NODE_WEIGHT;
  const last = i === JOINTS - 1;
  const r = scratch.g;
  let b = nodes[i + 1];
  if (last) {
    r.copy(body.hang).applyQuaternion(body.quaternion);
    b = scratch.b.copy(body.position).add(r);
  }
  const delta = scratch.a.subVectors(b, a);
  const length = delta.length();
  const stretch = length - sim.rest;
  if (stretch <= 0 || length < 1e-9) return;
  const normal = delta.divideScalar(length);
  const wb = last ? bodyWeight(body, r, normal) : NODE_WEIGHT;
  const rate = (length - sim.lengths[i]) / h;
  const tension =
    physics.hold * Math.tanh((physics.stiffness * stretch) / physics.hold) +
    physics.spring * stretch +
    physics.bandDamping * Math.max(0, rate);
  const room = tension * h * h - sim.impulses[i];
  if (room <= 0) return;
  const lambda = Math.min(stretch / (wa + wb), room);
  sim.impulses[i] += lambda;
  if (wa) a.addScaledVector(normal, lambda * wa);
  if (last) pushBody(body, r, normal.multiplyScalar(-lambda));
  else b.addScaledVector(normal, -lambda * wb);
}

function solvePin(body, grab, target) {
  const r = scratch.g.copy(grab.local).applyQuaternion(body.quaternion);
  const delta = scratch.a.copy(target).sub(body.position).sub(r);
  const distance = delta.length();
  if (distance < 1e-9) return;
  const normal = delta.divideScalar(distance);
  const lambda = distance / bodyWeight(body, r, normal);
  pushBody(body, r, normal.multiplyScalar(lambda));
}

/** Strap straight down from the anchor, card hanging below it, facing `restYaw`. */
export function placeHanging(sim) {
  const { nodes, previous, velocities, body, anchor } = sim;
  nodes[0].copy(anchor);
  for (let i = 1; i <= JOINTS; i++) nodes[i].copy(nodes[i - 1]).setY(nodes[i - 1].y - sim.rest);
  body.quaternion.setFromAxisAngle(Y, sim.restYaw);
  const offset = scratch.a.copy(body.hang).applyQuaternion(body.quaternion);
  body.position.copy(nodes[JOINTS]).sub(offset);
  body.previous.copy(body.position);
  body.previousQuaternion.copy(body.quaternion);
  body.velocity.set(0, 0, 0);
  body.angular.set(0, 0, 0);
  for (let i = 0; i <= JOINTS; i++) {
    previous[i].copy(nodes[i]);
    velocities[i].set(0, 0, 0);
  }
  sim.lengths.fill(sim.rest);
  sim.grab = null;
  sim.turn = 0;
  sim.twist = sim.restYaw;
  sim.twistRaw = sim.restYaw;
  sim.calm = 0;
}

/** The drop intro's held pose: the whole rig lifted clear above the anchor line and swung out to
    the side. Returns the state `stepDrop` needs. */
export function prepareDrop(sim) {
  placeHanging(sim);
  const { nodes, previous, body, anchor, card } = sim;
  const lift = anchor.y - (body.position.y - card.height / 2) + 0.05 * sim.scale;
  for (let i = 0; i <= JOINTS; i++) { nodes[i].y += lift; previous[i].y += lift; }
  body.position.y += lift;
  body.previous.y += lift;
  const top = nodes[0];
  const turn = new THREE.Quaternion().setFromAxisAngle(Z, DROP_SWING);
  const swingAround = (p) => p.sub(top).applyQuaternion(turn).add(top);
  for (let i = 1; i <= JOINTS; i++) { swingAround(nodes[i]); previous[i].copy(nodes[i]); }
  swingAround(body.position);
  body.previous.copy(body.position);
  body.quaternion.premultiply(turn).multiply(new THREE.Quaternion().setFromAxisAngle(Y, 0.35));
  body.previousQuaternion.copy(body.quaternion);
  return {
    lift,
    elapsed: 0,
    nodes: nodes.map((n) => n.clone()),
    position: body.position.clone(),
    quaternion: body.quaternion.clone(),
  };
}

/** Hold the raised pose until `delay` has passed, then let the strap top fall freely to the
    anchor; the card falls with it and is caught by the strap. Returns false once the drop is over. */
export function stepDrop(sim, drop, dt, holding, delay, gravity) {
  if (!holding) drop.elapsed += dt;
  if (holding || drop.elapsed < delay) {
    for (let i = 0; i <= JOINTS; i++) {
      sim.nodes[i].copy(drop.nodes[i]);
      sim.previous[i].copy(drop.nodes[i]);
      sim.velocities[i].set(0, 0, 0);
    }
    sim.body.position.copy(drop.position);
    sim.body.quaternion.copy(drop.quaternion);
    sim.body.velocity.set(0, 0, 0);
    sim.body.angular.set(0, 0, 0);
    return true;
  }
  const t = drop.elapsed - delay;
  const remain = Math.max(0, drop.lift - 0.5 * Math.max(gravity, 1) * t * t);
  sim.nodes[0].y = sim.anchor.y + remain;
  sim.previous[0].y = sim.nodes[0].y;
  return remain > 0;
}

/** Quick click: flip to the back, or back to the front, spinning the way the click suggests. */
export function flip(sim, point, cameraPosition) {
  const body = sim.body;
  const up = scratch.a.set(0, 1, 0).applyQuaternion(body.quaternion);
  let direction = sim.turn > 0 ? -1 : 1;
  if (sim.turn === 0) {
    const away = scratch.c.subVectors(point, cameraPosition).normalize();
    direction = scratch.b.subVectors(point, body.position).cross(away).dot(up) < 0 ? -1 : 1;
  }
  sim.turn = sim.turn === 0 ? Math.PI * direction : 0;
  body.angular.addScaledVector(up, FLIP_SPIN * direction);
  sim.calm = 0;
}

export function stepSimulation(sim, dt, physics, time) {
  const steps = Math.max(1, Math.ceil(dt / MAX_STEP - 1e-6));
  const h = dt / steps;
  const { nodes, previous, velocities, body } = sim;
  const S = sim.scale;
  const windX = physics.breeze * (Math.sin(time * 0.53) * 0.7 + Math.sin(time * 1.31 + 1.7) * 0.3) * 3 * S;
  const windZ = physics.breeze * Math.sin(time * 0.37 + 0.6) * 2 * S;
  const grab = sim.grab;
  const pin = scratch.pin;
  const nodeDrag = Math.exp(-physics.nodeDrag * h);
  const linearDrag = Math.exp(-physics.linearDrag * h);
  const angularDrag = Math.exp(-physics.angularDrag * h);
  const maxSq = physics.maxSpeed * physics.maxSpeed;

  for (let s = 0; s < steps; s++) {
    for (let i = 1; i < JOINTS; i++) {
      const v = velocities[i];
      v.y -= physics.gravity * h;
      v.x += windX * h;
      v.z += windZ * h;
      previous[i].copy(nodes[i]);
      nodes[i].addScaledVector(v, h);
    }

    body.previous.copy(body.position);
    body.previousQuaternion.copy(body.quaternion);
    const q = body.quaternion;
    if (grab) {
      const turn = scratch.q.copy(grab.rotation).multiply(scratch.r.copy(q).invert());
      if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
      const torque = scratch.a.set(turn.x, turn.y, turn.z).multiplyScalar(2 * physics.grip);
      torque.addScaledVector(body.angular, -physics.gripDamping);
      body.angular.addScaledVector(applyInverseInertia(body, torque, scratch.b), h);
    }
    // Track how far the card has turned on its hanging axis, unwrapped, so a flip winds the strap
    const up = scratch.a.set(0, 1, 0).applyQuaternion(q);
    const front = scratch.b.set(-up.x * up.z, -up.y * up.z, 1 - up.z * up.z);
    if (front.lengthSq() > 1e-3) {
      const facing = scratch.d.set(0, 0, 1).applyQuaternion(q);
      const raw = Math.atan2(scratch.e.crossVectors(front, facing).dot(up), front.dot(facing));
      let turned = raw - sim.twistRaw;
      if (turned > Math.PI) turned -= Math.PI * 2;
      else if (turned < -Math.PI) turned += Math.PI * 2;
      sim.twist += turned;
      sim.twistRaw = raw;
    }
    if (!grab) {
      const spin = body.angular.dot(up);
      const target = sim.turn + sim.restYaw;
      body.angular.addScaledVector(up, (physics.twist * (target - sim.twist) - physics.twistDamping * spin) * h);
    }
    body.velocity.y -= physics.gravity * h;
    body.velocity.x += windX * 0.35 * h;
    body.velocity.z += windZ * 0.35 * h;
    body.position.addScaledVector(body.velocity, h);
    rotateBody(body.quaternion, scratch.f.copy(body.angular).multiplyScalar(h));

    sim.impulses.fill(0);
    if (grab) pin.lerpVectors(grab.from, grab.target, (s + 1) / steps);
    for (let iteration = 0; iteration < ITERATIONS; iteration++) {
      for (let i = 0; i < JOINTS; i++) solveSegment(sim, i, h, physics);
      if (grab) solvePin(body, grab, pin);
    }

    for (let i = 1; i < JOINTS; i++) keepOffCard(sim, nodes[i]);

    for (let i = 1; i < JOINTS; i++) {
      const v = velocities[i].subVectors(nodes[i], previous[i]).divideScalar(h).multiplyScalar(nodeDrag);
      v.multiplyScalar(1 / (1 + physics.nodeAir * v.length() * h));
    }
    body.velocity.subVectors(body.position, body.previous).divideScalar(h);
    const dq = scratch.q.copy(body.previousQuaternion).invert().premultiply(body.quaternion);
    body.angular.set(dq.x, dq.y, dq.z).multiplyScalar((2 / h) * (dq.w < 0 ? -1 : 1));

    // Air: a flat card slides edge-on easily and resists moving broadside
    const normal = scratch.a.set(0, 0, 1).applyQuaternion(body.quaternion);
    const across = body.velocity.dot(normal);
    const along = scratch.b.copy(body.velocity).addScaledVector(normal, -across);
    along.multiplyScalar(1 / (1 + physics.air * along.length() * h));
    body.velocity
      .copy(along)
      .addScaledVector(normal, across / (1 + physics.broadside * Math.abs(across) * h))
      .multiplyScalar(linearDrag);
    body.angular.multiplyScalar(angularDrag / (1 + physics.spinAir * body.angular.length() * h));
    if (body.velocity.lengthSq() > maxSq) body.velocity.setLength(physics.maxSpeed);
    if (body.angular.lengthSq() > 1600) body.angular.setLength(40);

    nodes[JOINTS].copy(body.hang).applyQuaternion(body.quaternion).add(body.position);
    for (let i = 0; i < JOINTS; i++) sim.lengths[i] = nodes[i].distanceTo(nodes[i + 1]);
  }

  if (grab) grab.from.copy(grab.target);

  let energy = (body.velocity.lengthSq() + body.angular.lengthSq() * 0.3 * S * S) / (S * S);
  for (let i = 1; i < JOINTS; i++) energy += (velocities[i].lengthSq() * 0.05) / (S * S);
  sim.calm = energy < 2e-4 ? sim.calm + dt : 0;

  if (!Number.isFinite(body.position.x + body.position.y + body.position.z + body.quaternion.w)) placeHanging(sim);
}
