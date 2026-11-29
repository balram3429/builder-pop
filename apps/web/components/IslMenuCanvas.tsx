'use client';

import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { QRCodeSVG } from 'qrcode.react';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  CreditCard,
  Hand,
  List,
  QrCode,
  RefreshCw,
  Smartphone,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { CafeOrderData, MenuItemDef, getMobileAccessibleUrl } from '@/lib/types';
import { RichParticleSphere } from '@/components/RichParticleSphere';

export type IslCafePhase =
  | 'detect_item'
  | 'get_quantity'
  | 'confirm_item'
  | 'confirm_basket'
  | 'verify_payment'
  | 'complete';

export interface IslBasketEntry {
  name: string;
  menu_number?: number;
  quantity: number;
  unit_price?: number;
}

export interface IslScreenState {
  phase: IslCafePhase;
  headline: string;
  subtext: string;
  status: 'waiting' | 'awaiting_gesture' | 'confirmed' | 'rejected' | 'payment';
  items: IslBasketEntry[];
}

interface IslMenuCanvasProps {
  videoStream: MediaStream | null;
  cameraReady: boolean;
  cameraError: string | null;
  screenState: IslScreenState;
  menuItems: MenuItemDef[];
  activeOrder: CafeOrderData | null;
  isSpeaking: boolean;
  onScanFrame: (dataUrl: string) => Promise<void>;
  onSelectMenuItemManual: (item: MenuItemDef) => void;
  onSetQuantityManual: (qty: number) => void;
  onGestureFallback: (gesture: 'thumbs_up' | 'thumbs_down') => void;
  onInstantPayOrder: () => Promise<void>;
  onStartNewOrder: () => void;
  onClose: () => void;
}

function dist2d(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function countExtendedFingersOnHand(
  lm: Array<{ x: number; y: number; z: number }>,
  topGestureName: string
): number {
  if (!lm || lm.length < 21) return 0;
  if (topGestureName === 'Closed_Fist') return 0;
  if (topGestureName === 'Open_Palm') return 5;

  const wrist = lm[0];
  const palmSize = Math.max(0.04, dist2d(lm[9], wrist));

  const fingerPairs: Array<[number, number, number]> = [
    [8, 6, 5],   // Index
    [12, 10, 9], // Middle
    [16, 14, 13],// Ring
    [20, 18, 17],// Pinky
  ];

  let nonThumbCount = 0;
  for (const [tipIdx, pipIdx, mcpIdx] of fingerPairs) {
    const tip = lm[tipIdx];
    const pip = lm[pipIdx];
    const mcp = lm[mcpIdx];
    if (
      dist2d(tip, wrist) > dist2d(pip, wrist) * 1.1 &&
      dist2d(tip, mcp) > dist2d(pip, mcp) * 1.12
    ) {
      nonThumbCount += 1;
    }
  }

  // Thumb extended outward (e.g. Open Palm 5 or 3-with-thumb)
  const thumbTip = lm[4];
  const thumbIp = lm[3];
  const indexMcp = lm[5];
  const pinkyMcp = lm[17];
  const thumbExtended =
    dist2d(thumbTip, pinkyMcp) > dist2d(thumbIp, pinkyMcp) * 1.1 &&
    dist2d(thumbTip, indexMcp) > palmSize * 0.58;

  // Avoid mistaking a pure 👍 Thumbs-Up (0 other fingers up) for finger count '1'
  if (nonThumbCount === 0 && topGestureName === 'Thumb_Up') {
    return 0;
  }

  return nonThumbCount + (thumbExtended && nonThumbCount >= 4 ? 1 : 0);
}

export function IslMenuCanvas({
  videoStream,
  cameraReady,
  cameraError,
  screenState,
  menuItems,
  activeOrder,
  isSpeaking,
  onScanFrame,
  onSelectMenuItemManual,
  onSetQuantityManual,
  onGestureFallback,
  onInstantPayOrder,
  onStartNewOrder,
  onClose,
}: IslMenuCanvasProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const prevPixelsRef = useRef<Uint8ClampedArray | null>(null);
  const motionSeenRef = useRef(false);
  const steadyTicksRef = useRef(0);
  const lastScanAtRef = useRef(0);
  const isScanningRef = useRef(false);

  const onScanRef = useRef(onScanFrame);
  onScanRef.current = onScanFrame;
  const onSetQtyRef = useRef(onSetQuantityManual);
  onSetQtyRef.current = onSetQuantityManual;
  const onGestureRef = useRef(onGestureFallback);
  onGestureRef.current = onGestureFallback;

  const [isScanningPulse, setIsScanningPulse] = useState(false);
  const [flashBadge, setFlashBadge] = useState<'confirmed' | 'rejected' | null>(null);
  const [showMenuDrawer, setShowMenuDrawer] = useState(false);
  const [liveHandPreview, setLiveHandPreview] = useState<string | null>(null);

  const phaseRef = useRef(screenState.phase);
  const phaseEnteredAtRef = useRef<number>(Date.now());
  if (phaseRef.current !== screenState.phase) {
    phaseRef.current = screenState.phase;
    phaseEnteredAtRef.current = Date.now();
  }

  useEffect(() => {
    if (screenState.status === 'confirmed' || screenState.status === 'rejected') {
      setFlashBadge(screenState.status);
      const t = window.setTimeout(() => setFlashBadge(null), 1300);
      return () => window.clearTimeout(t);
    }
    setFlashBadge(null);
  }, [screenState.status, screenState.headline]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (videoStream) {
      el.srcObject = videoStream;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [videoStream]);

  // ============================================================================
  // REAL-TIME MEDIAPIPE HAND LANDMARK FINGER COUNTER (1–10) & 👍/👎 DETECTOR
  // Instant <100ms tracking in browser for Step 2 (Count) & Step 3 (Thumbs Up)
  // ============================================================================
  useEffect(() => {
    if (!cameraReady || !videoStream) return;
    let cancelled = false;
    let recognizer: {
      recognizeForVideo: (v: HTMLVideoElement, ts: number) => {
        landmarks?: Array<Array<{ x: number; y: number; z: number }>>;
        gestures?: Array<Array<{ categoryName: string; score: number }>>;
      };
      close?: () => void;
    } | null = null;
    let timerId: number | null = null;

    let streakType = '';
    let streakCount = 0;
    let cooldownUntil = 0;
    let requireNeutralThumbRelease = false;

    async function initHandTracker() {
      try {
        const vision = await import('@mediapipe/tasks-vision');
        const fileset = await vision.FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'
        );
        if (cancelled) return;
        recognizer = await vision.GestureRecognizer.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
          },
          runningMode: 'VIDEO',
          numHands: 2,
        });
        if (cancelled) {
          recognizer.close?.();
          return;
        }

        timerId = window.setInterval(() => {
          const v = videoRef.current;
          const curPhase = phaseRef.current;
          const now = Date.now();
          if (
            !v ||
            v.readyState < 2 ||
            !recognizer ||
            curPhase === 'detect_item' ||
            curPhase === 'verify_payment' ||
            curPhase === 'complete'
          ) {
            setLiveHandPreview(null);
            streakType = '';
            streakCount = 0;
            return;
          }

          // 1.3s grace window right after Menu Pointing transitions into Step 2 (Count)
          if (curPhase === 'get_quantity' && now - phaseEnteredAtRef.current < 1300) {
            setLiveHandPreview('Raise 1–10 fingers clearly...');
            return;
          }

          if (now < cooldownUntil) return;

          try {
            const res = recognizer.recognizeForVideo(v, performance.now());
            const hands = res.landmarks || [];
            const gestures = res.gestures || [];

            if (hands.length === 0) {
              requireNeutralThumbRelease = false;
              streakType = '';
              streakCount = 0;
              setLiveHandPreview(null);
              return;
            }

            const topGestures = gestures.map((g) =>
              g && g[0] && g[0].score >= 0.58 ? g[0].categoryName : ''
            );
            const hasThumbUp = topGestures.includes('Thumb_Up');
            const hasThumbDown = topGestures.includes('Thumb_Down');

            if (!hasThumbUp) {
              requireNeutralThumbRelease = false;
            }

            // Sum extended fingers across detected hands (1 to 10)
            let totalFingers = 0;
            for (let i = 0; i < hands.length; i++) {
              totalFingers += countExtendedFingersOnHand(hands[i], topGestures[i] || '');
            }
            totalFingers = Math.min(10, Math.max(0, totalFingers));

            let candidate = '';
            if (curPhase === 'get_quantity') {
              if (totalFingers >= 1) {
                candidate = `fingers:${totalFingers}`;
                setLiveHandPreview(`✋ Seeing ${totalFingers} finger${totalFingers > 1 ? 's' : ''} — hold steady...`);
              } else if (hasThumbUp && !requireNeutralThumbRelease) {
                candidate = 'thumbs_up';
                setLiveHandPreview('👍 Seeing Thumbs Up (1 cup) — hold steady...');
              } else if (hasThumbDown) {
                candidate = 'thumbs_down';
                setLiveHandPreview('👎 Seeing Thumbs Down — hold steady...');
              } else {
                setLiveHandPreview(null);
              }
            } else if (curPhase === 'confirm_item' || curPhase === 'confirm_basket') {
              if (hasThumbUp && !requireNeutralThumbRelease) {
                candidate = 'thumbs_up';
                setLiveHandPreview('👍 Seeing Thumbs Up — hold steady...');
              } else if (hasThumbDown) {
                candidate = 'thumbs_down';
                setLiveHandPreview('👎 Seeing Thumbs Down — hold steady...');
              } else if (curPhase === 'confirm_item' && totalFingers >= 1) {
                candidate = `fingers:${totalFingers}`;
                setLiveHandPreview(`✋ Updating to ${totalFingers} — hold steady...`);
              } else {
                setLiveHandPreview(null);
              }
            }

            if (!candidate) {
              streakType = '';
              streakCount = 0;
              return;
            }

            if (candidate === streakType) {
              streakCount += 1;
            } else {
              streakType = candidate;
              streakCount = 1;
            }

            // 5 steady frames (~0.6s) locks in the gesture cleanly!
            if (streakCount >= 5) {
              streakCount = 0;
              streakType = '';
              cooldownUntil = Date.now() + 1800;
              setLiveHandPreview(null);

              if (candidate.startsWith('fingers:')) {
                const qty = parseInt(candidate.split(':')[1], 10);
                onSetQtyRef.current(qty);
              } else if (candidate === 'thumbs_up') {
                requireNeutralThumbRelease = true;
                onGestureRef.current('thumbs_up');
              } else if (candidate === 'thumbs_down') {
                onGestureRef.current('thumbs_down');
              }
            }
          } catch {}
        }, 125);
      } catch {
        // Fallback smoothly to Gemini Vision scanner if CDN WASM cannot load
      }
    }

    void initHandTracker();

    return () => {
      cancelled = true;
      if (timerId) window.clearInterval(timerId);
      recognizer?.close?.();
    };
  }, [cameraReady, videoStream]);

  const triggerScanWithPulse = async () => {
    if (isScanningRef.current) return;
    const v = videoRef.current;
    if (!v || v.readyState < 2) return;
    isScanningRef.current = true;
    setIsScanningPulse(true);
    try {
      const snap = document.createElement('canvas');
      snap.width = 640;
      snap.height = 360;
      const sctx = snap.getContext('2d');
      if (sctx) {
        sctx.drawImage(v, 0, 0, 640, 360);
        await onScanRef.current(snap.toDataURL('image/jpeg', 0.82));
      }
    } catch {} finally {
      isScanningRef.current = false;
      setIsScanningPulse(false);
    }
  };

  // Gemini Multimodal Vision Scanner for Step 1 (Show Menu Card & Point) + Fallback
  useEffect(() => {
    if (!cameraReady || !videoStream) return;
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 18;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const interval = window.setInterval(() => {
      const v = videoRef.current;
      const curPhase = phaseRef.current;
      if (!v || v.readyState < 2) return;
      if (curPhase === 'verify_payment' || curPhase === 'complete') {
        motionSeenRef.current = false;
        steadyTicksRef.current = 0;
        return;
      }
      try {
        ctx.drawImage(v, 0, 0, 32, 18);
        const cur = ctx.getImageData(0, 0, 32, 18).data;
        const prev = prevPixelsRef.current;
        const now = Date.now();
        if (prev && prev.length === cur.length) {
          let diffSum = 0;
          for (let i = 0; i < cur.length; i += 4) {
            diffSum +=
              Math.abs(cur[i] - prev[i]) +
              Math.abs(cur[i + 1] - prev[i + 1]) +
              Math.abs(cur[i + 2] - prev[i + 2]);
          }
          const avgDiff = diffSum / (32 * 18 * 3);
          const canFire = !isScanningRef.current;
          if (avgDiff > 9.0) {
            motionSeenRef.current = true;
            steadyTicksRef.current = 0;
          } else {
            steadyTicksRef.current += 1;
            if (canFire && motionSeenRef.current && steadyTicksRef.current >= 2 && now - lastScanAtRef.current > 1800) {
              motionSeenRef.current = false;
              steadyTicksRef.current = 0;
              lastScanAtRef.current = now;
              void triggerScanWithPulse();
            }
          }
          if (canFire && now - lastScanAtRef.current > 3500) {
            motionSeenRef.current = false;
            steadyTicksRef.current = 0;
            lastScanAtRef.current = now;
            void triggerScanWithPulse();
          }
        }
        prevPixelsRef.current = new Uint8ClampedArray(cur);
      } catch {}
    }, 450);

    return () => window.clearInterval(interval);
  }, [cameraReady, videoStream]);

  const isPaymentOrComplete =
    screenState.phase === 'verify_payment' || screenState.phase === 'complete';

  const steps = [
    { id: 'detect_item', label: '1. Show Menu' },
    { id: 'get_quantity', label: '2. Count (1–10)' },
    { id: 'confirm_item', label: '3. 👍 Confirm' },
    { id: 'verify_payment', label: '4. Payment' },
    { id: 'complete', label: '5. Order & Token' },
  ];
  const phaseIdxMap: Record<IslCafePhase, number> = {
    detect_item: 0,
    get_quantity: 1,
    confirm_item: 2,
    confirm_basket: 2,
    verify_payment: 3,
    complete: 4,
  };
  const curIdx = phaseIdxMap[screenState.phase] ?? 0;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[76] bg-black text-white overflow-hidden select-none"
    >
      {/* Full-bleed Live Camera Feed */}
      {cameraError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#030712] p-6 text-center space-y-2">
          <CameraOff className="w-12 h-12 text-rose-400" />
          <p className="text-base font-bold text-rose-200">{cameraError}</p>
          <p className="text-xs text-slate-400">
            You can still test the full Show → Count → 👍 → Payment → Order flow using the on-screen Menu &amp; Gesture buttons below!
          </p>
        </div>
      ) : (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="absolute inset-0 w-full h-full object-cover scale-x-[-1]"
        />
      )}

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/80 via-transparent via-45% to-black/85"
      />

      {/* Viewfinder Guides */}
      <div aria-hidden="true" className="pointer-events-none absolute top-20 bottom-6 inset-x-5">
        <span className="absolute top-0 left-0 w-7 h-7 border-t-2 border-l-2 border-cyan-300/60 rounded-tl-xl" />
        <span className="absolute top-0 right-0 w-7 h-7 border-t-2 border-r-2 border-cyan-300/60 rounded-tr-xl" />
        <span className="absolute bottom-0 left-0 w-7 h-7 border-b-2 border-l-2 border-cyan-300/60 rounded-bl-xl" />
        <span className="absolute bottom-0 right-0 w-7 h-7 border-b-2 border-r-2 border-cyan-300/60 rounded-br-xl" />
      </div>

      {/* 1.3s 👍 Confirmed / 👎 Cancelled Visual Flash */}
      <AnimatePresence>
        {flashBadge && (
          <motion.div
            initial={{ opacity: 0, scale: 0.88 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.92 }}
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
          >
            <div
              className={`px-8 py-4 rounded-3xl border-2 backdrop-blur-xl flex items-center gap-3 font-black text-3xl uppercase tracking-wider shadow-2xl ${
                flashBadge === 'confirmed'
                  ? 'bg-emerald-950/80 border-emerald-400 text-emerald-200'
                  : 'bg-rose-950/80 border-rose-400 text-rose-200'
              }`}
            >
              {flashBadge === 'confirmed' ? (
                <CheckCircle2 className="w-9 h-9 text-emerald-400" />
              ) : (
                <XCircle className="w-9 h-9 text-rose-400" />
              )}
              <span>{flashBadge === 'confirmed' ? '👍 Confirmed' : '👎 Cancelled'}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top HUD Bar + 5-Step Journey Stepper + Giant Bold Prompt */}
      <div className="relative z-30 flex flex-col items-center px-4 sm:px-6 pt-4 gap-3">
        <div className="w-full flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/60 border border-cyan-400/50 backdrop-blur-md text-[11px] font-mono font-extrabold uppercase tracking-[0.15em] text-cyan-200">
              <Hand className="w-3.5 h-3.5 text-cyan-300" />
              <span>ISL Cafe Menu Vision</span>
            </span>
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/55 border border-white/15 text-[10px] font-mono text-slate-200">
              <span className={`w-2 h-2 rounded-full ${cameraReady ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
              <span>{cameraReady ? 'Camera + Hand Tracker Live' : cameraError ? 'Touch Fallback Mode' : 'Starting Camera...'}</span>
            </span>
            <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/55 border border-emerald-400/40 text-[10px] font-mono font-bold text-emerald-200">
              <Volume2 className="w-3 h-3 text-emerald-300" />
              <span>Gemini Live Audio</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            {!isPaymentOrComplete && (
              <button
                type="button"
                onClick={() => setShowMenuDrawer((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-cyan-950/75 hover:bg-cyan-900/85 border border-cyan-400/60 text-xs font-mono font-bold text-cyan-100 cursor-pointer"
              >
                <List className="w-3.5 h-3.5" />
                <span>{showMenuDrawer ? 'Hide Menu' : 'OUR MENU (#1–12)'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-rose-950/75 hover:bg-rose-900/85 border border-rose-400/60 text-xs font-mono font-bold text-rose-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Exit ISL</span>
            </button>
          </div>
        </div>

        {/* Giant Bold Accessible Prompt */}
        {!isPaymentOrComplete && (
          <div className="max-w-3xl w-full rounded-2xl px-4 py-3 border border-white/20 bg-black/55 backdrop-blur-xl text-center shadow-2xl">
            <div className="flex flex-wrap items-center justify-center gap-1.5 mb-2">
              {steps.map((s, idx) => (
                <span
                  key={s.id}
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-extrabold uppercase tracking-wider border ${
                    idx === curIdx
                      ? 'bg-cyan-500/30 border-cyan-300 text-cyan-100 shadow-[0_0_10px_rgba(34,211,238,0.45)]'
                      : idx < curIdx
                      ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                      : 'bg-white/5 border-white/15 text-slate-400'
                  }`}
                >
                  {idx < curIdx ? '✓ ' : ''}
                  {s.label}
                </span>
              ))}
            </div>
            <h1 className="text-xl sm:text-3xl font-black tracking-tight uppercase text-white drop-shadow">
              {screenState.headline}
            </h1>
            <p className="mt-1 text-xs sm:text-sm font-mono font-semibold text-cyan-200">
              {screenState.subtext}
            </p>

            {/* Live Real-Time Finger / Gesture Tracking Pill */}
            {liveHandPreview && (
              <div className="mt-2 inline-flex items-center gap-2 px-4 py-1 rounded-full bg-cyan-500/30 border border-cyan-300 text-xs font-mono font-black text-white shadow-[0_0_16px_rgba(34,211,238,0.5)] animate-pulse">
                <span>{liveHandPreview}</span>
              </div>
            )}

            {/* Quick Finger Count Buttons during Step 2 (Accessible Fallback) */}
            {screenState.phase === 'get_quantity' && (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => onSetQuantityManual(n)}
                    className="px-3 py-1 rounded-xl bg-cyan-500/25 hover:bg-cyan-500/40 border border-cyan-300/60 font-mono font-black text-xs text-white cursor-pointer"
                  >
                    ✋ {n} Cup{n > 1 ? 's' : ''}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Collapsible Visual 'OUR MENU' Picker Drawer */}
      <AnimatePresence>
        {showMenuDrawer && !isPaymentOrComplete && (
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            className="absolute left-4 top-44 bottom-24 z-30 w-[300px] sm:w-[340px] rounded-2xl bg-[#050c1a]/92 backdrop-blur-2xl border border-cyan-400/50 p-3.5 overflow-y-auto space-y-1.5 shadow-2xl"
          >
            <div className="text-[10px] font-mono uppercase tracking-widest text-cyan-300 font-extrabold pb-1 border-b border-white/10">
              Tap or Point on OUR MENU Card
            </div>
            {menuItems.map((it) => (
              <button
                key={it.sku}
                type="button"
                onClick={() => {
                  onSelectMenuItemManual(it);
                  setShowMenuDrawer(false);
                }}
                className="w-full text-left px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-cyan-500/25 border border-white/10 hover:border-cyan-300/60 flex items-center justify-between gap-2 transition cursor-pointer"
              >
                <span className="text-xs font-bold text-white truncate">
                  #{it.menu_number}. {it.name}
                </span>
                <span className="text-xs font-mono font-bold text-emerald-300 shrink-0">₹{it.price}</span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Right Floating Cafe Basket HUD */}
      {screenState.items.length > 0 && !isPaymentOrComplete && (
        <div className="absolute right-4 sm:right-6 top-1/2 -translate-y-1/2 z-30 w-[260px] sm:w-[300px] rounded-2xl bg-black/65 backdrop-blur-xl border border-cyan-400/50 p-3.5 space-y-2 shadow-2xl">
          <div className="text-[11px] font-mono font-extrabold uppercase tracking-wider text-cyan-200 border-b border-white/15 pb-1.5">
            Cafe Basket ({screenState.items.length})
          </div>
          <div className="space-y-1.5 max-h-[220px] overflow-y-auto">
            {screenState.items.map((it, i) => (
              <div
                key={`${it.name}-${i}`}
                className="px-2.5 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/50 flex items-center justify-between gap-2"
              >
                <span className="text-xs font-extrabold text-white truncate">
                  {it.name} × {it.quantity}
                </span>
                {it.unit_price && (
                  <span className="text-xs font-mono text-emerald-200 shrink-0">
                    ₹{it.unit_price * it.quantity}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* STEP 4: PAYMENT STAGE (Mobile QR + 1-Tap Pay) */}
      <AnimatePresence>
        {screenState.phase === 'verify_payment' && activeOrder && (
          <motion.div
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.94 }}
            className="absolute inset-0 z-30 flex items-center justify-center bg-black/65 backdrop-blur-sm px-4"
          >
            <div className="w-full max-w-md rounded-3xl bg-[#040d1c]/95 border-2 border-cyan-400/75 p-6 shadow-2xl flex flex-col items-center text-center space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/20 border border-cyan-300/50 text-cyan-200 text-[11px] font-mono font-extrabold uppercase">
                <QrCode className="w-3.5 h-3.5" />
                <span>Step 4 · Scan QR or Tap to Pay</span>
              </div>

              <div className="px-4 py-1.5 rounded-full bg-violet-500/20 border border-violet-300/50 font-mono text-sm font-black text-white">
                Assigned {activeOrder.token_display} · {activeOrder.order_id}
              </div>

              <div className="p-3.5 bg-white rounded-2xl shadow-[0_0_35px_rgba(34,211,238,0.35)]">
                <QRCodeSVG
                  value={getMobileAccessibleUrl(`/pay/${activeOrder.order_id}`)}
                  size={188}
                  bgColor="#ffffff"
                  fgColor="#060c1f"
                />
              </div>

              <div className="space-y-1">
                <div className="text-base font-black text-white flex items-center justify-center gap-2">
                  <Smartphone className="w-4 h-4 text-cyan-300" />
                  <span>Scan with Mobile Camera</span>
                </div>
                <p className="text-xs font-mono text-slate-300">
                  Total incl. GST:{' '}
                  <span className="text-emerald-300 font-extrabold text-sm">
                    ₹{activeOrder.grand_total.toFixed(2)}
                  </span>
                </p>
              </div>

              <button
                type="button"
                onClick={() => void onInstantPayOrder()}
                className="w-full py-3 px-5 rounded-2xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:brightness-110 text-slate-950 font-black text-sm flex items-center justify-center gap-2 shadow-xl cursor-pointer"
              >
                <CreditCard className="w-4 h-4" />
                <span>Confirm &amp; Pay ₹{activeOrder.grand_total.toFixed(0)} Now</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* STEP 5: CELEBRATORY ORDER CONFIRMED + SEQUENCE TOKEN CARD */}
      <AnimatePresence>
        {screenState.phase === 'complete' && activeOrder && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.94 }}
            className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4"
          >
            <div className="w-full max-w-md rounded-3xl bg-[#041812]/95 border-2 border-emerald-400/85 p-6 shadow-[0_25px_75px_rgba(16,185,129,0.4)] flex flex-col items-center text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-emerald-500/20 border-2 border-emerald-400 flex items-center justify-center">
                <CheckCircle2 className="w-10 h-10 text-emerald-300" />
              </div>

              <div className="space-y-1">
                <div className="text-[11px] font-mono font-extrabold uppercase tracking-[0.18em] text-emerald-300">
                  Step 5 · Coffee Order Confirmed
                </div>
                <div className="py-2 px-6 rounded-2xl bg-emerald-500/20 border border-emerald-300/60 my-1">
                  <div className="text-[10px] font-mono uppercase tracking-widest text-emerald-200">
                    Your Pickup Sequence Number
                  </div>
                  <div className="text-4xl font-black font-mono text-white tracking-wider">
                    {activeOrder.token_display}
                  </div>
                </div>
                <p className="text-xs font-mono text-slate-300">
                  Order ID: <span className="text-white font-bold">{activeOrder.order_id}</span>
                </p>
              </div>

              <div className="w-full rounded-2xl bg-black/45 border border-emerald-400/30 p-3.5 text-left space-y-1.5">
                {activeOrder.items.map((it) => (
                  <div key={it.sku} className="text-xs text-slate-200 flex justify-between">
                    <span>
                      {it.name} × {it.quantity}
                    </span>
                    <span className="font-mono text-emerald-300">₹{it.subtotal}</span>
                  </div>
                ))}
                <div className="flex justify-between pt-2 border-t border-white/10 text-sm font-mono font-black text-emerald-300">
                  <span>Total Paid</span>
                  <span>₹{activeOrder.grand_total.toFixed(2)}</span>
                </div>
              </div>

              <div className="flex items-center gap-3 w-full">
                <button
                  type="button"
                  onClick={onStartNewOrder}
                  className="flex-1 py-2.5 px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>New Order</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="py-2.5 px-5 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold text-sm cursor-pointer"
                >
                  View Order Card
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom-Left NEXUS Particle Sphere */}
      <div className="pointer-events-none hidden sm:flex absolute bottom-5 left-6 z-30 flex-col items-center gap-1">
        <RichParticleSphere state={isSpeaking ? 'speaking' : 'listening'} size={112} />
        <span className="px-2.5 py-0.5 rounded-full text-[9px] font-mono font-extrabold uppercase tracking-widest bg-black/55 border border-white/20 text-cyan-200">
          {isSpeaking ? 'Speaking' : 'Watching Menu'}
        </span>
      </div>

      {/* Bottom Accessible 👍 / SCAN / 👎 Bar */}
      {!isPaymentOrComplete && (
        <div className="absolute bottom-4 inset-x-4 z-30 flex flex-col items-center gap-2">
          <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono">
            <span className="px-3 py-1 rounded-full bg-black/65 border border-white/15 text-slate-200">
              Show Menu Card &amp; Point · Fingers (1–10) for Cups · 👍 Confirm
            </span>
          </div>
          <div className="grid grid-cols-3 sm:flex items-center justify-center gap-2.5 w-full max-w-md sm:max-w-none">
            <button
              type="button"
              onClick={() => onGestureFallback('thumbs_up')}
              className="py-3 px-5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:brightness-110 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-xl cursor-pointer"
            >
              <ThumbsUp className="w-4 h-4" />
              <span>👍 YES / CONFIRM</span>
            </button>
            <button
              type="button"
              onClick={() => void triggerScanWithPulse()}
              className={`py-3 px-5 rounded-2xl bg-gradient-to-r from-cyan-500 to-indigo-600 hover:brightness-110 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-xl cursor-pointer ${
                isScanningPulse ? 'ring-2 ring-cyan-300 animate-pulse' : ''
              }`}
            >
              <Camera className="w-4 h-4" />
              <span>{isScanningPulse ? 'SCANNING...' : 'SCAN MENU'}</span>
            </button>
            <button
              type="button"
              onClick={() => onGestureFallback('thumbs_down')}
              className="py-3 px-5 rounded-2xl bg-gradient-to-r from-rose-500 to-pink-600 hover:brightness-110 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-xl cursor-pointer"
            >
              <ThumbsDown className="w-4 h-4" />
              <span>👎 NO / CLEAR</span>
            </button>
          </div>
        </div>
      )}
    </motion.div>
  );
}
