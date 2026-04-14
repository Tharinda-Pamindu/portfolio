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
const ANCHOR_Y  =  3.6;
const SEG_COUNT =  8;      // further reduced segment count
const SEG_LEN   =  0.15;   // total strap ≈ 2.10
const CARD_H    =  4.2;
const GRAVITY   = -30;
const DAMPING   =  0.987;
const ITERS     =  12;     // higher = stiffer rope

function initNodes() {
  return Array.from({ length: SEG_COUNT + 1 }, (_, i) => ({
    x: 0, y: ANCHOR_Y - i * SEG_LEN, z: 0,
  }));
}

// ─── Flat Ribbon Geometry (matches real lanyard strap shape) ─────────────────
const RIBBON_W   = 0.35;   // narrower ribbon to fit the D-ring clip width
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
    const g = ctx.createLinearGradient(0, 1024, 0, 400);
    g.addColorStop(0, '#e80b7e');
    g.addColorStop(0.5, '#ab2b14');
    g.addColorStop(1, '#050510');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 1024);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);
}

function useFabricTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const ctx = c.getContext('2d');
    
    // Fill background
    ctx.fillStyle = '#333';
    ctx.fillRect(0, 0, 64, 64);
    
    // Create a woven bump pattern
    ctx.fillStyle = '#111';
    for(let y=0; y<64; y+=4) {
      for(let x=0; x<64; x+=4) {
        if((x/4 + y/4) % 2 === 0) {
          ctx.fillRect(x, y, 4, 3);
        } else {
          ctx.fillRect(x, y, 3, 4);
        }
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 30); // scale the repeating texture along the strap
    tex.colorSpace = THREE.SRGBColorSpace;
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
    
    // Base color of the strap
    ctx.fillStyle = '#161616';
    ctx.fillRect(0, 0, 512, 2048);
    
    // Draw text
    ctx.fillStyle = '#ffffff'; // White text
    ctx.font = 'bold 180px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    
    ctx.translate(256, 1024);
    ctx.rotate(Math.PI / 2); // Rotate text to run along the length of the string
    
    const name = 'Tharinda';
    ctx.fillText(`${name}    •    ${name}    •    ${name}`, 0, 0);
    
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 3); // Repeat the text pattern multiple times down the string
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [profile]);
}

// ─── Badge ────────────────────────────────────────────────────────────────────
function Badge() {
  const { data: profile } = useProfile();
  const gradient = useGradientTexture();
  const fabricTex = useFabricTexture();
  const lanyardTex = useLanyardTexture(profile);
  const [qrTexture] = useTexture([`${import.meta.env.BASE_URL}contact_qr.png`]);
  qrTexture.colorSpace = THREE.SRGBColorSpace;

  // Physics nodes
  const pos     = useRef(initNodes());
  const prevPos = useRef(initNodes());
  const dragging  = useRef(false);
  const lastPt    = useRef({ x: 0, y: 0 });

  // Refs for 3D objects
  const strapMeshRef = useRef();
  const cardRef      = useRef();

  // Flat ribbon geometry — mutated each frame (never recreated)
  const strapGeo = useRef(buildRibbonGeo());
  const curve    = useRef(new THREE.CatmullRomCurve3(initNodes().map(n => new THREE.Vector3(n.x, n.y, n.z))));
  const curvePts = useRef(initNodes().map(n => new THREE.Vector3(n.x, n.y, n.z)));
  const _dir     = useRef(new THREE.Vector3());

  // ── Global drag listeners ────────────────────────────────────────────────
  useEffect(() => {
    const move = (cx, cy) => {
      if (!dragging.current) return;
      lastPt.current = { x: cx, y: cy };
    };
    const up = () => { dragging.current = false; document.body.style.cursor = 'auto'; };
    const mm = (e) => move(e.clientX, e.clientY);
    const tm = (e) => { e.preventDefault(); move(e.touches[0].clientX, e.touches[0].clientY); };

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
  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const nodes = pos.current;
    const prev  = prevPos.current;

    // 1. Verlet integrate gravity + inertia (skip fixed anchor node 0)
    for (let i = 1; i < nodes.length; i++) {
      const n = nodes[i], p = prev[i];
      let vx = (n.x - p.x) * DAMPING;
      let vy = (n.y - p.y) * DAMPING;
      let vz = (n.z - p.z) * DAMPING;
      
      // Sleep threshold to completely kill micro-jitter when idle
      if (!dragging.current && Math.abs(vx) < 0.0001) vx = 0;
      if (!dragging.current && Math.abs(vy) < 0.0001) vy = 0;
      if (!dragging.current && Math.abs(vz) < 0.0001) vz = 0;

      p.x = n.x; p.y = n.y; p.z = n.z;
      n.x += vx;
      n.y += vy + GRAVITY * delta * delta;
      n.z += vz;
    }

    // 2. Apply drag force to last node (card hinge)
    if (dragging.current) {
      const canvas = state.gl.domElement;
      const rect   = canvas.getBoundingClientRect();
      const ndcX   =  ((lastPt.current.x - rect.left) / rect.width)  * 2 - 1;
      const ndcY   = -((lastPt.current.y - rect.top)  / rect.height) * 2 + 1;
      const wx = ndcX * (state.viewport.width  / 2);
      const wy = ndcY * (state.viewport.height / 2);
      
      const tip = nodes[nodes.length - 1];
      tip.x += (wx - tip.x) * 0.4;
      tip.y += (wy - tip.y) * 0.4;
    }

    // 3. Constraint solver — enforce segment lengths, re-pin anchor each iter
    for (let iter = 0; iter < ITERS; iter++) {
      nodes[0].x = 0; nodes[0].y = ANCHOR_Y; nodes[0].z = 0; // fix anchor

      for (let i = 1; i < nodes.length; i++) {
        const a = nodes[i - 1], b = nodes[i];
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        const dist = Math.sqrt(dx*dx + dy*dy + dz*dz) || 0.0001;
        const diff = (dist - SEG_LEN) / dist;

        if (i === 1) {                     // anchor end: move only b
          b.x -= dx * diff;
          b.y -= dy * diff;
          b.z -= dz * diff;
        } else {                           // free joint: share correction
          const h = diff * 0.5;
          a.x += dx * h; a.y += dy * h; a.z += dz * h;
          b.x -= dx * h; b.y -= dy * h; b.z -= dz * h;
        }
      }
    }

    // Crucial: after constraints resolve, if dragging, sync ALL previous positions
    // This prevents the middle of the string from building up explosive artificial velocity
    if (dragging.current) {
      for (let i = 1; i < nodes.length; i++) {
        prev[i].x = nodes[i].x;
        prev[i].y = nodes[i].y;
        prev[i].z = nodes[i].z;
      }
    }

    // 4. Update flat ribbon geometry in-place — just attribute needsUpdate, no dispose
    if (strapMeshRef.current) {
      for (let i = 0; i < nodes.length; i++) {
        curvePts.current[i].set(nodes[i].x, nodes[i].y, nodes[i].z);
      }
      curve.current.points = curvePts.current;
      updateRibbonGeo(strapGeo.current, curve.current);
    }

    // 5. Rotate + position card using atan2 (safe — no setFromUnitVectors zero-vector risk)
    if (cardRef.current) {
      const tip   = nodes[nodes.length - 1];
      const above = nodes[nodes.length - 2];

      _dir.current.set(tip.x - above.x, tip.y - above.y, tip.z - above.z);
      const len = _dir.current.length();
      if (len > 0.001) {
        _dir.current.divideScalar(len);

        // Distance from tip to card center (creates space for the clip assembly)
        const offset = 2.70; 

        cardRef.current.position.set(
          tip.x + _dir.current.x * offset,
          tip.y + _dir.current.y * offset,
          0,
        );

        // atan2 gives the pendulum angle — completely safe for any direction
        cardRef.current.rotation.z = Math.atan2(_dir.current.x, -_dir.current.y);
        cardRef.current.rotation.x = _dir.current.z * 0.4; // depth tilt
      }
    }

    // 6. Ambient sway when idle (disabled by user request)
    // if (!dragging.current) {
    //   const t = state.clock.getElapsedTime();
    //   nodes[nodes.length - 1].x += Math.sin(t * 1.1) * 0.0008;
    // }
  });

  const onPointerDown = (e) => {
    e.stopPropagation();
    dragging.current = true;
    lastPt.current = { x: e.clientX, y: e.clientY };
    document.body.style.cursor = 'grabbing';
  };

  return (
    <group scale={0.82}>
      {/* Fixed anchor eyelet at ceiling */}
      <mesh position={[0, ANCHOR_Y, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.13, 0.038, 16, 32]} />
        <meshStandardMaterial color="#777" metalness={0.95} roughness={0.15} />
      </mesh>

      {/* Flat fabric lanyard ribbon — geometry mutated each frame to bend */}
      <mesh ref={strapMeshRef}>
        <primitive object={strapGeo.current} attach="geometry" />
        <meshPhysicalMaterial 
          map={lanyardTex}
          roughness={0.9} 
          bumpMap={fabricTex}
          bumpScale={0.03}
          sheen={1}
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
          {/* Metal clamp holding the ribbon end */}
          <mesh position={[0, 0.20, 0.01]}>
            <boxGeometry args={[0.36, 0.08, 0.06]} />
            <meshStandardMaterial color="#444" metalness={0.9} roughness={0.2} />
          </mesh>
          {/* Oval D-ring facing camera */}
          <mesh scale={[0.75, 1.0, 0.35]} position={[0, 0, 0]}>
            <torusGeometry args={[0.18, 0.045, 12, 32]} />
            <meshStandardMaterial color="#3a3a3a" metalness={0.92} roughness={0.18} />
          </mesh>
          {/* Frosted Plastic Loop (replaces Leather Tab) */}
          <RoundedBox args={[0.30, 0.28, 0.07]} radius={0.05} smoothness={4} position={[0, -0.355, 0]}>
            <meshPhysicalMaterial 
               color="#ffffff" 
               roughness={0.25} 
               metalness={0.1}
               transmission={0.8} // Translucent plastic look
               thickness={0.05}
               opacity={0.85}
               transparent={true}
               clearcoat={1.0}
               clearcoatRoughness={0.1}
            />
          </RoundedBox>
          {/* Metal Snap Button Rivet */}
          <group position={[0, -0.355, 0.04]} rotation={[Math.PI / 2, 0, 0]}>
            <mesh position={[0, 0, 0]}>
              <cylinderGeometry args={[0.04, 0.04, 0.01, 32]} />
              <meshStandardMaterial color="#e5e7eb" metalness={0.9} roughness={0.1} />
            </mesh>
            <mesh position={[0, -0.006, 0]}> {/* Inner indent for standard snap button */}
              <cylinderGeometry args={[0.025, 0.025, 0.01, 32]} />
              <meshStandardMaterial color="#9ca3af" metalness={0.9} roughness={0.3} />
            </mesh>
          </group>
        </group>

        {/* FRONT */}
        
        {/* Profile Photo - PNG with transparent background */}
        <Image 
          url={`${import.meta.env.BASE_URL}2.png`} 
          position={[0, 0.65, 0.06]} 
          scale={[1.7, 1.7]} 
          transparent={true}
          radius={0.05} // slight rounded corners if supported
        />

        {/* Centered User Info */}
        <Text position={[0, -0.45, 0.06]} fontSize={0.15} color="#fff" fontWeight={700} anchorX="center" anchorY="middle" letterSpacing={0.01}>
          {profile?.name ?? 'Tharinda Wickramasinghe'}
        </Text>
        <Text position={[0, -0.70, 0.06]} fontSize={0.1} color="#e2e8f0" anchorX="center" anchorY="middle" letterSpacing={0.02}>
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

        {/* BACK */}
        <group position={[0, 0, -0.11]} rotation={[0, Math.PI, 0]}>
          <mesh position={[0, 0.1, 0.06]}>
            <planeGeometry args={[2.2, 2.2]} />
            <meshBasicMaterial map={qrTexture} />
          </mesh>
          <Text position={[0, -1.5, 0.06]} fontSize={0.13} color="#94a3b8" letterSpacing={0.08} anchorX="center" anchorY="middle">
            SCAN TO CONNECT
          </Text>
        </group>
      </group>
    </group>
  );
}

// ─── Canvas ───────────────────────────────────────────────────────────────────
export default function Card3D() {
  return (
    <Canvas
      camera={{ position: [0, 0, 8], fov: 40 }}
      style={{ touchAction: 'none' }}
      onCreated={({ gl }) => {
        gl.domElement.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
      }}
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
