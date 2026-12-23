"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { AdditiveBlending, type Group } from "three";
import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import { ringPosition, type Finger } from "@/app/lib/fingers";
import { toScene } from "@/app/lib/coords";
import { type ConstructType, gestureToConstruct } from "@/app/lib/constructs";
import { Shield } from "./constructs/Shield";
import { Beam } from "./constructs/Beam";
import { PowerOrb } from "./constructs/PowerOrb";
import { RingFlash } from "./constructs/RingFlash";
import { SandTornado } from "./constructs/SandTornado";
import { SparkleBurst } from "./constructs/SparkleBurst";
import { Hammer } from "./constructs/Hammer";
import { Wall } from "./constructs/Wall";
import { Chain } from "./constructs/Chain";
import { getGlowTexture } from "../lib/glow";
import { handScale } from "../lib/scale";
import { setConstructSound, flashSound } from "../lib/sound";

const EXIT_MS = 200;

type Props = {
  handRef: RefObject<NormalizedLandmark[] | null>;
};
type MarkerProps = Props & { finger: Finger }; 



function RingMarker({ handRef, finger }: MarkerProps) {
  const groupRef = useRef<Group>(null);
  const glow = useMemo(() => getGlowTexture(), []);

  useFrame((state) => {
    const group = groupRef.current;
    const t = state.clock.getElapsedTime();
    if (!group) return;

    const landmarks = handRef.current;
    
    if (!landmarks) {
        group.visible = false;
        return;
        }
        group.visible = true;

        const pos = ringPosition(landmarks, finger);
        const scenePos = toScene(pos, state.size);   // ← ใช้ state.size ได้เลย
        group.position.set(scenePos.x, scenePos.y, 0);
        group.scale.setScalar((1 + Math.sin(t * 2) * 0.08)*handScale(landmarks, state.size)); 

  });


   return (
    <group ref={groupRef}>
  {/* glow ด้านหลังแหวน */}
      <sprite scale={[60, 60, 1]}>
        <spriteMaterial map={glow} transparent opacity={0.6}
          blending={AdditiveBlending} depthWrite={false} />
      </sprite>
  {/* ตัวแหวน: ห่วงทึบ บาง สีสว่าง */}
      <mesh position={[0, 0, 1]}>
        <torusGeometry args={[12, 2, 12, 48]} />
        <meshBasicMaterial color="#b6ff9e" blending={AdditiveBlending} />
      </mesh>
    </group>

  );
}

type SceneProps = Props & {
  gesture: string | null;
  ringFinger: Finger | null;
};

export function RingScene({ handRef, gesture, ringFinger }: SceneProps) {
    const target = gestureToConstruct(gesture);
    const [shown, setShown] = useState<ConstructType>("none");
    const display = shown === "none" ? target : shown;
    const leaving = display !== target;

      useEffect(() => {
        if (shown === target) return;
          const id = setTimeout(() => setShown(target), leaving ? EXIT_MS : 0);
        return () => clearTimeout(id);
      }, [shown, target, leaving]);

      // The hum follows the INTENDED construct (target), so it starts fading the
      // moment you switch gestures — in step with the construct shrinking back.
      useEffect(() => {
        setConstructSound(ringFinger ? target : "none");
      }, [target, ringFinger]);
      // The whoosh plays when a construct actually appears (display flips),
      // the same moment RingFlash mounts.
      useEffect(() => {
        if (ringFinger && display !== "none") flashSound();
      }, [display, ringFinger]);
      useEffect(() => () => setConstructSound("none"), []);

  return (
    <div className="pointer-events-none absolute inset-0">
      {/* Soft additive glows don't need retina resolution or MSAA — the scene is
          fill-rate bound, so capping DPR at 1.5 roughly halves the pixels shaded
          on a 2x display with no visible difference on blurred sprites. */}
      <Canvas
        orthographic
        camera={{ position: [0, 0, 100], zoom: 1 }}
        dpr={[1, 1.5]}
        gl={{
          antialias: false,
          stencil: false,
          powerPreference: "high-performance",
          // snapshots read the construct layer back after render
          preserveDrawingBuffer: true,
        }}
      >
        
        {ringFinger && (
          <>
            <RingMarker handRef={handRef} finger={ringFinger} />
            {display === "shield" && <Shield handRef={handRef} finger={ringFinger} leaving={leaving} />}
            {display === "beam" && <Beam handRef={handRef} finger={ringFinger} leaving={leaving} />}
            {display === "orb" && <PowerOrb handRef={handRef} finger={ringFinger} leaving={leaving} />}
            {display === "sand" && <SandTornado handRef={handRef} leaving={leaving} />}
            {display === "hammer" && <Hammer handRef={handRef} finger={ringFinger} leaving={leaving} />}
            {display === "wall" && <Wall handRef={handRef} finger={ringFinger} leaving={leaving} />}
            {display === "chain" && <Chain handRef={handRef} finger={ringFinger} leaving={leaving} />}
            {display !== "none" && <RingFlash key={display} handRef={handRef} finger={ringFinger} />}
            <SparkleBurst key={`burst-${target}`} handRef={handRef} finger={ringFinger} />

          </>
        )}
      </Canvas>
      
    </div>
  );
}