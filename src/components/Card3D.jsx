import React, { useRef, useEffect } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { Environment, Float, Preload, useTexture, RoundedBox, Text, PresentationControls } from '@react-three/drei';
import * as THREE from 'three';
import { useProfile } from '../hooks/useProfile';

// Moves the camera closer on small screens so the card fills the viewport properly
function ResponsiveCamera() {
  const { camera, size } = useThree();

  useEffect(() => {
    if (size.width < 480) {
      camera.position.z = 7.5;  // phone
    } else if (size.width < 768) {
      camera.position.z = 7.8;  // large phone
    } else if (size.width < 900) {
      camera.position.z = 8.0;  // stacked layout breakpoint
    } else {
      camera.position.z = 8;    // desktop default
    }
    camera.updateProjectionMatrix();
  }, [size.width, camera]);

  return null;
}

function Badge() {
  const badgeRef = useRef(null);
  const { data: profile } = useProfile();
  
  // import.meta.env.BASE_URL resolves to '/' with custom domain (set in vite.config.js)
  const [portrait, qrTexture] = useTexture([
    `${import.meta.env.BASE_URL}1.jpg`,
    `${import.meta.env.BASE_URL}contact_qr.png`,
  ]);
  portrait.colorSpace = THREE.SRGBColorSpace;
  qrTexture.colorSpace = THREE.SRGBColorSpace;

  return (
    <PresentationControls
      global={true}  // global=true captures touch anywhere on the canvas (essential for mobile)
      cursor={true}
      snap={false}
      speed={1.5}
      zoom={1.1}
    >
      <Float
        speed={2} 
        rotationIntensity={0.5} 
        floatIntensity={1.2} 
        floatingRange={[-0.1, 0.1]}
      >
        <group ref={badgeRef}>
          {/* Main Badge Case - Frosted Glass Effect */}
          <RoundedBox args={[2.8, 4.2, 0.2]} radius={0.15} smoothness={4}>
            <meshPhysicalMaterial 
              color="#ffffff" 
              transmission={0.9} 
              opacity={1} 
              transparent={true} 
              roughness={0.15} 
              ior={1.5} 
              thickness={0.5} 
              metalness={0.1}
            />
          </RoundedBox>

          {/* Top slot hole */}
          <RoundedBox args={[1, 0.15, 0.22]} position={[0, 1.8, 0]} radius={0.05} smoothness={2}>
            <meshStandardMaterial color="#050510" />
          </RoundedBox>

          {/* White inner frame for the photo (Shrunk & moved up) */}
          <RoundedBox args={[1.8, 1.8, 0.21]} position={[0, 0.7, 0]} radius={0.05} smoothness={4}>
            <meshStandardMaterial color="#e0e0e0" roughness={0.3} metalness={0.1} />
          </RoundedBox>

          {/* The Portrait Image */}
          <mesh position={[0, 0.7, 0.11]}>
            <planeGeometry args={[1.6, 1.6]} />
            <meshBasicMaterial map={portrait} />
          </mesh>

          {/* --- FRONT DETAILS SECTION --- */}
          
          {/* Name & Title */}
          <Text position={[0, -0.4, 0.11]} fontSize={0.17} color="#a0fff0" fontWeight={700} textAlign="center" anchorX="center" anchorY="middle" letterSpacing={0.02}>
            {profile?.name ?? 'Tharinda Wickramasinghe'}
          </Text>
          <Text position={[0, -0.65, 0.11]} fontSize={0.12} color="#a0fff0" anchorX="center" anchorY="middle" letterSpacing={0.05}>
            {profile?.title ?? 'Full Stack & Java Developer'}
          </Text>
          <Text position={[0, -0.85, 0.11]} fontSize={0.07} color="#cbd5e1" anchorX="center" anchorY="middle">
            {profile?.location ?? 'Ratnapura, Sri Lanka'}
          </Text>

          {/* Divider Line */}
          <mesh position={[0, -1.0, 0.11]}>
            <planeGeometry args={[2.4, 0.005]} />
            <meshBasicMaterial color="#ffffff" transparent opacity={0.2} />
          </mesh>

          {/* LEFT COLUMN */}
          <Text position={[-1.25, -1.25, 0.11]} fontSize={0.06} color="#94a3b8" anchorX="left" anchorY="middle" letterSpacing={0.05}>
            EMAIL
          </Text>
          <Text position={[-1.25, -1.4, 0.11]} fontSize={0.08} color="#ffffff" anchorX="left" anchorY="middle">
            {'tharindapamindu@gmail.com'}
          </Text>

          <Text position={[-1.25, -1.65, 0.11]} fontSize={0.06} color="#94a3b8" anchorX="left" anchorY="middle" letterSpacing={0.05}>
            VALID THRU
          </Text>
          <Text position={[-1.25, -1.8, 0.11]} fontSize={0.08} color="#ffffff" anchorX="left" anchorY="middle">
            {profile?.validThru ?? '15-10-2037'}
          </Text>

          {/* RIGHT COLUMN */}
          <Text position={[0.15, -1.25, 0.11]} fontSize={0.06} color="#94a3b8" anchorX="left" anchorY="middle" letterSpacing={0.05}>
            PHONE
          </Text>
          <Text position={[0.15, -1.4, 0.11]} fontSize={0.08} color="#ffffff" anchorX="left" anchorY="middle">
            {profile?.phone ?? '+94 70 116 9524'}
          </Text>

          <Text position={[0.15, -1.65, 0.11]} fontSize={0.06} color="#94a3b8" anchorX="left" anchorY="middle" letterSpacing={0.05}>
            STATUS
          </Text>
          <Text position={[0.15, -1.8, 0.11]} fontSize={0.08} color="#ffffff" anchorX="left" anchorY="middle">
            {profile?.status ?? 'ACTIVE'}
          </Text>

          {/* ===== BACK OF CARD ===== */}
          <group position={[0, 0, -0.11]} rotation={[0, Math.PI, 0]}>
            {/* "Scan to Connect" label */}
            {/* <Text
              position={[0, 1.6, 0]}
              fontSize={0.13}
              color="#94a3b8"
              letterSpacing={0.08}
              anchorX="center"
              anchorY="middle"
            >
              SCAN TO CONNECT
            </Text> */}

            {/* QR code image */}
            <mesh position={[0, 0.2, 0]}>
              <planeGeometry args={[2.2, 2.2]} />
              <meshBasicMaterial map={qrTexture} />
            </mesh>

            <Text
              position={[0, -1.3, 0]}
              fontSize={0.13}
              color="#94a3b8"
              letterSpacing={0.08}
              anchorX="center"
              anchorY="middle"
            >
              SCAN TO CONNECT
            </Text>
            
          </group>

          {/* The subtle glass layer was removed because the main case is now fully glass */}
        </group>
      </Float>
    </PresentationControls>
  );
}

export default function Card3D() {
  return (
    <Canvas
      camera={{ position: [0, 0, 8], fov: 40 }}
      style={{ touchAction: 'none' }}  /* Prevents browser from stealing touch events for scroll/zoom */
      onCreated={({ gl }) => {
        // Ensure the renderer's DOM element captures pointer events from touch
        gl.domElement.addEventListener('touchstart', e => e.preventDefault(), { passive: false })
      }}
    >
      <ResponsiveCamera />
      {/* Lighting to highlight the badge */}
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
