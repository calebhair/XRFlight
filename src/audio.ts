import type { Aircraft } from './sim/aircraft.ts';

/** Fully synthesised cockpit audio: firing-order engine tone, airflow, buffet, tyres, stall horn. */
export class FlightAudio {
  private ctx: AudioContext | null = null; private master!: GainNode; private osc: { o: OscillatorNode; m: number }[] = []; private engine!: GainNode; private engLp!: BiquadFilterNode;
  private wind!: GainNode; private windBp!: BiquadFilterNode; private rumble!: GainNode; private horn!: GainNode; private buf!: AudioBuffer;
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
    this.horn = c.createGain(); this.horn.gain.value = 0; for (const f of [610, 1230]) { const o = c.createOscillator(); o.type = 'square'; o.frequency.value = f; const lp = c.createBiquadFilter(); lp.frequency.value = 1800; o.connect(lp).connect(this.horn); o.start(); } this.horn.connect(this.master);
  }
  thump(k: number) {
    const c = this.ctx; if (!c) return; const n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); n.buffer = this.buf; f.type = 'lowpass'; f.frequency.value = 260; g.gain.setValueAtTime(Math.min(3, 0.8 + k), c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.4); n.connect(f).connect(g).connect(this.master); n.start(0, 0.5, 0.45);
  }
  update(ac: Aircraft, active: boolean) {
    const c = this.ctx; if (!c) return; const t = c.currentTime, s = (p: AudioParam, v: number, k = 0.08) => p.setTargetAtTime(v, t, k), v = ac.airspeed;
    s(this.master.gain, active && !this.muted ? 0.5 : 0, 0.12); const f = ac.rpm / 30; for (const o of this.osc) s(o.o.frequency, f * o.m);
    s(this.engine.gain, 0.11 + ac.power * 0.2); s(this.engLp.frequency, 190 + ac.rpm * 0.12 + ac.power * 420); s(this.wind.gain, Math.min(1.1, (v / 85) ** 2 * 0.7 + Math.abs(ac.beta) * v * 0.02 + ac.surf.flaps * v * 0.002)); s(this.windBp.frequency, 280 + v * 9);
    s(this.rumble.gain, (ac.onGround ? Math.min(1.8, ac.groundSpeed * 0.06) : 0) + ac.stall * 1.6); s(this.horn.gain, ac.stall > 0.3 ? 0.07 : 0, 0.02);
  }
}
