'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track } from 'livekit-client';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Coffee,
  Hand,
  KeyRound,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Send,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { RichParticleSphere, ParticleSphereState } from '@/components/RichParticleSphere';
import { OurMenuBoard } from '@/components/OurMenuBoard';
import { CafeOrderCard } from '@/components/CafeOrderCard';
import { IslBasketEntry, IslMenuCanvas, IslScreenState } from '@/components/IslMenuCanvas';
import { CafeOrderData, MenuItemDef, setRuntimePublicBaseUrl } from '@/lib/types';
import { soundscape } from '@/lib/soundscape';

export default function NexusCafePage() {
  const [menuItems, setMenuItems] = useState<MenuItemDef[]>([]);
  const [recentOrders, setRecentOrders] = useState<CafeOrderData[]>([]);
  const [activeOrder, setActiveOrder] = useState<CafeOrderData | null>(null);

  // Self-Hosted LiveKit Voice State
  const roomRef = useRef<Room | null>(null);
  const audioContainerRef = useRef<HTMLDivElement | null>(null);
  const [sphereState, setSphereState] = useState<ParticleSphereState>('idle');
  const [isVoiceConnected, setIsVoiceConnected] = useState(false);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [liveStatusMsg, setLiveStatusMsg] = useState<string>(
    'Start Voice Barista or open ISL Menu Vision Mode'
  );
  const [capabilities, setCapabilities] = useState<{
    livekitServerOnline?: boolean;
    geminiConfigured?: boolean;
    livekitSelfHostedUrl?: string;
  }>({});

  // Quick Text / Simulated Voice Barista Input (also works before LiveKit/Gemini keys are added!)
  const [quickInput, setQuickInput] = useState('');
  const [isPlacingQuick, setIsPlacingQuick] = useState(false);

  // Settings Modal (Optional session Gemini API Key)
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [sessionGeminiKey, setSessionGeminiKey] = useState('');

  // ISL Accessible Menu Vision State (Show -> Count -> 👍 -> Payment -> Order)
  const [islMode, setIslMode] = useState(false);
  const [islStream, setIslStream] = useState<MediaStream | null>(null);
  const [islCameraReady, setIslCameraReady] = useState(false);
  const [islCameraError, setIslCameraError] = useState<string | null>(null);
  const [islSpeaking, setIslSpeaking] = useState(false);
  const [islState, setIslState] = useState<IslScreenState>({
    phase: 'detect_item',
    headline: 'STEP 1 · SHOW YOUR MENU CARD',
    subtext: 'Point at an item on OUR MENU card (or tap OUR MENU #1–12)',
    status: 'waiting',
    items: [],
  });

  const islStateRef = useRef(islState);
  islStateRef.current = islState;
  const islPendingItemRef = useRef<{ name: string; menu_number?: number; quantity: number; unit_price?: number } | null>(
    null
  );
  const islThumbsCooldownRef = useRef<number>(0);
  const islAwaitThumbReleaseRef = useRef<boolean>(false);

  const refreshMenuAndOrders = useCallback(async () => {
    try {
      const [mRes, oRes, cRes] = await Promise.all([
        fetch('/api/menu'),
        fetch('/api/orders'),
        fetch('/api/v1/voice/capabilities'),
      ]);
      if (mRes.ok) {
        const m = await mRes.json();
        setMenuItems(m.items || []);
      }
      if (oRes.ok) {
        const o = await oRes.json();
        setRecentOrders(o.orders || []);
      }
      if (cRes.ok) {
        const cap = await cRes.json();
        if (cap.publicBaseUrl) {
          setRuntimePublicBaseUrl(cap.publicBaseUrl);
        }
        setCapabilities(cap);
      }
    } catch {}
  }, []);

  useEffect(() => {
    void refreshMenuAndOrders();
    if (typeof window !== 'undefined') {
      setSessionGeminiKey(sessionStorage.getItem('nexus_cafe_gemini_key') || '');
    }
  }, [refreshMenuAndOrders]);

  // Speak short accessibility confirmation EXCLUSIVELY via Gemini Multimodal Live (zero robotic browser TTS!)
  const speakConfirm = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    if (roomRef.current && roomRef.current.state === 'connected') {
      roomRef.current.localParticipant
        .publishData(new TextEncoder().encode(JSON.stringify({ action: 'ISL_SPEAK', text: clean })), {
          reliable: true,
        })
        .catch(() => {});
    }
  }, []);

  // Start / Stop Self-Hosted LiveKit Voice Barista Session
  const startVoiceBarista = async (forIsl = false) => {
    if (isVoiceConnected && roomRef.current) return;
    setSphereState('connecting');
    setLiveStatusMsg('Connecting to local self-hosted LiveKit Barista...');
    try {
      const customKey =
        typeof window !== 'undefined' ? (sessionStorage.getItem('nexus_cafe_gemini_key') || '').trim() : '';
      const resp = await fetch('/api/v1/voice/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voiceName: 'Puck',
          customer_name: 'Cafe Guest',
          isl_mode: forIsl,
          custom_gemini_api_key: customKey || undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.detail || 'Failed to create voice session');

      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
      });
      roomRef.current = room;

      room.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind === Track.Kind.Audio && audioContainerRef.current) {
          const el = track.attach();
          el.autoplay = true;
          audioContainerRef.current.appendChild(el);
          el.play().catch(() => {});
          setSphereState('speaking');
        }
      });

      room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        const remoteSpeaking = speakers.some((s) => !s.isLocal);
        const localSpeaking = speakers.some((s) => s.isLocal);
        setIslSpeaking(remoteSpeaking);
        if (remoteSpeaking) setSphereState('speaking');
        else if (localSpeaking) setSphereState('listening');
        else setSphereState('connected');
      });

      room.on(RoomEvent.DataReceived, (payloadBytes) => {
        try {
          const msg = JSON.parse(new TextDecoder().decode(payloadBytes));
          if (msg.action === 'PRESENT_ORDER_CARD' && msg.order) {
            soundscape.playConfirmChime();
            setActiveOrder(msg.order);
            setLiveStatusMsg(`Order ${msg.order.order_id} ready · ${msg.order.token_display}`);
            void refreshMenuAndOrders();
          } else if (msg.action === 'ORDER_PAYMENT_CONFIRMED' && msg.order) {
            soundscape.playSuccessFanfare();
            setActiveOrder(msg.order);
            setLiveStatusMsg(`Confirmed ${msg.order.token_display} (${msg.order.order_id})`);
            void refreshMenuAndOrders();
          } else if (msg.action === 'VOICE_KEY_MISSING') {
            setLiveStatusMsg(msg.message || 'Add GEMINI_API_KEY in Settings to enable Gemini Live audio.');
            setSphereState('error');
          }
        } catch {}
      });

      room.on(RoomEvent.Disconnected, () => {
        setIsVoiceConnected(false);
        setSphereState('idle');
        if (audioContainerRef.current) audioContainerRef.current.innerHTML = '';
      });

      await room.connect(data.livekitUrl, data.livekitToken);
      await room.startAudio().catch(() => {});
      await room.localParticipant.setMicrophoneEnabled(!forIsl);
      setIsMicMuted(forIsl);
      setIsVoiceConnected(true);
      setSphereState('listening');
      setLiveStatusMsg(
        data.agentDispatch?.created
          ? `Live on ${data.roomName} · Speak your coffee order!`
          : `Connected to room (${data.agentDispatch?.error || 'Start worker.py to hear AI Barista'})`
      );
    } catch (err: unknown) {
      setSphereState('error');
      setLiveStatusMsg(
        err instanceof Error
          ? `${err.message} (Run 'docker compose up -d' for local LiveKit)`
          : 'Could not connect to local LiveKit server'
      );
    }
  };

  const stopVoiceBarista = async () => {
    if (roomRef.current) {
      await roomRef.current.disconnect();
      roomRef.current = null;
    }
    setIsVoiceConnected(false);
    setSphereState('idle');
    setLiveStatusMsg('Voice session ended.');
  };

  const toggleMic = async () => {
    if (!roomRef.current) return;
    const nextMuted = !isMicMuted;
    await roomRef.current.localParticipant.setMicrophoneEnabled(!nextMuted);
    setIsMicMuted(nextMuted);
  };

  const handleOrderSettled = useCallback(
    (updated: CafeOrderData) => {
      setActiveOrder(updated);
      void refreshMenuAndOrders();
      if (islMode) {
        setIslState((prev) => ({
          ...prev,
          phase: 'complete',
          status: 'confirmed',
          headline: `CONFIRMED · ${updated.token_display}`,
          subtext: `Order ${updated.order_id} paid! Show token at counter.`,
        }));
        speakConfirm(`Order confirmed! Your pickup number is ${updated.token_display}.`);
      } else if (roomRef.current && roomRef.current.state === 'connected') {
        roomRef.current.localParticipant
          .publishData(
            new TextEncoder().encode(JSON.stringify({ action: 'EXTERNAL_PAYMENT_SETTLED', order: updated })),
            { reliable: true }
          )
          .catch(() => {});
      }
    },
    [islMode, refreshMenuAndOrders, speakConfirm]
  );

  // Quick Order helper (click menu item or type natural order like "2 Signature Filter Coffee, 1 Classic pancake")
  const submitQuickNaturalOrder = async (e?: React.FormEvent, singleItem?: MenuItemDef) => {
    if (e) e.preventDefault();
    setIsPlacingQuick(true);
    try {
      let itemsPayload: Array<{ name: string; quantity: number }> = [];
      if (singleItem) {
        if (activeOrder && activeOrder.state === 'AWAITING_PAYMENT') {
          const modResp = await fetch(`/api/orders/${activeOrder.order_id}/modify`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'add', item_name: singleItem.name, quantity: 1 }),
          });
          if (modResp.ok) {
            const modData = await modResp.json();
            soundscape.playConfirmChime();
            setActiveOrder(modData.order);
            void refreshMenuAndOrders();
            return;
          }
        }
        itemsPayload = [{ name: singleItem.name, quantity: 1 }];
      } else {
        const parts = quickInput
          .split(/,|and|\+/i)
          .map((s) => s.trim())
          .filter(Boolean);
        for (const p of parts) {
          const m = p.match(/^(\d+)\s*(?:x|cups?|plates?)?\s*(.+)$/i);
          if (m) itemsPayload.push({ quantity: parseInt(m[1], 10), name: m[2].trim() });
          else itemsPayload.push({ quantity: 1, name: p });
        }
      }
      if (!itemsPayload.length) return;

      const resp = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: itemsPayload,
          customer_name: 'Cafe Guest',
          source_channel: 'VOICE',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.detail || 'Could not match menu item');
      soundscape.playConfirmChime();
      setActiveOrder(data.order);
      setQuickInput('');
      setLiveStatusMsg(`Created ${data.order.order_id} · ${data.order.token_display}`);
      void refreshMenuAndOrders();
    } catch (err: unknown) {
      setLiveStatusMsg(err instanceof Error ? err.message : 'Order error');
    } finally {
      setIsPlacingQuick(false);
    }
  };

  // ============================================================================
  // ISL ACCESSIBLE MENU FLOW: Show -> Count -> 👍 -> Payment -> Order
  // ============================================================================
  const openIslVisionMode = async () => {
    setIslMode(true);
    setIslCameraError(null);
    islPendingItemRef.current = null;
    setIslState({
      phase: 'detect_item',
      headline: 'STEP 1 · SHOW YOUR MENU CARD',
      subtext: 'Point at a drink/bite on OUR MENU card · or tap OUR MENU (#1–12)',
      status: 'waiting',
      items: [],
    });

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      setIslStream(stream);
      setIslCameraReady(true);
    } catch {
      setIslCameraReady(false);
      setIslCameraError('Camera permission unavailable — Touch & Menu Fallback active.');
    }

    if (roomRef.current && roomRef.current.state === 'connected') {
      roomRef.current.localParticipant
        .publishData(new TextEncoder().encode(JSON.stringify({ action: 'SET_ISL_MODE', enabled: true })), {
          reliable: true,
        })
        .catch(() => {});
      speakConfirm('Show your menu card on camera and point to your coffee.');
    } else {
      // Auto-connect Gemini Multimodal Live session so ISL speaks with real Gemini Live native audio!
      await startVoiceBarista(true);
    }
  };

  const closeIslVisionMode = () => {
    setIslMode(false);
    if (islStream) {
      islStream.getTracks().forEach((t) => t.stop());
      setIslStream(null);
    }
    setIslCameraReady(false);
  };

  const createIslOrderFromBasket = async (basket: IslBasketEntry[]) => {
    try {
      const resp = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: basket.map((b) => ({
            name: b.name,
            menu_number: b.menu_number,
            quantity: b.quantity,
          })),
          customer_name: 'Accessible Guest',
          source_channel: 'ISL_VISION',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.detail || 'Order failed');
      soundscape.playConfirmChime();
      setActiveOrder(data.order);
      void refreshMenuAndOrders();
      setIslState((prev) => ({
        ...prev,
        phase: 'verify_payment',
        status: 'payment',
        headline: `STEP 4 · SCAN QR OR TAP PAY`,
        subtext: `${data.order.token_display} · ₹${data.order.grand_total.toFixed(2)}`,
      }));
      speakConfirm(
        `Order ready with ${data.order.token_display}. Scan the QR code or tap confirm to pay.`
      );
    } catch (err: unknown) {
      setIslState((prev) => ({
        ...prev,
        subtext: err instanceof Error ? err.message : 'Could not create order',
      }));
    }
  };

  const handleIslThumbsUp = async () => {
    const cur = islStateRef.current;
    const pending = islPendingItemRef.current;

    // Confirm pending item -> move to confirm_basket
    if (pending && (cur.phase === 'get_quantity' || cur.phase === 'confirm_item')) {
      soundscape.playConfirmChime();
      const merged = [...cur.items];
      const existingIdx = merged.findIndex(
        (x) => x.name.toLowerCase() === pending.name.toLowerCase()
      );
      if (existingIdx >= 0) {
        merged[existingIdx] = {
          ...merged[existingIdx],
          quantity: merged[existingIdx].quantity + pending.quantity,
        };
      } else {
        merged.push({
          name: pending.name,
          menu_number: pending.menu_number,
          quantity: pending.quantity,
          unit_price: pending.unit_price,
        });
      }
      islPendingItemRef.current = null;
      islThumbsCooldownRef.current = Date.now() + 2400;
      islAwaitThumbReleaseRef.current = true;

      setIslState({
        phase: 'confirm_basket',
        status: 'confirmed',
        items: merged,
        headline: `ADDED ${pending.quantity}× ${pending.name.toUpperCase()}`,
        subtext: 'Point to another item on OUR MENU to add more · OR show 👍 again to Pay & Order!',
      });
      speakConfirm(`Added ${pending.quantity} ${pending.name}. Show another item, or thumbs up to pay.`);
      return;
    }

    // Confirm entire basket -> Step 4 Payment!
    if (cur.phase === 'confirm_basket' && cur.items.length > 0) {
      await createIslOrderFromBasket(cur.items);
    }
  };

  const handleIslGestureFallback = (gesture: 'thumbs_up' | 'thumbs_down') => {
    if (gesture === 'thumbs_up') {
      void handleIslThumbsUp();
      return;
    }
    soundscape.playNegativeDeclinedSound();
    const hadPending = Boolean(islPendingItemRef.current);
    islPendingItemRef.current = null;
    setIslState((prev) => {
      const keepBasket = hadPending && prev.items.length > 0;
      return {
        phase: keepBasket ? 'confirm_basket' : 'detect_item',
        status: 'rejected',
        items: keepBasket ? prev.items : [],
        headline: keepBasket ? 'ITEM CANCELLED · 👍 TO PAY OR SHOW NEXT' : 'CLEARED · SHOW MENU CARD',
        subtext: keepBasket
          ? `${prev.items.length} item(s) still in basket`
          : 'Point at an item on OUR MENU card',
      };
    });
    speakConfirm(hadPending ? 'Cancelled item.' : 'Basket cleared. Show menu card.');
  };

  const handleSelectMenuItemForIsl = (item: MenuItemDef) => {
    islPendingItemRef.current = {
      name: item.name,
      menu_number: item.menu_number,
      quantity: 1,
      unit_price: item.price,
    };
    soundscape.playConfirmChime();
    setIslState((prev) => ({
      ...prev,
      phase: 'get_quantity',
      status: 'awaiting_gesture',
      headline: `${item.name.toUpperCase()} — HOW MANY? SHOW FINGERS`,
      subtext: 'Step 2 (Count): Hold 1–10 fingers for quantity · or 👍 for 1',
    }));
    speakConfirm(`${item.name}. How many? Show fingers one to ten.`);
  };

  const handleSetIslQuantityManual = (qty: number) => {
    if (!islPendingItemRef.current) return;
    islPendingItemRef.current = { ...islPendingItemRef.current, quantity: qty };
    soundscape.playConfirmChime();
    const nm = islPendingItemRef.current.name;
    setIslState((prev) => ({
      ...prev,
      phase: 'confirm_item',
      status: 'awaiting_gesture',
      headline: `${qty} × ${nm.toUpperCase()} — SHOW 👍 TO CONFIRM`,
      subtext: 'Step 3: Show 👍 Thumbs Up to add · 👎 Thumbs Down to cancel',
    }));
    speakConfirm(`${qty} ${nm}. Thumbs up to confirm.`);
  };

  const handleIslScanFrame = async (snapshotDataUrl: string) => {
    const cur = islStateRef.current;
    if (cur.phase === 'verify_payment' || cur.phase === 'complete') return;

    const customKey =
      typeof window !== 'undefined' ? (sessionStorage.getItem('nexus_cafe_gemini_key') || '').trim() : '';

    const resp = await fetch('/api/v1/voice/isl-vision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image_base64: snapshotDataUrl,
        current_stage: cur.phase,
        pending_item: islPendingItemRef.current?.name || '',
        basket_items: cur.items,
        custom_gemini_api_key: customKey || undefined,
      }),
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      setIslState((prev) => ({
        ...prev,
        subtext: err?.detail || `Vision scan status ${resp.status}`,
      }));
      return;
    }

    const res = await resp.json();
    const latest = islStateRef.current;
    if (latest.phase !== cur.phase) return;

    const dtype = String(res.detected_type || 'none');
    if (dtype !== 'thumbs_up') {
      islAwaitThumbReleaseRef.current = false;
    }

    if (dtype === 'none') return;

    if (dtype === 'thumbs_up') {
      if (islAwaitThumbReleaseRef.current || Date.now() < islThumbsCooldownRef.current) return;
      await handleIslThumbsUp();
      return;
    }

    if (dtype === 'thumbs_down') {
      handleIslGestureFallback('thumbs_down');
      return;
    }

    if (dtype === 'menu_card') {
      setIslState((prev) => ({
        ...prev,
        headline: 'OUR MENU DETECTED · POINT AT YOUR DRINK!',
        subtext: 'Point your finger at the item name on the card · or open OUR MENU (#1–12) top-right',
      }));
      speakConfirm('Menu card seen! Point your finger at the drink you want.');
      return;
    }

    if (dtype === 'menu_item' && res.item_name) {
      islPendingItemRef.current = {
        name: res.item_name,
        menu_number: res.menu_number || undefined,
        quantity: 1,
        unit_price: res.unit_price || undefined,
      };
      soundscape.playConfirmChime();
      setIslState((prev) => ({
        ...prev,
        phase: 'get_quantity',
        status: 'awaiting_gesture',
        headline: `${String(res.item_name).toUpperCase()} — SHOW FINGERS (1–10)`,
        subtext: 'Step 2 (Count): Hold up 1–10 fingers for cups/plates · or 👍 for 1',
      }));
      speakConfirm(`${res.item_name} matched! Show fingers for quantity.`);
      return;
    }

    if (dtype === 'fingers' && res.finger_count && islPendingItemRef.current) {
      const qty = Math.max(1, Math.min(10, Number(res.finger_count)));
      handleSetIslQuantityManual(qty);
    }
  };

  const handleIslInstantPay = async () => {
    if (!activeOrder) return;
    const resp = await fetch(`/api/orders/${activeOrder.order_id}/settle-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payment_method: 'isl_express_pay', instant: true }),
    });
    if (resp.ok) {
      const data = await resp.json();
      soundscape.playSuccessFanfare();
      handleOrderSettled(data.order);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#030712] text-white flex flex-col overflow-hidden">
      {/* Hidden WebRTC Audio Mount */}
      <div ref={audioContainerRef} className="hidden" />

      {/* Ambient NEXUS Aurora Glows */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 -left-24 w-[480px] h-[480px] rounded-full bg-cyan-500/15 blur-[130px]" />
        <div className="absolute top-1/3 -right-24 w-[460px] h-[460px] rounded-full bg-fuchsia-500/15 blur-[130px]" />
        <div className="absolute -bottom-32 left-1/3 w-[420px] h-[420px] rounded-full bg-emerald-500/10 blur-[120px]" />
      </div>

      {/* Top NEXUS Cafe Header + Live Sequence Token Ticker */}
      <header className="relative z-20 px-4 sm:px-8 py-4 border-b border-white/10 bg-[#050b18]/80 backdrop-blur-xl flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-cyan-400 via-indigo-500 to-fuchsia-500 flex items-center justify-center shadow-lg shadow-cyan-500/25">
            <Coffee className="w-5 h-5 text-slate-950" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-black text-base sm:text-lg tracking-tight text-white">
                COFY NEXUS · ARTISAN CAFE
              </span>
              <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/40 text-[10px] font-mono font-bold text-cyan-200">
                Self-Hosted LiveKit
              </span>
            </div>
            <p className="text-[11px] font-mono text-slate-400">
              Conversational Voice Barista + Accessible ISL Menu Card Ordering
            </p>
          </div>
        </div>

        {/* Live Barista Sequence Queue Pills + Settings */}
        <div className="flex items-center gap-2.5">
          {recentOrders.length > 0 && (
            <div className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-2xl bg-white/[0.04] border border-white/10">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mr-1">
                Recent Tokens:
              </span>
              {recentOrders.slice(0, 4).map((o) => (
                <button
                  key={o.order_id}
                  type="button"
                  onClick={() => setActiveOrder(o)}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono font-extrabold border transition cursor-pointer ${
                    o.payment_status.includes('PAID')
                      ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                      : 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  }`}
                >
                  {o.token_short}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => void openIslVisionMode()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-gradient-to-r from-cyan-500 to-indigo-600 hover:brightness-110 text-white font-extrabold text-xs tracking-wide shadow-lg shadow-cyan-950/50 cursor-pointer"
          >
            <Hand className="w-4 h-4" />
            <span>ISL Menu Vision</span>
          </button>

          <button
            type="button"
            onClick={() => setShowKeyModal(true)}
            className="p-2.5 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-slate-200 cursor-pointer"
            title="Configure Gemini / GCP Keys"
          >
            <KeyRound className="w-4 h-4 text-cyan-300" />
          </button>
        </div>
      </header>

      {/* Main Split-Screen NEXUS Workspace */}
      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN (5 cols): Conversational Voice Barista Orb + Accessible Controls */}
        <section className="lg:col-span-5 rounded-3xl bg-[#070d1c]/85 border border-white/15 backdrop-blur-2xl p-6 flex flex-col items-center text-center shadow-[0_24px_60px_rgba(0,0,0,0.65)] space-y-5">
          <div className="w-full flex items-center justify-between text-[11px] font-mono">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/15 text-slate-300">
              <Radio
                className={`w-3 h-3 ${
                  capabilities.livekitServerOnline ? 'text-emerald-400' : 'text-amber-400'
                }`}
              />
              <span>
                {capabilities.livekitServerOnline ? 'LiveKit Local SFU Online' : 'LiveKit Local Ready'}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-fuchsia-500/15 border border-fuchsia-400/35 text-fuchsia-200">
              <Volume2 className="w-3 h-3" />
              <span>AI Barista · Puck</span>
            </span>
          </div>

          {/* NEXUS 3D Particle Sphere */}
          <div className="py-2">
            <RichParticleSphere state={sphereState} size={236} />
          </div>

          <div className="space-y-1.5 max-w-sm">
            <h1 className="text-xl font-black tracking-tight text-white">
              Conversational Cafe Booking
            </h1>
            <p className="text-xs font-mono text-cyan-200/90 leading-relaxed">{liveStatusMsg}</p>
          </div>

          {/* Primary Voice & Accessibility Buttons */}
          <div className="w-full flex flex-col sm:flex-row items-center justify-center gap-2.5">
            {!isVoiceConnected ? (
              <button
                type="button"
                onClick={() => void startVoiceBarista(false)}
                className="w-full sm:flex-1 py-3.5 px-5 rounded-2xl bg-gradient-to-r from-fuchsia-600 via-indigo-600 to-cyan-500 hover:brightness-110 text-white font-black text-sm flex items-center justify-center gap-2 shadow-xl shadow-indigo-950/60 cursor-pointer"
              >
                <Mic className="w-4 h-4" />
                <span>Start Voice Order</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void toggleMic()}
                  className={`flex-1 py-3 px-4 rounded-2xl font-mono font-bold text-xs border flex items-center justify-center gap-2 cursor-pointer ${
                    isMicMuted
                      ? 'bg-amber-950/70 border-amber-400/60 text-amber-200'
                      : 'bg-emerald-950/70 border-emerald-400/60 text-emerald-100'
                  }`}
                >
                  {isMicMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  <span>{isMicMuted ? 'Unmute Mic' : 'Mic Live'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void stopVoiceBarista()}
                  className="py-3 px-4 rounded-2xl bg-rose-950/75 hover:bg-rose-900 border border-rose-400/60 text-rose-100 font-mono font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <PhoneOff className="w-4 h-4" />
                  <span>End</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => void openIslVisionMode()}
              className="w-full sm:w-auto py-3.5 px-4 rounded-2xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/55 text-cyan-100 font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer"
              title="Disabled / Speech-Impaired Camera Menu Ordering: Show -> Count -> 👍 -> Payment -> Order"
            >
              <Hand className="w-4 h-4 text-cyan-300" />
              <span>Disabled / ISL Mode</span>
            </button>
          </div>

          {/* Quick Text / Instant Order Bar (works anytime even before keys are configured!) */}
          <form onSubmit={(e) => void submitQuickNaturalOrder(e)} className="w-full pt-3 border-t border-white/10">
            <div className="text-[10px] font-mono text-slate-400 text-left mb-1.5 flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-cyan-300" />
              <span>Or type a quick order (e.g. &ldquo;2 Signature Filter Coffee, 1 Classic pancake&rdquo;)</span>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={quickInput}
                onChange={(e) => setQuickInput(e.target.value)}
                placeholder="2 Cappuccino, 1 Garlic toast..."
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-black/55 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
              />
              <button
                type="submit"
                disabled={isPlacingQuick || !quickInput.trim()}
                className="px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-xs flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Order</span>
              </button>
            </div>
          </form>
        </section>

        {/* RIGHT COLUMN (7 cols): Live NEXUS Commercial Order Card OR 'OUR MENU' Board */}
        <section className="lg:col-span-7 space-y-4">
          {activeOrder ? (
            <CafeOrderCard
              order={activeOrder}
              onOrderUpdated={handleOrderSettled}
              onClose={() => setActiveOrder(null)}
            />
          ) : null}

          <OurMenuBoard
            items={menuItems}
            compact={Boolean(activeOrder)}
            onQuickSelect={(item) => void submitQuickNaturalOrder(undefined, item)}
          />
        </section>
      </main>

      {/* Full-Screen Accessible ISL Menu Card Vision Canvas (Show -> Count -> 👍 -> Payment -> Order) */}
      <AnimatePresence>
        {islMode && (
          <IslMenuCanvas
            videoStream={islStream}
            cameraReady={islCameraReady}
            cameraError={islCameraError}
            screenState={islState}
            menuItems={menuItems}
            activeOrder={activeOrder}
            isSpeaking={islSpeaking}
            onScanFrame={handleIslScanFrame}
            onSelectMenuItemManual={handleSelectMenuItemForIsl}
            onSetQuantityManual={handleSetIslQuantityManual}
            onGestureFallback={handleIslGestureFallback}
            onInstantPayOrder={handleIslInstantPay}
            onStartNewOrder={() => {
              islPendingItemRef.current = null;
              setActiveOrder(null);
              setIslState({
                phase: 'detect_item',
                headline: 'STEP 1 · SHOW YOUR MENU CARD',
                subtext: 'Point at an item on OUR MENU card',
                status: 'waiting',
                items: [],
              });
            }}
            onClose={closeIslVisionMode}
          />
        )}
      </AnimatePresence>

      {/* Session Gemini Key Modal (When ready to plug in keys without restarting!) */}
      <AnimatePresence>
        {showKeyModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowKeyModal(false)}
            className="fixed inset-0 z-[95] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.94, y: 10 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.94, y: 10 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-3xl bg-[#070f22] border border-cyan-400/50 p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-black text-white flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-cyan-300" />
                  <span>Gemini / GCP Runtime Settings</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setShowKeyModal(false)}
                  className="p-1.5 rounded-lg bg-white/10 text-slate-300 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Local LiveKit is pre-configured at <code className="text-cyan-300">ws://127.0.0.1:7880</code> (zero LiveKit Cloud needed). You can add <code className="text-cyan-300">GEMINI_API_KEY</code> in <code className="text-cyan-300">.env</code> later, or paste a temporary session key below (stored only in browser sessionStorage).
              </p>
              <input
                type="password"
                value={sessionGeminiKey}
                onChange={(e) => setSessionGeminiKey(e.target.value)}
                placeholder="AIzaSy... (Optional session GEMINI_API_KEY)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-black/60 border border-white/20 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (typeof window !== 'undefined') {
                      sessionStorage.setItem('nexus_cafe_gemini_key', sessionGeminiKey.trim());
                    }
                    setShowKeyModal(false);
                  }}
                  className="px-5 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-black text-xs cursor-pointer"
                >
                  Save for Session
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
