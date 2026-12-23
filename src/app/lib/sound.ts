// Synthesized sound for the constructs — Web Audio only, no audio files.
// Each construct gets a looping hum with its own character, plus one-shots:
// a whoosh when a construct is summoned, a thud on the hammer's impact and
// tiny clinks from the chain. Browsers only let audio start after a user
// gesture, so the context is created lazily and unlock() is wired to the
// first pointer-down on the page.

import type { ConstructType } from "./constructs";

const MASTER = 0.22;   // overall loudness: an ambient layer, not a soundtrack
const FADE_S = 0.18;   // hum crossfade, roughly the construct morph time

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let muted = false;
let hum: { type: ConstructType; gain: GainNode; cleanup: () => void } | null = null;

function context(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const w = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const AC = w.AudioContext ?? w.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER;
    master.connect(ctx.destination);
    // A hidden tab kept humming — the loops run off the audio clock, not rAF.
    // Suspend the whole context while hidden; resume (respecting the mute
    // state, which lives in the master gain) when the tab comes back.
    document.addEventListener("visibilitychange", () => {
      if (!ctx) return;
      if (document.hidden) void ctx.suspend().catch(() => {});
      else void ctx.resume().catch(() => {});
    });
  }
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  return ctx;
}

/** Call from a user gesture (click/tap) so the browser lets the context run. */
export function unlock() {
  context();
}

export function isMuted() {
  return muted;
}

export function setMuted(m: boolean) {
  muted = m;
  if (ctx && master) {
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(m ? 0 : MASTER, ctx.currentTime, 0.05);
  }
}

// One second of white noise, shared by every noise-based voice
function noise(c: AudioContext): AudioBuffer {
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

type Stop = () => void;

function osc(c: AudioContext, type: OscillatorType, freq: number, out: AudioNode, level: number): Stop {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const g = c.createGain();
  g.gain.value = level;
  o.connect(g).connect(out);
  o.start();
  return () => { o.stop(); o.disconnect(); g.disconnect(); };
}

// A slow oscillator added onto any AudioParam (tremolo, filter sweeps, ...)
function wobble(c: AudioContext, param: AudioParam, freq: number, depth: number): Stop {
  const l = c.createOscillator();
  l.frequency.value = freq;
  const g = c.createGain();
  g.gain.value = depth;
  l.connect(g).connect(param);
  l.start();
  return () => { l.stop(); l.disconnect(); g.disconnect(); };
}

function noiseLoop(
  c: AudioContext, out: AudioNode, level: number,
  filterType: BiquadFilterType, filterFreq: number, q = 1,
): { stop: Stop; filter: BiquadFilterNode } {
  const src = c.createBufferSource();
  src.buffer = noise(c);
  src.loop = true;
  const f = c.createBiquadFilter();
  f.type = filterType;
  f.frequency.value = filterFreq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.value = level;
  src.connect(f).connect(g).connect(out);
  src.start();
  return { stop: () => { src.stop(); src.disconnect(); f.disconnect(); g.disconnect(); }, filter: f };
}

// The hum recipes. Each wires its voices into `out` and returns a cleanup.
function makeHum(c: AudioContext, type: ConstructType, out: GainNode): Stop {
  const stops: Stop[] = [];
  switch (type) {
    case "shield": {   // a soft pad that slowly breathes
      stops.push(osc(c, "sine", 110, out, 0.5));
      stops.push(osc(c, "sine", 221.5, out, 0.15));   // just off the octave: gentle shimmer
      stops.push(wobble(c, out.gain, 0.8, 0.12));
      break;
    }
    case "beam": {     // a bright buzz with crackling noise riding on top
      stops.push(osc(c, "sawtooth", 65, out, 0.25));
      const crackle = noiseLoop(c, out, 0.3, "bandpass", 2400, 8);
      stops.push(crackle.stop);
      stops.push(wobble(c, crackle.filter.frequency, 13, 900));   // jittering band = crackle
      break;
    }
    case "orb": {      // two close tones beating against each other like a pulse
      stops.push(osc(c, "sine", 90, out, 0.45));
      stops.push(osc(c, "sine", 93, out, 0.45));      // 3 Hz beat
      stops.push(osc(c, "triangle", 272, out, 0.08));
      break;
    }
    case "sand": {     // wind: low-passed noise, the cutoff slowly swept
      const wind = noiseLoop(c, out, 0.55, "lowpass", 400, 0.7);
      stops.push(wind.stop);
      stops.push(wobble(c, wind.filter.frequency, 0.3, 220));
      break;
    }
    case "hammer": {   // heavy presence between the impacts, surging at the swing rate
      stops.push(osc(c, "square", 55, out, 0.18));
      stops.push(osc(c, "sine", 110, out, 0.2));
      stops.push(wobble(c, out.gain, 1 / 1.6, 0.1));  // matches SWING_PERIOD in Hammer.tsx
      break;
    }
    case "wall": {     // a deep, steady foundation
      stops.push(osc(c, "sine", 60, out, 0.5));
      stops.push(osc(c, "triangle", 120.7, out, 0.12));
      break;
    }
    case "chain": {    // metallic shimmer + an occasional clink of the links
      stops.push(osc(c, "triangle", 160, out, 0.1));
      stops.push(osc(c, "triangle", 403, out, 0.05));
      const id = setInterval(() => clink(0.3 + Math.random() * 0.4), 900);
      stops.push(() => clearInterval(id));
      break;
    }
  }
  return () => stops.forEach((s) => s());
}

/** Crossfade the looping hum to the given construct ("none" fades to silence). */
export function setConstructSound(type: ConstructType) {
  if (hum?.type === type || (!hum && type === "none")) return;
  const c = context();
  if (!c || !master) return;
  const old = hum;
  hum = null;
  if (old) {
    old.gain.gain.setTargetAtTime(0, c.currentTime, FADE_S / 3);
    setTimeout(() => { old.cleanup(); old.gain.disconnect(); }, FADE_S * 1000 + 250);
  }
  if (type === "none") return;
  const gain = c.createGain();
  gain.gain.value = 0;
  gain.connect(master);
  const cleanup = makeHum(c, type, gain);
  gain.gain.setTargetAtTime(1, c.currentTime, FADE_S / 3);
  hum = { type, gain, cleanup };
}

/** The summon: a short whoosh sweeping up out of the ring. */
export function flashSound() {
  const c = context();
  if (!c || !master) return;
  const t = c.currentTime;
  const src = c.createBufferSource();
  src.buffer = noise(c);
  const f = c.createBiquadFilter();
  f.type = "bandpass";
  f.Q.value = 2;
  f.frequency.setValueAtTime(300, t);
  f.frequency.exponentialRampToValueAtTime(2800, t + 0.25);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.9, t + 0.06);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
  src.connect(f).connect(g).connect(master);
  src.start(t);
  src.stop(t + 0.4);
  src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
}

/** The hammer lands: a pitch-dropping thump plus a short burst of debris. */
export function impactSound(strength = 1) {
  const c = context();
  if (!c || !master) return;
  const t = c.currentTime;
  const o = c.createOscillator();
  o.frequency.setValueAtTime(160, t);
  o.frequency.exponentialRampToValueAtTime(40, t + 0.18);
  const og = c.createGain();
  og.gain.setValueAtTime(1.2 * strength, t);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
  o.connect(og).connect(master);
  o.start(t);
  o.stop(t + 0.3);
  o.onended = () => { o.disconnect(); og.disconnect(); };

  const src = c.createBufferSource();
  src.buffer = noise(c);
  const f = c.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.value = 1200;
  const g = c.createGain();
  g.gain.setValueAtTime(0.5 * strength, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
  src.connect(f).connect(g).connect(master);
  src.start(t);
  src.stop(t + 0.25);
  src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
}

// One tiny metallic ping — the chain's links tapping each other
function clink(level: number) {
  const c = context();
  if (!c || !master) return;
  const t = c.currentTime;
  const o = c.createOscillator();
  o.type = "triangle";
  o.frequency.setValueAtTime(1800 + Math.random() * 800, t);
  const g = c.createGain();
  g.gain.setValueAtTime(0.12 * level, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + 0.1);
  o.onended = () => { o.disconnect(); g.disconnect(); };
}
