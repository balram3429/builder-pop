'use client';

import React from 'react';
import { Printer, ShieldCheck } from 'lucide-react';
import { CafeOrderData } from '@/lib/types';

export function POSPaperSlip({ order }: { order: CafeOrderData }) {
  const displayDate = order.created_at
    ? new Date(order.created_at).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).toUpperCase()
    : new Date().toLocaleString('en-IN').toUpperCase();

  return (
    <div className="w-full max-w-[330px] mx-auto select-none font-mono text-[11px] leading-tight text-slate-900 drop-shadow-2xl">
      {/* Sawtooth Top Tear Edge */}
      <div className="w-full overflow-hidden leading-none -mb-px">
        <svg className="w-full h-3 text-[#fdfcf7] fill-current block" preserveAspectRatio="none" viewBox="0 0 200 10">
          <path d="M0 10 L5 0 L10 10 L15 0 L20 10 L25 0 L30 10 L35 0 L40 10 L45 0 L50 10 L55 0 L60 10 L65 0 L70 10 L75 0 L80 10 L85 0 L90 10 L95 0 L100 10 L105 0 L110 10 L115 0 L120 10 L125 0 L130 10 L135 0 L140 10 L145 0 L150 10 L155 0 L160 10 L165 0 L170 10 L175 0 L180 10 L185 0 L190 10 L195 0 L200 10 Z" />
        </svg>
      </div>

      <div className="bg-[#fdfcf7] px-4 pt-2 pb-3 shadow-[0_15px_35px_-5px_rgba(0,0,0,0.4)] border-x border-[#e8e4dc] relative overflow-hidden">
        <div className="text-center pb-2 border-b border-dashed border-slate-400 space-y-0.5">
          <div className="text-xs tracking-widest text-slate-500 font-bold">*** NEXUS CAFE POS ***</div>
          <div className="text-sm font-black text-slate-950 uppercase tracking-tight">{order.merchant_name}</div>
          <div className="text-[10px] text-slate-600">{order.merchant_address || 'Counter 01 · Express Brew Bar'}</div>
          <div className="text-[10px] text-slate-500">GSTIN: {order.merchant_gstin || '33AABCN9988E1Z4'}</div>
        </div>

        {/* GIANT CAFE SEQUENCE TOKEN BANNER */}
        <div className="my-2.5 py-2 px-3 rounded-lg border-2 border-slate-900 bg-slate-900 text-white text-center">
          <div className="text-[9px] uppercase tracking-[0.2em] text-amber-300 font-bold">Barista Pickup Sequence</div>
          <div className="text-2xl font-black tracking-wider">{order.token_display}</div>
        </div>

        <div className="py-1.5 border-b border-dashed border-slate-400 space-y-1 text-[10px]">
          <div className="flex justify-between">
            <span className="text-slate-500">ORDER ID:</span>
            <span className="font-bold text-slate-900">{order.order_id}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">INVOICE:</span>
            <span className="font-bold text-slate-900">{order.invoice_id}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">CHANNEL:</span>
            <span className="font-bold text-slate-900">{order.source_channel}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">DATE:</span>
            <span>{displayDate}</span>
          </div>
        </div>

        <div className="py-2 border-b border-dashed border-slate-400 space-y-1.5">
          <div className="flex justify-between text-[9px] font-bold text-slate-500 uppercase">
            <span>ITEM</span>
            <span>QTY × AMT</span>
          </div>
          {order.items.map((it, i) => (
            <div key={i} className="flex justify-between gap-2">
              <span className="font-bold text-slate-900 truncate">{it.name}</span>
              <span className="shrink-0 font-bold">
                {it.quantity} × ₹{it.unit_price} = ₹{it.subtotal}
              </span>
            </div>
          ))}
        </div>

        <div className="py-2 border-b border-dashed border-slate-400 space-y-1">
          <div className="flex justify-between text-slate-600">
            <span>SUBTOTAL</span>
            <span>₹{order.subtotal.toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>CAFE GST ({order.gst_rate}%)</span>
            <span>₹{order.gst_amount.toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-sm font-black text-slate-950 pt-1">
            <span>GRAND TOTAL</span>
            <span>₹{order.grand_total.toFixed(2)}</span>
          </div>
        </div>

        <div className="pt-2 text-center space-y-1.5">
          <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-700 bg-emerald-50 text-emerald-800 font-bold text-[10px]">
            <ShieldCheck className="w-3 h-3" />
            <span>{order.payment_status}</span>
          </div>
          {order.signed_receipt && (
            <div className="text-[9px] text-slate-500">AUDIT HASH: {order.signed_receipt}</div>
          )}
          <button
            type="button"
            onClick={() => typeof window !== 'undefined' && window.print()}
            className="mt-1 inline-flex items-center gap-1 px-3 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-bold cursor-pointer"
          >
            <Printer className="w-3 h-3" />
            <span>Print Token Slip</span>
          </button>
        </div>
      </div>

      {/* Sawtooth Bottom Tear Edge */}
      <div className="w-full overflow-hidden leading-none -mt-px rotate-180">
        <svg className="w-full h-3 text-[#fdfcf7] fill-current block" preserveAspectRatio="none" viewBox="0 0 200 10">
          <path d="M0 10 L5 0 L10 10 L15 0 L20 10 L25 0 L30 10 L35 0 L40 10 L45 0 L50 10 L55 0 L60 10 L65 0 L70 10 L75 0 L80 10 L85 0 L90 10 L95 0 L100 10 L105 0 L110 10 L115 0 L120 10 L125 0 L130 10 L135 0 L140 10 L145 0 L150 10 L155 0 L160 10 L165 0 L170 10 L175 0 L180 10 L185 0 L190 10 L195 0 L200 10 Z" />
        </svg>
      </div>
    </div>
  );
}
