import React, { useRef } from 'react';
import { Canvas } from '@react-three/fiber';
import { Environment, Float, Preload, useTexture, RoundedBox, Text, PresentationControls } from '@react-three/drei';
import * as THREE from 'three';

function Badge() {
  const badgeRef = useRef(null);
  
  // Load the portrait texture
  // useTexture misses the Vite base URL when using an absolute path on GitHub Pages
  const portrait = useTexture(`${import.meta.env.BASE_URL}1.jpg`);
  portrait.colorSpace = THREE.SRGBColorSpace;

  return (
    <PresentationControls
      global={false} 
      cursor={true}
      snap={true}
      speed={1.5}
      zoom={1.1}
      polar={[-Math.PI / 4, Math.PI / 4]}
      azimuth={[-Math.PI / 4, Math.PI / 4]}
    >
      <Float
        speed={2} 
        rotationIntensity={0.5} 
        floatIntensity={1.2} 
        floatingRange={[-0.1, 0.1]}
      >
        <group ref={badgeRef}>
          {/* Main Badge Case */}
          <RoundedBox args={[2.8, 4.2, 0.2]} radius={0.15} smoothness={4}>
            <meshStandardMaterial color="#1a1a1a" roughness={0.7} metalness={0.2} />
          </RoundedBox>

          {/* Top slot hole */}
          <RoundedBox args={[1, 0.15, 0.22]} position={[0, 1.8, 0]} radius={0.05} smoothness={2}>
            <meshStandardMaterial color="#050510" />
          </RoundedBox>

          {/* White inner frame for the photo */}
          <RoundedBox args={[2.2, 2.2, 0.21]} position={[0, 0.3, 0]} radius={0.05} smoothness={4}>
            <meshStandardMaterial color="#e0e0e0" roughness={0.3} metalness={0.1} />
          </RoundedBox>

          {/* The Portrait Image */}
          <mesh position={[0, 0.3, 0.11]}>
            <planeGeometry args={[2, 2]} />
            <meshBasicMaterial map={portrait} />
          </mesh>

          {/* The Name / Logo section */}
          <Text
            position={[0, -1.2, 0.11]}
            fontSize={0.25}
            color="#00ff41"
            anchorX="center"
            anchorY="middle"
          >
            Tharinda
          </Text>
          <Text
            position={[0, -1.5, 0.11]}
            fontSize={0.25}
            color="#00ff41"
            anchorX="center"
            anchorY="middle"
          >
            Pamindu
          </Text>

          {/* Subtle glass layer over everything */}
          <RoundedBox args={[2.8, 4.2, 0.22]} radius={0.15} smoothness={4}>
            <meshPhysicalMaterial 
              transparent={true} 
              opacity={0.1} 
              roughness={0} 
              transmission={0.5} 
              thickness={0.5} 
            />
          </RoundedBox>
        </group>
      </Float>
    </PresentationControls>
  );
}

export default function Card3D() {
  return (
    <Canvas camera={{ position: [0, 0, 8], fov: 40 }}>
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
