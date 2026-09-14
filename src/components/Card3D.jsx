import React, { useRef, useEffect, useMemo } from 'react';
import { Canvas, useThree, useFrame } from '@react-three/fiber';
import { Environment, Preload, useTexture, RoundedBox, Text, Image } from '@react-three/drei';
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
const RIBBON_W   = 0.55;   // wider ribbon for better visibility
const RIBBON_SEGS = SEG_COUNT * 4;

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
    const y = ANCHOR_Y - t * (SEG_COUNT * SEG_LEN);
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

function useGradientTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 1024;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#050510';
    ctx.fillRect(0, 0, 512, 1024);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }, []);
}

function useFabricTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const ctx = c.getContext('2d');
    
    // Baseline mid-grey
    ctx.fillStyle = '#888';
    ctx.fillRect(0, 0, 128, 128);
    
    // Create strong horizontal woven ribs (typical lanyard strap style)
    for(let y = 0; y < 128; y += 4) {
      // Highlight edge of the weave
      ctx.fillStyle = `rgba(255,255,255, ${0.1 + Math.random()*0.1})`; 
      ctx.fillRect(0, y, 128, 2);
      // Shadow valley of the weave
      ctx.fillStyle = `rgba(0,0,0, ${0.3 + Math.random()*0.2})`; 
      ctx.fillRect(0, y+2, 128, 2);
    }

    // Add subtle vertical binding threads
    for(let x = 0; x < 128; x += 8) {
       ctx.fillStyle = `rgba(0,0,0, 0.15)`;
       ctx.fillRect(x, 0, 2, 128);
    }
    
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 25); // Scale repetition tightly along the strap
    tex.needsUpdate = true;
    return tex;
  }, []);
}

function useLanyardTexture(profile) {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512; 
    c.height = 2048; // long strip for repeating along strap
    const ctx = c.getContext('2d');
    
    // Base color of the strap (Deep thematic navy/blue)
    ctx.fillStyle = '#0b1a2e';
    ctx.fillRect(0, 0, 512, 2048);
    
    // Draw text
    ctx.fillStyle = '#ffffff'; // White text
    ctx.font = 'bold 130px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    
    ctx.translate(256, 1024);
    ctx.rotate(Math.PI / 2); // Rotate text to run vertically
    
    const name = 'Tharinda';
    // String length covers the entire 2048px span safely
    ctx.fillText(`${name}   •   ${name}   •   ${name}   •   ${name}`, 0, 0);
    
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 4); // Repeat vertically 4 times down the strap
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true; // CRITICAL: Forces ThreeJS to upload the text to the GPU!
    return tex;
  }, [profile]);
}

// ─── Badge ────────────────────────────────────────────────────────────────────
function Badge() {
  const { data: profile } = useProfile();
  const gradient = useGradientTexture();
  const fabricTex = useFabricTexture();
  const lanyardTex = useLanyardTexture(profile);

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

      {/* Flat fabric lanyard ribbon — geometry mutated each frame to bend */}
      <mesh ref={strapMeshRef}>
        <primitive object={strapGeo} attach="geometry" />
        <meshPhysicalMaterial 
          map={lanyardTex}
          roughness={0.8}        // Reduced roughness slightly to let text pop
          bumpMap={fabricTex}
          bumpScale={0.01}       // Normalized bump map to prevent shadows destroying the text
          sheen={0.4}
          sheenColor="#ffffff"
          sheenRoughness={0.8}
          side={THREE.DoubleSide} 
        />
      </mesh>


      {/* ID Card — positioned + rotated from physics each frame */}
      <group
        ref={cardRef}
        onPointerDown={onPointerDown}
        onPointerEnter={() => { document.body.style.cursor = 'grab'; }}
        onPointerLeave={() => { if (!dragging.current) document.body.style.cursor = 'auto'; }}
      >
        <RoundedBox args={[2.8, CARD_H, 0.1]} radius={0.15} smoothness={4}>
          <meshStandardMaterial map={gradient} roughness={0.4} metalness={0.2} />
        </RoundedBox>

        {/* ── D-ring clip — moves with the card (child of cardRef) ── */}
        <group position={[0, 2.50, 0]}>
          {/* Metal clamp securely holding the ribbon end looped through the D-ring */}
          <mesh position={[0, 0.24, 0.01]}>
            <boxGeometry args={[0.58, 0.14, 0.08]} />
            <meshStandardMaterial color="#444" metalness={0.9} roughness={0.2} />
          </mesh>
          {/* Oval D-ring facing camera */}
          <mesh scale={[0.75, 1.0, 0.35]} position={[0, 0, 0]}>
            <torusGeometry args={[0.18, 0.045, 12, 32]} />
            <meshStandardMaterial color="#3a3a3a" metalness={0.92} roughness={0.18} />
          </mesh>
          {/* Vinyl / Leather Tab Loop securely overlapping D-ring */}
          <RoundedBox args={[0.34, 0.3, 0.04]} radius={0.02} smoothness={4} position={[0, -0.25, 0]}>
            <meshStandardMaterial 
               color="#1a1a1a"    // Dark charcoal vinyl/leather look
               roughness={0.85} 
               metalness={0.1}
            />
          </RoundedBox>
          {/* Metal Snap Button Rivet */}
          <group position={[0, -0.25, 0.02]} rotation={[Math.PI / 2, 0, 0]}>
            <mesh position={[0, 0, 0]}>
              <cylinderGeometry args={[0.055, 0.055, 0.015, 32]} />
              <meshStandardMaterial color="#d1d5db" metalness={0.95} roughness={0.15} />
            </mesh>
            <mesh position={[0, -0.005, 0]}> /* Inner indent for standard snap button */
              <cylinderGeometry args={[0.035, 0.035, 0.015, 32]} />
              <meshStandardMaterial color="#9ca3af" metalness={0.95} roughness={0.3} />
            </mesh>
          </group>
        </group>

        {/* FRONT */}
        
        {/* Top Left Logo (tw image) */}
        <Image 
          url={`${import.meta.env.BASE_URL}tw.png`} 
          position={[-1, 1.75, 0.06]} 
          scale={[0.3, 0.2]} 
          transparent={true}
        />

        {/* Profile Photo - PNG with transparent background */}
        <Image 
          url={`${import.meta.env.BASE_URL}2.png`} 
          position={[0, 0.65, 0.06]} 
          scale={[2, 2]} 
          transparent={true}
          radius={0.05} // slight rounded corners if supported
        />

        {/* Centered User Info */}
        <Text position={[0, -0.55, 0.06]} fontSize={0.15} color="#fff" fontWeight={700} anchorX="center" anchorY="middle" letterSpacing={0.01}>
          {profile?.name ?? 'Tharinda Wickramasinghe'}
        </Text>
        <Text position={[0, -0.75, 0.06]} fontSize={0.1} color="#e2e8f0" anchorX="center" anchorY="middle" letterSpacing={0.02}>
          {profile?.title ?? 'Full Stack & Java Developer'}
        </Text>
        <Text position={[0, -0.90, 0.06]} fontSize={0.08} color="#94a3b8" anchorX="center" anchorY="middle" letterSpacing={0.01}>
          Ratnapura, Sri Lanka
        </Text>

        {/* Divider Line */}
        <mesh position={[0, -1.10, 0.06]}>
          <planeGeometry args={[2.5, 0.004]} />
          <meshBasicMaterial color="#fff" transparent opacity={0.15} />
        </mesh>

        {/* 2-Column Details Grid */}
        {/* ROW 1 Labels */}
        <Text position={[-1.25, -1.25, 0.06]} fontSize={0.1} color="#94a3b8" anchorX="left" anchorY="middle" letterSpacing={0.05} fontWeight={600}>
          EMAIL
        </Text>

        {/* ROW 1 Values */}
        <Text position={[-1.25, -1.40, 0.06]} fontSize={0.12} color="#e2e8f0" anchorX="left" anchorY="middle">
          {profile?.email ?? 'tharindapamindu@gmail.com'}
        </Text>

        {/* ROW 2 Labels */}
        <Text position={[-1.25, -1.65, 0.06]} fontSize={0.08} color="#94a3b8" anchorX="left" anchorY="middle" letterSpacing={0.05} fontWeight={600}>
          PHONE
        </Text>
        <Text position={[0.2, -1.65, 0.06]} fontSize={0.08} color="#94a3b8" anchorX="left" anchorY="middle" letterSpacing={0.05} fontWeight={600}>
          STATUS
        </Text>

        {/* ROW 2 Values */}
        <Text position={[-1.25, -1.80, 0.06]} fontSize={0.1} color="#e2e8f0" anchorX="left" anchorY="middle">
          {profile?.phone ?? '+94 70 116 9524'}
        </Text>
        <Text position={[0.2, -1.80, 0.06]} fontSize={0.1} color="#10b981" anchorX="left" anchorY="middle" fontWeight={700}>
          ACTIVE
        </Text>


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
