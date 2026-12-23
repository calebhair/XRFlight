import type { Aircraft } from './sim/aircraft.ts';

/** Fully synthesised cockpit audio: firing-order engine tone, airflow, buffet, tyres, stall horn. */
export class FlightAudio {
  private ctx: AudioContext | null = null; private master!: GainNode; private osc: { o: OscillatorNode; m: number }[] = []; private engine!: GainNode; private engLp!: BiquadFilterNode;
  private wind!: GainNode; private windBp!: BiquadFilterNode; private rumble!: GainNode; private roar!: GainNode; private roarLp!: BiquadFilterNode; private horn!: GainNode; private buf!: AudioBuffer;
  muted = false;

  /** Must be called from a user gesture. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const c = (this.ctx = new AudioContext()); this.master = c.createGain(); this.master.gain.value = 0; const comp = c.createDynamicsCompressor(); this.master.connect(comp).connect(c.destination);
    this.engine = c.createGain(); this.engLp = c.createBiquadFilter(); this.engLp.type = 'lowpass'; this.engine.connect(this.engLp).connect(this.master);
    for (const [m, g, t] of [[0.5, 0.3, 'sawtooth'], [1, 0.55, 'sawtooth'], [1.503, 0.2, 'triangle'], [2.006, 0.22, 'sawtooth'], [3, 0.08, 'square']] as [number, number, OscillatorType][]) { const o = c.createOscillator(), a = c.createGain(); o.type = t; a.gain.value = g; o.connect(a).connect(this.engine); o.start(); this.osc.push({ o, m }); }
    this.buf = c.createBuffer(1, c.sampleRate * 3, c.sampleRate); const d = this.buf.getChannelData(0); let b = 0; for (let i = 0; i < d.length; i++) { b = b * 0.97 + (Math.random() * 2 - 1) * 0.12; d[i] = b + (Math.random() * 2 - 1) * 0.12; }
    const noise = (type: BiquadFilterType, f: number) => { const n = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain(); n.buffer = this.buf; n.loop = true; n.loopStart = Math.random(); fl.type = type; fl.frequency.value = f; g.gain.value = 0; n.connect(fl).connect(g).connect(this.master); n.start(); return { fl, g }; };
    const w = noise('bandpass', 500); this.wind = w.g; this.windBp = w.fl; w.fl.Q.value = 0.4; this.rumble = noise('lowpass', 130).g;
    const ro = noise('lowpass', 500); this.roar = ro.g; this.roarLp = ro.fl;
    this.horn = c.createGain(); this.horn.gain.value = 0; for (const f of [610, 1230]) { const o = c.createOscillator(); o.type = 'square'; o.frequency.value = f; const lp = c.createBiquadFilter(); lp.frequency.value = 1800; o.connect(lp).connect(this.horn); o.start(); } this.horn.connect(this.master);
  }
  thump(k: number) {
    const c = this.ctx; if (!c) return; const n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); n.buffer = this.buf; f.type = 'lowpass'; f.frequency.value = 260; g.gain.setValueAtTime(Math.min(3, 0.8 + k), c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.4); n.connect(f).connect(g).connect(this.master); n.start(0, 0.5, 0.45);
  }
  /** One noise burst: filter, level, decay (s), delay (s). */
  private burst(type: BiquadFilterType, freq: number, level: number, decay: number, delay = 0) {
    const c = this.ctx; if (!c) return; const t = c.currentTime + delay, n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); n.buffer = this.buf; n.loop = true; f.type = type; f.frequency.value = freq; g.gain.setValueAtTime(level, t); g.gain.exponentialRampToValueAtTime(0.001, t + decay); n.connect(f).connect(g).connect(this.master); n.start(t, Math.random() * 2, decay + 0.05);
  }
  shot(k = 1) { this.burst('lowpass', 1500, 1.3 * k, 0.09); this.burst('lowpass', 180, 1.6 * k, 0.07); }
  /** Rounds striking an aircraft: yours is a heavy clang, theirs a light tick. */
  clang() { this.burst('bandpass', 1900, 3.5, 0.12); this.burst('lowpass', 240, 4, 0.18); }
  tick() { this.burst('bandpass', 2600, 1.4, 0.06); }
  /** A panel switch snapping over. */
  click() { this.burst('bandpass', 3200, 2.2, 0.03); this.burst('bandpass', 1500, 1.6, 0.04, 0.02); }
  explode(k = 1) { this.burst('lowpass', 420, 5 * k, 1.1); this.burst('lowpass', 120, 6 * k, 1.8, 0.05); }
  /** Two-tone warning. */
  alert() { const c = this.ctx; if (!c) return; for (let i = 0; i < 4; i++) { const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * 0.16; o.type = 'square'; o.frequency.value = i % 2 ? 620 : 880; g.gain.setValueAtTime(0.09, t); g.gain.setValueAtTime(0.0001, t + 0.12); o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.13); } }
  pop(k = 1) {
    this.burst('highpass', 900, 1.6 * k, 0.16); if (k < 1) return; const c = this.ctx; if (!c) return; const o = c.createOscillator(), g = c.createGain(), t = c.currentTime; o.type = 'triangle'; o.frequency.setValueAtTime(660, t); o.frequency.setValueAtTime(990, t + 0.07); g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35); o.connect(g).connect(this.master); o.start(); o.stop(t + 0.4);
  }
  /** Sonic boom: the classic double thump. */
  boom() { this.burst('lowpass', 140, 7, 0.9); this.burst('lowpass', 110, 6, 1.4, 0.13); }
  update(ac: Aircraft, active: boolean) {
    const c = this.ctx; if (!c) return; const t = c.currentTime, s = (p: AudioParam, v: number, k = 0.08) => p.setTargetAtTime(v, t, k), v = (ac.airspeed * 62) / ac.spec.cruise, jet = ac.spec.engine.kind === 'jet';
    s(this.master.gain, active && !this.muted ? 0.5 : 0, 0.12); const f = jet ? 260 + ac.rpm * 0.22 : (ac.rpm / 30) * (ac.spec.id === 'racer' ? 1.25 : 1) * (1 + ac.boost * 0.08); for (const o of this.osc) s(o.o.frequency, f * o.m);
    
    // A turbine is a quiet whine over a broadband roar; boost adds roar to either engine.
    s(this.engine.gain, jet ? 0.018 + ac.power * 0.02 : 0.11 + ac.power * 0.2 + ac.boost * 0.06); s(this.engLp.frequency, jet ? 1600 : 190 + ac.rpm * 0.12 + ac.power * 420 + ac.boost * 500);
    s(this.roar.gain, (jet ? 0.12 + ac.power * 0.55 : 0) + ac.boost * (jet ? 1.1 : 0.35)); s(this.roarLp.frequency, 260 + ac.power * 500 + ac.boost * 500);
    s(this.wind.gain, Math.min(1.1, (v / 85) ** 2 * 0.7 + Math.abs(ac.beta) * v * 0.02 + ac.surf.flaps * v * 0.002)); s(this.windBp.frequency, 280 + v * 9);
    s(this.rumble.gain, (ac.onGround ? Math.min(1.8, ac.groundSpeed * 0.06) : 0) + ac.stall * 1.6); s(this.horn.gain, ac.stall > 0.3 ? 0.07 : 0, 0.02);
  }
}
