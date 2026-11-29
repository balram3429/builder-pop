'use client';

import React from 'react';
import { Coffee, Plus } from 'lucide-react';
import { MenuItemDef } from '@/lib/types';

const CATEGORY_RIBBONS: Record<string, string> = {
  'HOT BREW': 'bg-gradient-to-r from-red-700 via-red-600 to-rose-600 text-white',
  'COLD BREW': 'bg-gradient-to-r from-blue-800 via-blue-600 to-sky-600 text-white',
  SANDWICH: 'bg-gradient-to-r from-red-600 via-amber-500 to-emerald-600 text-white',
  PANCAKE: 'bg-gradient-to-r from-amber-500 via-yellow-500 to-amber-500 text-slate-950',
  'SHAREABLE BITES': 'bg-gradient-to-r from-emerald-800 via-emerald-700 to-teal-700 text-white',
};

const CATEGORY_ORDER = ['HOT BREW', 'COLD BREW', 'SANDWICH', 'PANCAKE', 'SHAREABLE BITES'];

interface OurMenuBoardProps {
  items: MenuItemDef[];
  onQuickSelect?: (item: MenuItemDef) => void;
  compact?: boolean;
}

export function OurMenuBoard({ items, onQuickSelect, compact = false }: OurMenuBoardProps) {
  const grouped: Record<string, MenuItemDef[]> = {};
  for (const item of items) {
    if (!grouped[item.category]) grouped[item.category] = [];
    grouped[item.category].push(item);
  }

  return (
    <div className="w-full rounded-3xl bg-[#070d1c]/90 border border-white/15 backdrop-blur-2xl shadow-[0_24px_60px_rgba(0,0,0,0.65)] overflow-hidden">
      {/* Header styled after uploaded 'OUR MENU' card */}
      <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between bg-gradient-to-r from-cyan-500/10 via-fuchsia-500/10 to-amber-500/10">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-rose-500 via-amber-400 to-emerald-500 flex items-center justify-center shadow-lg">
            <Coffee className="w-5 h-5 text-slate-950" />
          </div>
          <div>
            <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-300 font-extrabold">
              NEXUS Artisan Cafe
            </div>
            <h2 className="text-xl font-black tracking-widest bg-gradient-to-r from-sky-300 via-rose-300 to-amber-200 bg-clip-text text-transparent">
              OUR MENU
            </h2>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/15 text-[10px] font-mono text-slate-300">
          Speak or Show Card
        </span>
      </div>

      <div className={compact ? 'p-3 space-y-2.5 max-h-[58vh] overflow-y-auto' : 'p-4 space-y-3.5'}>
        {CATEGORY_ORDER.filter((cat) => grouped[cat]?.length).map((cat) => (
          <div key={cat} className="space-y-1.5">
            <div
              className={`px-3 py-1 rounded-lg text-center text-[11px] font-extrabold tracking-[0.2em] uppercase shadow ${
                CATEGORY_RIBBONS[cat] || 'bg-white/15 text-white'
              }`}
            >
              {cat}
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              {grouped[cat].map((item) => (
                <div
                  key={item.sku}
                  onClick={() => onQuickSelect?.(item)}
                  className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 transition ${
                    onQuickSelect ? 'hover:bg-cyan-500/15 hover:border-cyan-400/50 cursor-pointer' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-5 h-5 rounded-md bg-white/10 border border-white/15 text-[10px] font-mono font-extrabold text-cyan-200 flex items-center justify-center shrink-0">
                      {item.menu_number}
                    </span>
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        item.veg ? 'bg-emerald-400' : 'bg-rose-500'
                      }`}
                      title={item.veg ? 'Veg' : 'Non-Veg'}
                    />
                    <span className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
                      {item.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-mono font-bold text-emerald-300">₹{item.price}</span>
                    {onQuickSelect && (
                      <span className="opacity-70 group-hover:opacity-100 w-6 h-6 rounded-lg bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 flex items-center justify-center">
                        <Plus className="w-3.5 h-3.5" />
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
