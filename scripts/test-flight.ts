/** Headless checks of the flight model over flat ground. Run with `npm run test:flight`. */
import { readFileSync } from 'node:fs';
import { RUNWAY } from '../src/world/layout.ts';
import { TerrainData } from '../src/world/terrainData.ts';
import { Aircraft, type Ground } from '../src/sim/aircraft.ts';
import { ControlSystem, newPilotInput, trimForSpeed } from '../src/sim/controls.ts';

const flat: Ground = { height: () => 0, normal: (_x, _z, o) => o.set(0, 1, 0), isWater: () => false };
const KT = 1.94384, D = 180 / Math.PI;
let fail = 0;
const check = (name: string, ok: boolean, info: string) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${info}`); };
function rig(assist: boolean) {
  const ac = new Aircraft(flat), cs = new ControlSystem(), p = newPilotInput();
  cs.assist = assist; ac.turbulence = 0;
  const run = (sec: number, fn?: (t: number) => void) => { for (let t = 0; t < sec && !ac.crashed; t += 1 / 72) { fn?.(t); cs.update(1 / 72, ac, p); ac.update(1 / 72); } };
  return { ac, cs, p, run };
}
const st = (ac: Aircraft) => { const a = ac.attitude(); return `ias ${(ac.ias * KT).toFixed(0)}kt alt ${ac.pos.y.toFixed(0)}m vs ${ac.vel.y.toFixed(1)} pitch ${(a.pitch * D).toFixed(1)} bank ${(a.bank * D).toFixed(1)} hdg ${(a.heading * D).toFixed(0)} aoa ${(ac.alpha * D).toFixed(1)} beta ${(ac.beta * D).toFixed(1)} g ${ac.gLoad.toFixed(2)} ${ac.crashed ?? ''}`; };

{ const r = rig(true); r.ac.reset(0, 1.07, 0, 0, 0); r.p.brake = 1; r.run(5);
  check('sits still on the brakes', r.ac.groundSpeed < 0.2 && Math.abs(r.ac.pos.y - 1.07) < 0.15, st(r.ac)); }
for (const assist of [true, false]) {
  const r = rig(assist); r.ac.reset(0, 1.07, 0, 0, 0); r.p.throttle = 1; r.p.flapNotch = 1;
  let lift = 0; r.run(25, (t) => { r.p.pitch = r.ac.ias * KT > 60 ? (r.ac.attitude().pitch * D < 8 ? 0.45 : 0) : 0; if (!lift && r.ac.pos.y > 2.2) lift = t; });
  check(`takeoff assist=${assist}`, lift > 4 && lift < 20 && r.ac.pos.y > 30 && !r.ac.crashed, `lift-off ${lift.toFixed(1)}s x=${r.ac.pos.x.toFixed(0)} z=${r.ac.pos.z.toFixed(0)} ${st(r.ac)}`);
}
{ const r = rig(true); r.ac.reset(0, 1000, 0, 0, 70); r.p.throttle = 1; r.run(90);
  const v = r.ac.ias * KT; check('level full-power speed', v > 140 && v < 200 && Math.abs(r.ac.attitude().bank * D) < 3, st(r.ac)); }
{ const r = rig(true); r.ac.reset(0, 1000, 0, 0, 65); r.p.throttle = 0.6; r.run(5); r.p.roll = 0.5; r.run(1.2); const b = r.ac.attitude().bank * D; r.p.roll = 0; r.run(15);
  check('banked turn holds', b > 20 && Math.abs(r.ac.attitude().bank * D - b) < 25 && Math.abs(r.ac.pos.y - 1000) < 150 && Math.abs(r.ac.beta * D) < 3, `rolled to ${b.toFixed(0)}; ${st(r.ac)}`); }
{ const r = rig(true); r.ac.reset(0, 1500, 0, 0, 60); r.p.throttle = 0; r.p.pitch = 1; let g = 0, a = 0; r.run(20, () => { g = Math.max(g, r.ac.gLoad); a = Math.max(a, r.ac.alpha * D); });
  check('assist limits AoA', a < 18 && g < 6.5, `max aoa ${a.toFixed(1)} max g ${g.toFixed(1)}; ${st(r.ac)}`); }
for (const flaps of [0, 2]) { const r = rig(false); r.ac.reset(0, 1500, 0, 0, 45); r.p.throttle = 0; r.p.flapNotch = flaps; let vs = 0;
  r.run(40, (t) => { if (t > 6) r.p.pitch = Math.min(1, r.p.pitch + 0.0006 + Math.max(0, r.ac.vel.y < -3 ? 0.001 : 0)); if (!vs && r.ac.stall > 0.35) vs = r.ac.ias * KT; });
  check(`power-off stall flaps=${flaps}`, vs > 38 && vs < 68, `${vs.toFixed(0)}kt; ${st(r.ac)}`); }
for (const v of [45, 60, 75]) { const r = rig(false); r.ac.reset(0, 1500, 0, 0, v); r.p.throttle = 0.5; r.p.trim = trimForSpeed(v); let mx = 0; r.run(60, (t) => { if (t > 5) mx = Math.max(mx, Math.abs(r.ac.alpha * D)); });
  check(`direct law, trimmed, hands-off from ${v}m/s stays bounded`, mx < 12 && !r.ac.crashed, `max aoa ${mx.toFixed(1)}; ${st(r.ac)}`); }
{ const r = rig(false); r.ac.reset(0, 1500, 0, 0, 70); r.p.throttle = 0.7; r.run(3); r.p.roll = 1; let pk = 0; r.run(1.5, () => { pk = Math.max(pk, -r.ac.omega.z * D); });
  check('full aileron roll rate', pk > 70 && pk < 220, `${pk.toFixed(0)} deg/s`); }
{ const r = rig(true); r.ac.reset(0, 60, 0, 0, 38); r.p.flapNotch = 2; let vs = 0;
  r.run(70, () => { const ac = r.ac, hgt = ac.pos.y - 1; const want = hgt > 6 ? -3 : -0.6 - hgt * 0.25; if (!ac.onGround) { r.p.pitch = Math.max(-0.5, Math.min(0.6, (want - ac.vel.y) * 0.12)); r.p.throttle = hgt > 6 ? Math.max(0, Math.min(1, 0.25 + (36 - ac.ias) * 0.08)) : 0; } else { vs ||= ac.touchdown || 0.01; r.p.pitch = 0; r.p.throttle = 0; r.p.brake = 0.7; } });
  check('approach, land and stop', !r.ac.crashed && r.ac.onGround && r.ac.groundSpeed < 1, `touchdown ${vs.toFixed(2)}m/s; ${st(r.ac)}`); }
{ const url = URL.createObjectURL(new Blob([readFileSync(new URL('../public/terrain.bin', import.meta.url))])), data = await TerrainData.load(url);
  const ac = new Aircraft(data), cs = new ControlSystem(), p = newPilotInput(); ac.wind.set(1.6, 0, 2.6); ac.reset(0, RUNWAY.elev + 1.075, RUNWAY.halfLen - 45, 0, 0); p.throttle = 1; p.flapNotch = 1; let off = 0, x = 0;
  for (let t = 0; t < 60 && !ac.crashed; t += 1 / 72) { p.pitch = ac.ias * KT > 60 && ac.attitude().pitch * D < 7 ? 0.45 : 0; if (!off && ac.pos.y > RUNWAY.elev + 3) { off = t; x = ac.pos.x; } cs.update(1 / 72, ac, p); ac.update(1 / 72); }
  check('take-off from the real runway in wind', off > 0 && Math.abs(x) < RUNWAY.halfWidth && !ac.crashed && ac.pos.y > 150, `lift-off ${off.toFixed(1)}s, ${x.toFixed(1)}m off centreline; ${st(ac)}`); }
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(fail ? 1 : 0);
