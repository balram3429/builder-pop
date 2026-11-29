// Lightweight Web Audio API synthesized NEXUS UI soundscape

function playTone(freq: number, durationSec: number, type: OscillatorType = 'sine', gainPeak = 0.08, delaySec = 0) {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime + delaySec);
    gain.gain.setValueAtTime(0.0001, ctx.currentTime + delaySec);
    gain.gain.exponentialRampToValueAtTime(gainPeak, ctx.currentTime + delaySec + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delaySec + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + delaySec);
    osc.stop(ctx.currentTime + delaySec + durationSec + 0.03);
    setTimeout(() => ctx.close().catch(() => {}), (delaySec + durationSec + 0.15) * 1000);
  } catch {}
}

export const soundscape = {
  playConfirmChime() {
    playTone(587.33, 0.14, 'sine', 0.07, 0);
    playTone(880.0, 0.22, 'sine', 0.08, 0.09);
  },
  playSuccessFanfare() {
    playTone(523.25, 0.14, 'triangle', 0.08, 0);
    playTone(659.25, 0.14, 'triangle', 0.08, 0.1);
    playTone(783.99, 0.16, 'triangle', 0.09, 0.2);
    playTone(1046.5, 0.34, 'sine', 0.1, 0.32);
  },
  playNegativeDeclinedSound() {
    playTone(329.63, 0.15, 'sawtooth', 0.05, 0);
    playTone(246.94, 0.24, 'sawtooth', 0.05, 0.11);
  },
};
