'use client';

import React, { useRef, useEffect } from 'react';

export type ParticleSphereState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'error';

interface RichParticleSphereProps {
  state: ParticleSphereState;
  className?: string;
  size?: number;
}

interface ParticleNode {
  origX: number;
  origY: number;
  origZ: number;
  phase: number;
  speed: number;
  layer: 'core' | 'halo' | 'ribbon';
}

interface RGBColor {
  r: number;
  g: number;
  b: number;
}

const PALETTES: Record<ParticleSphereState, { color: RGBColor; rotSpeedX: number; rotSpeedY: number; pulseAmp: number; coreGlowAlpha: number }> = {
  speaking: {
    color: { r: 236, g: 72, b: 153 },
    rotSpeedX: 0.014,
    rotSpeedY: 0.020,
    pulseAmp: 0.28,
    coreGlowAlpha: 0.65,
  },
  listening: {
    color: { r: 56, g: 189, b: 248 },
    rotSpeedX: 0.008,
    rotSpeedY: 0.012,
    pulseAmp: 0.18,
    coreGlowAlpha: 0.50,
  },
  thinking: {
    color: { r: 168, g: 85, b: 247 },
    rotSpeedX: 0.030,
    rotSpeedY: 0.042,
    pulseAmp: 0.30,
    coreGlowAlpha: 0.75,
  },
  connected: {
    color: { r: 129, g: 140, b: 248 },
    rotSpeedX: 0.005,
    rotSpeedY: 0.008,
    pulseAmp: 0.10,
    coreGlowAlpha: 0.35,
  },
  connecting: {
    color: { r: 147, g: 51, b: 234 },
    rotSpeedX: 0.018,
    rotSpeedY: 0.024,
    pulseAmp: 0.22,
    coreGlowAlpha: 0.55,
  },
  error: {
    color: { r: 244, g: 63, b: 94 },
    rotSpeedX: 0.004,
    rotSpeedY: 0.006,
    pulseAmp: 0.08,
    coreGlowAlpha: 0.40,
  },
  idle: {
    color: { r: 99, g: 102, b: 241 },
    rotSpeedX: 0.004,
    rotSpeedY: 0.006,
    pulseAmp: 0.06,
    coreGlowAlpha: 0.25,
  },
};

export function RichParticleSphere({ state, className = '', size = 240 }: RichParticleSphereProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animFrameRef = useRef<number | null>(null);
  const stateRef = useRef<ParticleSphereState>(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const renderPadding = 32;
    const renderSize = size + renderPadding * 2;
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    canvas.width = renderSize * dpr;
    canvas.height = renderSize * dpr;
    ctx.scale(dpr, dpr);

    const particles: ParticleNode[] = [];
    const goldenRatio = Math.PI * (3 - Math.sqrt(5));

    const CORE_POINTS = 950;
    for (let i = 0; i < CORE_POINTS; i++) {
      const y = 1 - (i / (CORE_POINTS - 1)) * 2;
      const radiusAtY = Math.sqrt(1 - y * y);
      const theta = goldenRatio * i;
      particles.push({
        origX: Math.cos(theta) * radiusAtY,
        origY: y,
        origZ: Math.sin(theta) * radiusAtY,
        phase: (i * 2.399963) % (Math.PI * 2),
        speed: 1.0 + ((i * 17) % 100) / 100,
        layer: 'core',
      });
    }

    const HALO_POINTS = 300;
    for (let i = 0; i < HALO_POINTS; i++) {
      const y = 1 - (i / (HALO_POINTS - 1)) * 2;
      const radiusAtY = Math.sqrt(1 - y * y) * 1.08;
      const theta = goldenRatio * i * 1.618;
      particles.push({
        origX: Math.cos(theta) * radiusAtY,
        origY: y * 1.08,
        origZ: Math.sin(theta) * radiusAtY,
        phase: (i * 1.618033) % (Math.PI * 2),
        speed: 0.7 + ((i * 23) % 100) / 125,
        layer: 'halo',
      });
    }

    const RIBBON_POINTS = 200;
    for (let i = 0; i < RIBBON_POINTS; i++) {
      const theta = (i / RIBBON_POINTS) * Math.PI * 2;
      particles.push({
        origX: Math.cos(theta) * 1.18,
        origY: Math.sin(theta * 2) * 0.2,
        origZ: Math.sin(theta) * 1.18,
        phase: theta * 3,
        speed: 2.0,
        layer: 'ribbon',
      });
    }

    let rotX = 0;
    let rotY = 0;
    let clock = 0;
    let curR = PALETTES.idle.color.r;
    let curG = PALETTES.idle.color.g;
    let curB = PALETTES.idle.color.b;
    let curRotSpeedX = PALETTES.idle.rotSpeedX;
    let curRotSpeedY = PALETTES.idle.rotSpeedY;
    let curPulseAmp = PALETTES.idle.pulseAmp;
    let curCoreGlowAlpha = PALETTES.idle.coreGlowAlpha;

    const render = () => {
      ctx.clearRect(0, 0, renderSize, renderSize);
      const centerX = renderSize / 2;
      const centerY = renderSize / 2;
      const baseR = size * 0.335;
      const focal = 560;

      const target = PALETTES[stateRef.current] || PALETTES.idle;
      const lerp = 0.08;
      curR += (target.color.r - curR) * lerp;
      curG += (target.color.g - curG) * lerp;
      curB += (target.color.b - curB) * lerp;
      curRotSpeedX += (target.rotSpeedX - curRotSpeedX) * lerp;
      curRotSpeedY += (target.rotSpeedY - curRotSpeedY) * lerp;
      curPulseAmp += (target.pulseAmp - curPulseAmp) * lerp;
      curCoreGlowAlpha += (target.coreGlowAlpha - curCoreGlowAlpha) * lerp;

      rotX += curRotSpeedX;
      rotY += curRotSpeedY;
      clock += 0.035;

      const grad = ctx.createRadialGradient(centerX, centerY, baseR * 0.1, centerX, centerY, baseR * 1.35);
      grad.addColorStop(0, `rgba(${Math.round(curR)}, ${Math.round(curG)}, ${Math.round(curB)}, ${curCoreGlowAlpha * 0.75})`);
      grad.addColorStop(0.5, `rgba(${Math.round(curR)}, ${Math.round(curG)}, ${Math.round(curB)}, ${curCoreGlowAlpha * 0.25})`);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(centerX, centerY, baseR * 1.35, 0, Math.PI * 2);
      ctx.fill();

      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);

      const projected: Array<{ x: number; y: number; z: number; scale: number; alpha: number; size: number; color: RGBColor }> = [];
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const r =
          p.layer === 'ribbon'
            ? baseR * 1.15 + Math.sin(clock * 1.5 + p.phase) * (baseR * curPulseAmp * 0.8)
            : baseR * (p.layer === 'halo' ? 1.08 : 1.0) * (1 + Math.sin(clock * p.speed + p.phase) * curPulseAmp);

        const px = p.origX * r;
        const py = p.origY * r;
        const pz = p.origZ * r;
        const x1 = px * cosY + pz * sinY;
        const z1 = -px * sinY + pz * cosY;
        const y2 = py * cosX - z1 * sinX;
        const z2 = py * sinX + z1 * cosX;

        const scale = focal / (focal + z2);
        const depth = Math.max(0, Math.min(1, (z2 + baseR * 1.2) / (baseR * 2.4)));
        const front = Math.max(0, Math.min(1, (z2 + baseR * 0.25) / (baseR * 1.55)));
        const rim = Math.max(0, Math.min(1, Math.abs(x1) / (baseR * 0.96)));
        const sideMix = Math.max(0, Math.min(1, (x1 / baseR + 1) * 0.5));
        const color = {
          r: Math.round(232 * sideMix),
          g: Math.round(229 + (91 - 229) * sideMix),
          b: 255,
        };
        projected.push({
          x: centerX + x1 * scale,
          y: centerY + y2 * scale,
          z: z2,
          scale,
          alpha: Math.max(0.1, Math.min(1, 0.22 + depth * 0.52 + rim * 0.26)),
          size: p.layer === 'core' ? 1.35 + front * 0.9 : p.layer === 'ribbon' ? 1.7 : 1.15 + rim * 0.65,
          color,
        });
      }

      projected.sort((a, b) => a.z - b.z);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < projected.length; i++) {
        const pt = projected[i];
        const dotR = Math.max(0.8, pt.size * pt.scale);
        ctx.fillStyle = `rgba(${pt.color.r}, ${pt.color.g}, ${pt.color.b}, ${pt.alpha})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      animFrameRef.current = requestAnimationFrame(render);
    };

    render();
    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [size]);

  return (
    <div className={`relative flex items-center justify-center select-none ${className}`} style={{ width: size, height: size }}>
      <canvas
        ref={canvasRef}
        style={{ width: size + 64, height: size + 64, margin: -32 }}
        className="transition-all duration-500"
      />
    </div>
  );
}
