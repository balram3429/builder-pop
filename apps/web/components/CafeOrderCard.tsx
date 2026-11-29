'use client';

import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { QRCodeSVG } from 'qrcode.react';
import {
  CheckCircle2,
  CreditCard,
  Hash,
  Loader2,
  QrCode,
  Receipt,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import { CafeOrderData, getMobileAccessibleUrl } from '@/lib/types';
import { soundscape } from '@/lib/soundscape';
import { POSPaperSlip } from '@/components/POSPaperSlip';

interface CafeOrderCardProps {
  order: CafeOrderData;
  onOrderUpdated: (updated: CafeOrderData) => void;
  onClose?: () => void;
}

export function CafeOrderCard({ order, onOrderUpdated, onClose }: CafeOrderCardProps) {
  const isPaid =
    order.state === 'PAYMENT_SETTLED' ||
    order.state === 'COMPLETED' ||
    order.payment_status.toUpperCase().includes('PAID');

  const [otpInput, setOtpInput] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showReceiptModal, setShowReceiptModal] = useState(false);

  // Poll payment status while unpaid so Mobile QR scan settles live on desktop!
  useEffect(() => {
    if (isPaid || !order.order_id) return;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const resp = await fetch(`/api/orders/${order.order_id}/status`);
        if (!resp.ok || !active) return;
        const data = await resp.json();
        if (data.paid && data.order && active) {
          clearInterval(timer);
          soundscape.playSuccessFanfare();
          onOrderUpdated(data.order);
        }
      } catch {}
    }, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isPaid, order.order_id, onOrderUpdated]);

  async function settleOrder(instant: boolean) {
    setPayError(null);
    if (!instant && otpInput.trim().length < 4) {
      setPayError('Enter the 4-digit OTP (or click Instant Pay).');
      return;
    }
    setIsSubmitting(true);
    try {
      const resp = await fetch(`/api/orders/${order.order_id}/settle-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payment_method: instant ? 'express_qr_tap' : '2fa_otp',
          otp_code: instant ? undefined : otpInput.trim(),
          instant,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.detail || 'Payment verification failed');
      }
      soundscape.playSuccessFanfare();
      onOrderUpdated(data.order);
    } catch (err: unknown) {
      setPayError(err instanceof Error ? err.message : 'Payment error');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <motion.div
        key={order.order_id}
        initial={{ opacity: 0, y: 14, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        className={`w-full rounded-3xl backdrop-blur-2xl border-2 p-5 sm:p-6 shadow-[0_25px_70px_rgba(0,0,0,0.75)] transition-all ${
          isPaid
            ? 'bg-[#041814]/90 border-emerald-400/75 shadow-emerald-950/40'
            : 'bg-[#060d1f]/92 border-cyan-400/65 shadow-cyan-950/40'
        }`}
      >
        {/* Top NEXUS Order Header + Sequence Token Badge */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-white/10">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-extrabold uppercase tracking-wider border ${
                  isPaid
                    ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                    : 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                }`}
              >
                {isPaid ? <CheckCircle2 className="w-3 h-3" /> : <Sparkles className="w-3 h-3" />}
                <span>{isPaid ? 'CONFIRMED COMMERCIAL ORDER' : 'AWAITING PAYMENT'}</span>
              </span>
              <span className="px-2 py-0.5 rounded-full bg-white/[0.07] border border-white/15 text-[10px] font-mono text-cyan-200">
                {order.source_channel}
              </span>
            </div>
            <h3 className="text-lg sm:text-xl font-black text-white tracking-tight">
              {order.merchant_name}
            </h3>
            <p className="text-xs font-mono text-slate-400">
              Order ID: <span className="text-slate-200 font-bold">{order.order_id}</span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            {/* Prominent Pickup Sequence Number Pill */}
            <div className="px-3.5 py-2 rounded-2xl bg-gradient-to-br from-cyan-500/25 to-violet-500/25 border border-cyan-300/60 text-right shadow-lg">
              <div className="text-[9px] font-mono uppercase tracking-[0.16em] text-cyan-200 flex items-center justify-end gap-1">
                <Hash className="w-2.5 h-2.5" />
                <span>Sequence</span>
              </div>
              <div className="text-xl sm:text-2xl font-black font-mono text-white leading-none mt-0.5">
                {order.token_short}
              </div>
            </div>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 cursor-pointer"
                title="Back to Menu"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Itemized Cafe Lines */}
        <div className="py-4 space-y-2 border-b border-white/10">
          {order.items.map((it) => (
            <motion.div
              key={it.sku}
              layout
              className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    it.veg ? 'bg-emerald-400' : 'bg-rose-500'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white truncate">{it.name}</div>
                  <div className="text-[11px] font-mono text-slate-400">
                    ₹{it.unit_price} × {it.quantity}
                  </div>
                </div>
              </div>
              <span className="font-mono font-extrabold text-sm text-emerald-300 shrink-0">
                ₹{it.subtotal.toFixed(0)}
              </span>
            </motion.div>
          ))}
        </div>

        {/* Subtotal + GST + Grand Total */}
        <div className="py-3.5 space-y-1.5 border-b border-white/10 text-xs font-mono">
          <div className="flex justify-between text-slate-400">
            <span>Items Subtotal</span>
            <span>₹{order.subtotal.toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-slate-400">
            <span>Cafe GST ({order.gst_rate}%)</span>
            <span>₹{order.gst_amount.toFixed(2)}</span>
          </div>
          <div className="flex justify-between items-center text-base sm:text-lg font-black text-white pt-1">
            <span>Grand Total</span>
            <span className="text-emerald-300">₹{order.grand_total.toFixed(2)}</span>
          </div>
        </div>

        {/* Payment OR Confirmed Sequence Token Stage */}
        {!isPaid ? (
          <div className="pt-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              {/* Mobile Scan-to-Pay QR */}
              <div className="flex flex-col items-center p-3.5 rounded-2xl bg-black/40 border border-cyan-400/35 text-center space-y-2">
                <div className="inline-flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-cyan-200">
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Scan Mobile QR to Pay</span>
                </div>
                <div className="p-2.5 bg-white rounded-xl shadow-[0_0_24px_rgba(34,211,238,0.28)]">
                  <QRCodeSVG
                    value={getMobileAccessibleUrl(`/pay/${order.order_id}`)}
                    size={132}
                    bgColor="#ffffff"
                    fgColor="#060c1f"
                  />
                </div>
                <div className="text-[10px] font-mono text-slate-400 flex items-center gap-1">
                  <Smartphone className="w-3 h-3 text-cyan-300" />
                  <span>Auto-confirms on scan</span>
                </div>
              </div>

              {/* Express Pay + 4-Digit OTP */}
              <div className="space-y-3">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => settleOrder(true)}
                  className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:brightness-110 text-slate-950 font-black text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/50 transition cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
                  <span>Pay ₹{order.grand_total.toFixed(0)} Now (Sandbox)</span>
                </button>

                <div className="p-3 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2">
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-300">
                    <span>Or verify 4-digit OTP</span>
                    {order.demo_otp_hint && (
                      <span className="text-cyan-300 font-bold">Demo OTP: {order.demo_otp_hint}</span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={4}
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="1234"
                      className="w-full px-3 py-2 rounded-xl bg-black/60 border border-white/20 font-mono text-sm text-center tracking-[0.3em] text-white focus:outline-none focus:border-cyan-400"
                    />
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => settleOrder(false)}
                      className="px-4 py-2 rounded-xl bg-cyan-500/25 hover:bg-cyan-500/35 border border-cyan-400/50 text-cyan-100 font-mono font-bold text-xs shrink-0 cursor-pointer"
                    >
                      Verify
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {payError && (
              <div className="px-3.5 py-2 rounded-xl bg-rose-950/70 border border-rose-400/50 text-xs text-rose-200 font-mono">
                {payError}
              </div>
            )}
          </div>
        ) : (
          <div className="pt-4 space-y-3">
            <div className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-400/50 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-mono font-extrabold uppercase tracking-[0.18em] text-emerald-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{order.payment_status} · Sent to Barista</span>
                </div>
                <div className="text-2xl sm:text-3xl font-black text-white mt-0.5">
                  {order.token_display}
                </div>
                <div className="text-[11px] font-mono text-slate-300">
                  Receipt: {order.signed_receipt} · Invoice: {order.invoice_id}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowReceiptModal(true)}
                className="px-4 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Receipt className="w-4 h-4" />
                <span>Thermal Token Slip</span>
              </button>
            </div>
          </div>
        )}
      </motion.div>

      {/* Printable NEXUS Thermal POS Slip Modal */}
      <AnimatePresence>
        {showReceiptModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowReceiptModal(false)}
            className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.92, y: 12 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.92, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="relative"
            >
              <button
                type="button"
                onClick={() => setShowReceiptModal(false)}
                className="absolute -top-3 -right-3 z-10 p-2 rounded-full bg-slate-900 border border-white/25 text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <POSPaperSlip order={order} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
