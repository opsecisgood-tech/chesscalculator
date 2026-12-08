/** Tiny synthesized board sounds (no audio files to download). */
let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function knock(c: AudioContext, at: number, freq: number, gain: number) {
  const len = 0.07;
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * len), c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 4);
  const src = c.createBufferSource();
  src.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = freq;
  bp.Q.value = 2.2;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  src.connect(bp).connect(g).connect(c.destination);
  src.start(at);

  const osc = c.createOscillator();
  osc.frequency.setValueAtTime(freq / 9, at);
  osc.frequency.exponentialRampToValueAtTime(freq / 16, at + 0.06);
  const og = c.createGain();
  og.gain.setValueAtTime(gain * 0.6, at);
  og.gain.exponentialRampToValueAtTime(0.0001, at + 0.08);
  osc.connect(og).connect(c.destination);
  osc.start(at);
  osc.stop(at + 0.09);
}

export type SoundKind = 'move' | 'capture' | 'check' | 'end';

export function playSound(kind: SoundKind) {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.005;
  switch (kind) {
    case 'move':
      knock(c, t, 1500, 0.5);
      break;
    case 'capture':
      knock(c, t, 1100, 0.7);
      knock(c, t + 0.045, 1700, 0.35);
      break;
    case 'check':
      knock(c, t, 2300, 0.55);
      knock(c, t + 0.06, 2300, 0.3);
      break;
    case 'end':
      knock(c, t, 900, 0.6);
      knock(c, t + 0.09, 1200, 0.45);
      knock(c, t + 0.18, 1600, 0.35);
      break;
  }
}
