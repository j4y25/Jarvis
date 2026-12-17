"use client";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

export type CoreState = "standby" | "wake" | "listening" | "thinking" | "speaking";

type JarvisCore3DProps = {
  state?: CoreState;
  audioLevel?: number;
  size?: "sm" | "md" | "lg";
  interactive?: boolean;
  onPulseClick?: () => void;
  className?: string;
};

const STATE_MOOD: Record<
  CoreState,
  { emissive: number; ring: number; accentA: number; accentB: number; speed: number }
> = {
  standby: {
    emissive: 0x1b0d3a,
    ring: 0xa78bfa,
    accentA: 0x9333ea,
    accentB: 0xec4899,
    speed: 0.75,
  },
  wake: {
    emissive: 0x24124d,
    ring: 0x38bdf8,
    accentA: 0x8b5cf6,
    accentB: 0x22d3ee,
    speed: 1.15,
  },
  listening: {
    emissive: 0x2e1065,
    ring: 0x67e8f9,
    accentA: 0xec4899,
    accentB: 0x22d3ee,
    speed: 1.55,
  },
  thinking: {
    emissive: 0x3b0764,
    ring: 0xf472b6,
    accentA: 0xc084fc,
    accentB: 0xf43f5e,
    speed: 2.1,
  },
  speaking: {
    emissive: 0x1e1b4b,
    ring: 0x7dd3fc,
    accentA: 0x38bdf8,
    accentB: 0xc084fc,
    speed: 1.35,
  },
};

function createSoftStarTexture(): THREE.CanvasTexture | null {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.35, "rgba(216,180,254,0.7)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function JarvisCore3D({
  state = "standby",
  audioLevel = 0,
  size = "md",
  interactive = true,
  onPulseClick,
  className = "",
}: JarvisCore3DProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<CoreState>(state);
  const audioRef = useRef<number>(audioLevel);
  const shockRef = useRef<number>(0);
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    audioRef.current = audioLevel;
  }, [audioLevel]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = Math.max(container.clientWidth, 40);
    const height = Math.max(container.clientHeight, 40);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
    camera.position.z = size === "sm" ? 4.3 : 4.65;

    // Dramatic Violet / Magenta / Ice-Cyan Studio Rim Lighting
    const ambient = new THREE.AmbientLight(0x2e1065, 1.4);
    scene.add(ambient);

    const keyViolet = new THREE.DirectionalLight(0xa855f7, 4.2);
    keyViolet.position.set(3.5, 3.2, 3.5);
    scene.add(keyViolet);

    const rimMagenta = new THREE.PointLight(0xec4899, 14, 14);
    rimMagenta.position.set(-3.2, -2.0, 2.2);
    scene.add(rimMagenta);

    const rimCyan = new THREE.PointLight(0x38bdf8, 12, 14);
    rimCyan.position.set(2.8, -2.4, -1.8);
    scene.add(rimCyan);

    const topHighlight = new THREE.PointLight(0xf5d0fe, 8, 12);
    topHighlight.position.set(0, 3.6, 2.4);
    scene.add(topHighlight);

    const root = new THREE.Group();
    scene.add(root);

    // 1. Sculpted Iridescent Liquid Chrome Core
    const detail = size === "sm" ? 3 : 4;
    const fluidGeo = new THREE.IcosahedronGeometry(0.92, detail);
    const baseAttr = fluidGeo.getAttribute("position") as THREE.BufferAttribute;
    const basePos = new Float32Array(baseAttr.array);

    const fluidMat = new THREE.MeshPhysicalMaterial({
      color: 0x150b2e,
      emissive: STATE_MOOD[stateRef.current].emissive,
      emissiveIntensity: 0.6,
      metalness: 0.88,
      roughness: 0.13,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      iridescence: 1.0,
      iridescenceIOR: 1.55,
      iridescenceThicknessRange: [180, 720],
    });
    const fluidMesh = new THREE.Mesh(fluidGeo, fluidMat);
    root.add(fluidMesh);

    // 2. Razor-Sharp Tilted Saturn Halo Ring (inspired by AI Robot Universe)
    const haloGeo = new THREE.TorusGeometry(1.44, 0.013, 18, 140);
    const haloMat = new THREE.MeshBasicMaterial({
      color: STATE_MOOD[stateRef.current].ring,
      transparent: true,
      opacity: 0.78,
    });
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    haloMesh.rotation.set(Math.PI / 2.65, -0.34, 0.25);
    root.add(haloMesh);

    const outerHaloGeo = new THREE.TorusGeometry(1.62, 0.005, 12, 140);
    const outerHaloMat = new THREE.MeshBasicMaterial({
      color: 0xec4899,
      transparent: true,
      opacity: 0.35,
    });
    const outerHaloMesh = new THREE.Mesh(outerHaloGeo, outerHaloMat);
    outerHaloMesh.rotation.set(Math.PI / 2.65, -0.34, 0.25);
    root.add(outerHaloMesh);

    // 3. Subtle Cosmic Dust Motes
    const dustCount = size === "sm" ? 45 : 140;
    const dustPositions = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const r = 1.45 + Math.random() * 0.9;
      dustPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      dustPositions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      dustPositions[i * 3 + 2] = r * Math.cos(phi);
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
    const starTex = createSoftStarTexture();
    const dustMat = new THREE.PointsMaterial({
      color: 0xe9d5ff,
      size: size === "sm" ? 0.09 : 0.048,
      map: starTex ?? undefined,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const dust = new THREE.Points(dustGeo, dustMat);
    root.add(dust);

    // Interactive Pointer Drag
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let velX = 0;
    let velY = 0;
    let dragX = 0;
    let dragY = 0;

    const onDown = (e: PointerEvent) => {
      if (!interactive) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging || !interactive) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      velY = dx * 0.011;
      velX = dy * 0.011;
      dragY += velY;
      dragX += velX;
    };
    const onUp = () => {
      dragging = false;
    };

    const dom = renderer.domElement;
    dom.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);

    const observer = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(container.clientWidth, 40);
      const h = Math.max(container.clientHeight, 40);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    observer.observe(container);

    const targetEmissive = new THREE.Color();
    const targetRing = new THREE.Color();
    const targetA = new THREE.Color();
    const targetB = new THREE.Color();

    let rafId = 0;
    let prev = performance.now();
    let elapsed = 0;
    let smoothAudio = 0;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      const curState = stateRef.current;
      const mood = STATE_MOOD[curState];

      elapsed += dt * mood.speed;
      shockRef.current *= 0.91;

      const rawAudio = Math.max(0, Math.min(1, audioRef.current));
      smoothAudio += (rawAudio - smoothAudio) * 0.2;

      targetEmissive.setHex(mood.emissive);
      targetRing.setHex(mood.ring);
      targetA.setHex(mood.accentA);
      targetB.setHex(mood.accentB);

      fluidMat.emissive.lerp(targetEmissive, 0.08);
      haloMat.color.lerp(targetRing, 0.08);
      rimMagenta.color.lerp(targetA, 0.08);
      rimCyan.color.lerp(targetB, 0.08);

      // Liquid organic vertex folds (molten chrome flow)
      const posAttr = fluidGeo.getAttribute("position") as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const amp =
        (curState === "listening" || curState === "speaking"
          ? 0.14 + smoothAudio * 0.24
          : curState === "thinking"
          ? 0.17
          : 0.105) +
        shockRef.current * 0.16;

      for (let i = 0; i < arr.length; i += 3) {
        const bx = basePos[i];
        const by = basePos[i + 1];
        const bz = basePos[i + 2];
        const f1 = Math.sin(bx * 2.4 + elapsed * 1.35) * Math.cos(by * 2.1 - elapsed * 1.05);
        const f2 = Math.sin(bz * 2.7 + elapsed * 0.95) * Math.cos(bx * 1.9 + by * 2.2);
        const disp = 1 + (f1 * 0.65 + f2 * 0.35) * amp + smoothAudio * 0.08;
        arr[i] = bx * disp;
        arr[i + 1] = by * disp;
        arr[i + 2] = bz * disp;
      }
      posAttr.needsUpdate = true;
      fluidGeo.computeVertexNormals();

      // Orbiting studio lights for shifting iridescent reflections
      rimMagenta.position.x = Math.cos(elapsed * 0.7) * 3.4;
      rimMagenta.position.y = Math.sin(elapsed * 0.5) * 2.4;
      rimCyan.position.x = Math.sin(elapsed * 0.6) * 3.2;
      rimCyan.position.z = Math.cos(elapsed * 0.8) * 2.6;

      fluidMesh.rotation.y += dt * 0.28 * mood.speed;
      haloMesh.rotation.z += dt * 0.35 * mood.speed;
      outerHaloMesh.rotation.z -= dt * 0.22 * mood.speed;
      const haloScale = 1 + smoothAudio * 0.12 + shockRef.current * 0.14;
      haloMesh.scale.setScalar(haloScale);
      outerHaloMesh.scale.setScalar(1 + smoothAudio * 0.16);
      haloMat.opacity = 0.62 + smoothAudio * 0.35;

      dust.rotation.y += dt * 0.08;
      dust.rotation.x = Math.sin(elapsed * 0.3) * 0.1;

      if (!dragging) {
        velX *= 0.94;
        velY *= 0.94;
        dragX += velX;
        dragY += velY;
      }
      root.rotation.x = dragX + Math.sin(elapsed * 0.45) * 0.07;
      root.rotation.y = dragY;

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      dom.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      fluidGeo.dispose();
      fluidMat.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      outerHaloGeo.dispose();
      outerHaloMat.dispose();
      dustGeo.dispose();
      dustMat.dispose();
      starTex?.dispose();
      renderer.dispose();
    };
  }, [size, interactive]);

  const handleClick = () => {
    shockRef.current = 1;
    onPulseClick?.();
  };

  if (webglFailed) {
    return (
      <div
        onClick={handleClick}
        className={`jarvis-orb-fallback state-${state} size-${size} ${className}`}
        role={onPulseClick ? "button" : undefined}
        tabIndex={onPulseClick ? 0 : undefined}
        title="JARVIS 3D Core"
      />
    );
  }

  return (
    <div
      ref={hostRef}
      onClick={handleClick}
      className={`jarvis-core-3d state-${state} size-${size} ${className}`}
      role={onPulseClick ? "button" : undefined}
      tabIndex={onPulseClick ? 0 : undefined}
      aria-label={`JARVIS 3D Core (${state})`}
      title={interactive ? "Drag to rotate 3D sculpture • Click to activate" : undefined}
    />
  );
}
