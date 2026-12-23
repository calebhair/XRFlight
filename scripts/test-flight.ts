/** Headless checks of the flight model over flat ground. Run with `npm run test:flight`. */
import { readFileSync } from 'node:fs';
import { RUNWAY } from '../src/world/layout.ts';
import { TerrainData } from '../src/world/terrainData.ts';
import { AutoPage, flip, newPanel, PAGES, pageRows, switchOn } from '../src/aircraft/panel.ts';
import { Traffic, isFlying } from '../src/sim/traffic.ts';
import { Gunnery } from '../src/sim/gunnery.ts';
import { PLANES, type PlaneId } from '../src/sim/planes.ts';
import { Aircraft, type Ground } from '../src/sim/aircraft.ts';
import { ControlSystem, newPilotInput, resolveTrigger, STEERING, trimForSpeed } from '../src/sim/controls.ts';

const flat: Ground = { height: () => 0, normal: (_x, _z, o) => o.set(0, 1, 0), isWater: () => false };
const KT = 1.94384, D = 180 / Math.PI;
let fail = 0;
const check = (name: string, ok: boolean, info: string) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${info}`); };
function rig(assist: boolean, plane: PlaneId = 'trainer') {
  const ac = new Aircraft(flat), cs = new ControlSystem(), p = newPilotInput();
  ac.spec = PLANES[plane]; cs.assist = assist; ac.turbulence = 0;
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
for (const v of [45, 60, 75]) { const r = rig(false); r.ac.reset(0, 1500, 0, 0, v); r.p.throttle = 0.5; r.p.trim = trimForSpeed(v, r.ac.spec); let mx = 0; r.run(60, (t) => { if (t > 5) mx = Math.max(mx, Math.abs(r.ac.alpha * D)); });
  check(`direct law, trimmed, hands-off from ${v}m/s stays bounded`, mx < 12 && !r.ac.crashed, `max aoa ${mx.toFixed(1)}; ${st(r.ac)}`); }
{ const r = rig(false); r.ac.reset(0, 1500, 0, 0, 70); r.p.throttle = 0.7; r.run(3); r.p.roll = 1; let pk = 0; r.run(1.5, () => { pk = Math.max(pk, -r.ac.omega.z * D); });
  check('full aileron roll rate', pk > 70 && pk < 220, `${pk.toFixed(0)} deg/s`); }
{ const r = rig(true); r.ac.reset(0, 60, 0, 0, 38); r.p.flapNotch = 2; let vs = 0;
  r.run(70, () => { const ac = r.ac, hgt = ac.pos.y - 1; const want = hgt > 6 ? -3 : -0.6 - hgt * 0.25; if (!ac.onGround) { r.p.pitch = Math.max(-0.5, Math.min(0.6, (want - ac.vel.y) * 0.12)); r.p.throttle = hgt > 6 ? Math.max(0, Math.min(1, 0.25 + (36 - ac.ias) * 0.08)) : 0; } else { vs ||= ac.touchdown || 0.01; r.p.pitch = 0; r.p.throttle = 0; r.p.brake = 0.7; } });
  check('approach, land and stop', !r.ac.crashed && r.ac.onGround && r.ac.groundSpeed < 1, `touchdown ${vs.toFixed(2)}m/s; ${st(r.ac)}`); }
// ---- the faster aircraft
for (const id of ['racer', 'jet'] as const) {
  const S = PLANES[id], stall = id === 'jet' ? 52 : 34;
  { const r = rig(true, id); r.ac.reset(0, 1.07, 0, 0, 0); r.p.brake = 1; r.run(5); check(`${id}: sits still on the brakes`, r.ac.groundSpeed < 0.2 && Math.abs(r.ac.pos.y - 1.07) < 0.15, st(r.ac)); }
  for (const boost of [0, 1]) { const r = rig(true, id); r.ac.reset(0, 1000, 0, 0, S.cruise); r.cs.reset(trimForSpeed(S.cruise, S) * 0.5, true); r.p.throttle = 1; r.p.boost = boost; r.run(120); const v = r.ac.ias * KT, want = id === 'jet' ? [430, 655] : [260, 300];
    check(`${id}: level top speed boost=${boost}`, v > want[boost] && v < want[boost] + 140 && Math.abs(r.ac.pos.y - 1000) < 250 && r.ac.gear === 0, st(r.ac)); }
  for (const v of [S.slow * 1.1, S.cruise, S.cruise * 1.45]) { const r = rig(true, id); r.ac.reset(0, 2000, 0, 0, v); r.p.throttle = 0.8; r.run(4); let hi = 0, lo = 9, rate = 0, b = 0;
    const obs = () => { hi = Math.max(hi, r.ac.gLoad); lo = Math.min(lo, r.ac.gLoad); b = Math.max(b, Math.abs(r.ac.beta * D)); };
    r.p.pitch = 1; r.run(3, obs); r.p.pitch = -1; r.run(2, obs); r.p.pitch = 0; r.run(4, obs); r.p.roll = 1; r.run(1.5, () => { obs(); rate = Math.max(rate, -r.ac.omega.z * D); }); r.p.roll = 0; r.run(5);
    let wob = 0; r.run(4, () => { wob = Math.max(wob, Math.abs(r.ac.omega.x), Math.abs(r.ac.omega.z), Math.abs(r.ac.omega.y)); });
    check(`${id}: hard manoeuvres from ${(v * KT).toFixed(0)}kt`, hi < 8.5 && lo > -5 && rate > 60 && b < 12 && wob < 0.45 && !r.ac.crashed, `g ${lo.toFixed(1)}..${hi.toFixed(1)} roll ${rate.toFixed(0)}deg/s beta ${b.toFixed(1)} settled rate ${wob.toFixed(2)}; ${st(r.ac)}`); }
  { const r = rig(true, id); r.ac.reset(0, 1500, 0, 0, S.cruise); r.p.throttle = 0; r.p.pitch = 1; let a = 0; r.run(40, () => { a = Math.max(a, r.ac.alpha * D); }); check(`${id}: assist prevents a stall`, a < 19 && r.ac.stall < 0.5, `max aoa ${a.toFixed(1)}; ${st(r.ac)}`); }
  { const r = rig(false, id); r.ac.reset(0, 2500, 0, 0, S.cruise); r.p.throttle = 0.6; r.p.trim = trimForSpeed(S.cruise, S); let m = 0; r.run(30, () => { m = Math.max(m, Math.abs(r.ac.gLoad)); }); check(`${id}: direct law, trimmed, hands-off`, m < 3 && !r.ac.crashed, `max g ${m.toFixed(1)}; ${st(r.ac)}`); }
  { const r = rig(true, id); r.ac.reset(0, 1000, 0, 0, S.cruise); r.p.throttle = 0; const go = (b: number) => { r.ac.reset(0, 1000, 0, 0, S.cruise); r.cs.reset(); r.p.brake = b; r.run(10); return r.ac.ias * KT; }; const a = go(0), b = go(1); check(`${id}: airbrake slows it`, b < a - 15, `${a.toFixed(0)}kt without, ${b.toFixed(0)}kt with`); }
  { const r = rig(true, id); r.ac.reset(0, 60, 0, 0, stall * 1.35); r.p.flapNotch = 2; let vs = 0, z = 0; const vt = stall * 1.3;
    r.run(120, () => { const ac = r.ac, hgt = ac.pos.y - 1, want = hgt > 9 ? -3.5 : -0.6 - hgt * 0.3; if (!ac.onGround) { r.p.pitch = Math.max(-0.5, Math.min(0.6, (want - ac.vel.y) * 0.12)); r.p.throttle = hgt > 5 ? Math.max(0, Math.min(1, 0.3 + (vt - ac.ias) * 0.08)) : 0; z = z || ac.pos.z; } else { if (!vs) { vs = ac.touchdown || 0.01; z = ac.pos.z; } r.p.pitch = 0; r.p.throttle = 0; r.p.brake = 0.8; } });
    check(`${id}: approach, land and stop`, !r.ac.crashed && r.ac.onGround && r.ac.groundSpeed < 1 && z - r.ac.pos.z < 1300, `touchdown ${vs.toFixed(2)}m/s, roll ${(z - r.ac.pos.z).toFixed(0)}m; ${st(r.ac)}`); }
}
{ const p = newPilotInput(); p.trigger = 1; p.throttle = 1; resolveTrigger(p, PLANES.trainer); const a = p.brake === 1 && !p.boost; p.brake = 0; resolveTrigger(p, PLANES.jet); const b = !p.brake && p.boost === 1; p.throttle = 0; resolveTrigger(p, PLANES.jet); check('trigger boosts or brakes', a && b && p.brake === 1 && !p.boost, ''); }
{ const r = rig(true, 'jet'); r.ac.reset(0, 1000, 0, 0, 200); r.cs.reset(0, true); r.p.throttle = 1; r.run(60); const dry = r.ac.mach; r.p.boost = 1; r.run(60); check('jet: supersonic only with boost', dry < 0.95 && r.ac.mach > 1.02 && r.ac.mach < 1.2, `mach ${dry.toFixed(2)} dry, ${r.ac.mach.toFixed(2)} boosted; ${st(r.ac)}`); }
for (const id of ['trainer', 'racer', 'jet'] as const) { const rate = (k: keyof typeof STEERING, stick: number) => { const r = rig(true, id); r.cs.steering = STEERING[k]; r.ac.reset(0, 1500, 0, 0, PLANES[id].cruise); r.p.throttle = 0.7; r.run(2); r.p.roll = stick; r.run(0.8); return -r.ac.omega.z * D; };
  const v = [rate('sharp', 0.4), rate('normal', 0.4), rate('gentle', 0.4)], f = rate('gentle', 1); check(`${id}: steering settings`, v[1] < v[0] * 0.65 && v[2] < v[1] * 0.75 && v[2] > 3 && f > 30, `40% stick rolls at ${v.map((x) => x.toFixed(0)).join('/')} deg/s sharp/normal/gentle; gentle full stick ${f.toFixed(0)}`); }
for (const k of ['normal', 'gentle'] as const) for (const id of ['trainer', 'racer', 'jet'] as const) { const r = rig(true, id); r.cs.steering = STEERING[k]; r.ac.reset(0, 1.07, 0, 0, 0); r.p.throttle = 1; r.p.flapNotch = 1; let off = 0; r.run(30, (t) => { r.p.pitch = r.ac.ias * KT > PLANES[id].rotate ? (r.ac.attitude().pitch * D < 8 ? 0.8 : 0) : 0; if (!off && r.ac.pos.y > 2.5) off = -r.ac.pos.z; });
  check(`${id}: ${k} steering can still take off`, off > 0 && off < 1300 && r.ac.pos.y > 30 && !r.ac.crashed, `airborne after ${off.toFixed(0)}m`); }
for (const id of ['trainer', 'racer', 'jet'] as const) { const ac = new Aircraft(flat); ac.spec = PLANES[id]; ac.reset(500, 800, -300, 40, PLANES[id].cruise, 4); const g = new Gunnery(flat, () => 0.5); g.reset(ac);
  // One balloon on the sight, the rest out of the way: it should pop, and only it.
  g.balloons.forEach((b, i) => { b.p.set(9000, 5000 + i * 100, 9000); }); g.aimPoint(ac, g.balloons[0].p); g.balloons.slice(1).forEach((b) => { b.wait = 99; }); let shots = 0, at = 0; for (let t = 0; t < 1 && !g.score; t += 1 / 72) { g.update(1 / 72, ac, t < 0.05); shots += g.events.filter((e) => e.kind === 'shot').length; at = t; }
  const hit = g.score === 1; const b = g.balloons[1]; b.wait = 0; b.p.copy(ac.pos); g.update(1 / 72, ac, false); check(`${id}: guns hit what the sight marks`, hit && shots > 0 && shots <= 2 && g.score === 2, `popped after ${at.toFixed(2)}s with ${shots} rounds, then by flying through`);
  g.balloons.forEach((x) => { x.wait = 99; }); let n = 0, dust = 0; ac.reset(0, 300, 0, 0, 60, -30); for (let t = 0; t < 2; t += 1 / 72) { g.update(1 / 72, ac, t < 1); for (const e of g.events) { if (e.kind === 'shot') n++; if (e.kind === 'dust') dust++; } } check(`${id}: rate of fire and ground hits`, n >= 17 && n <= 20 && dust === n, `${n} rounds in 1s, ${dust} hit the ground`); }
{ const ac = new Aircraft(flat); ac.reset(0, 40, 0, 90, 60); const g = new Gunnery(flat); g.reset(ac); const ok = g.balloons.every((b) => b.p.y >= 60 && b.p.x > 0 && b.p.distanceTo(ac.pos) > 600); check('balloons appear ahead and clear of the ground', ok, ''); }
// ---- other aircraft
function seeded(n: number) { return () => { n = (n * 1664525 + 1013904223) >>> 0; return n / 4294967296; }; }
function sky(id: PlaneId, seed: number, hostile: boolean, ground: Ground = flat) {
  const ac = new Aircraft(ground), cs = new ControlSystem(), p = newPilotInput(), rnd = seeded(seed), g = new Gunnery(ground, rnd), tr = new Traffic(ground, g, rnd), S = PLANES[id]; ac.spec = S; ac.turbulence = 0; tr.hostiles = hostile;
  ac.reset(0, 900, 0, 0, S.cruise); cs.reset(trimForSpeed(S.cruise, S) * 0.5, true); p.throttle = 0.8; g.reset(ac); tr.reset(ac); const n: Record<string, number> = {}; let time = 0;
  const run = (sec: number, fn?: (t: number) => void) => { for (let t = 0; t < sec && !ac.crashed; t += 1 / 72) { fn?.(t); cs.update(1 / 72, ac, p); ac.update(1 / 72); g.update(1 / 72, ac, p.fire > 0.4); tr.update(1 / 72, ac); for (const e of g.events) { const k = e.kind + (e.mine ? '+' : ''); n[k] = (n[k] ?? 0) + 1; } time += 1 / 72; } };
  return { ac, p, g, tr, n, run, time: () => time };
}
for (const id of ['trainer', 'racer', 'jet'] as const) {
  { const s = sky(id, 5, false); s.run(150); check(`${id}: peaceful planes pop balloons and leave you alone`, (s.n.pop ?? 0) >= 3 && s.tr.hull === 100 && !s.n.squad && s.tr.bots.every((b) => b.state === 'calm' || b.peaceful === false), `${s.n.pop ?? 0} popped in 150s, ${s.n.shot ?? 0} shots`); }
  { let hurt = 0, others = true, calm = true; for (let k = 0; k < 6; k++) { const s = sky(id, 20 + k, false); s.run(1); const b = s.tr.bots[0]; b.p.copy(s.ac.pos).add({ x: 0, y: 20, z: 500 } as never); s.g.events.length = 0; s.g.events.push({ kind: 'hit', p: b.p.clone(), color: 0, mine: true }); s.tr.update(1 / 72, s.ac); if (b.state !== 'angry') others = false; s.run(40, () => { if (s.tr.bots.slice(1, 4).some((o) => o.state === 'angry')) others = false; }); hurt += s.n.hurt ?? 0; s.run(12); if (!s.ac.crashed && b.state !== 'calm') calm = false; }
    check(`${id}: a peaceful plane you hit fights back, then calms down`, hurt > 6 && others && calm, `${(hurt / 6).toFixed(1)} hits on you per 40s; only the one you hit=${others}; calms=${calm}`); }
  { const why: string[] = []; const life = (evade: boolean) => { const l: number[] = []; for (let k = 0; k < 10; k++) { const s = sky(id, 40 + k, true); s.run(150, (t) => { if (evade) { const bank = s.ac.attitude().bank * D, want = Math.sin(t * 0.35) > 0 ? 62 : -62; s.p.roll = Math.max(-1, Math.min(1, (want - bank) / 40)); s.p.pitch = Math.abs(bank) > 45 ? Math.max(-0.3, Math.min(0.5, (0 - s.ac.vel.y) * 0.05)) : 0; } }); l.push(s.time()); why.push(`${s.ac.crashed ?? 'alive'}/${s.n.hurt ?? 0}`); } return l.sort((a, b) => a - b); }; const a = life(false), b = life(true);
    check(`${id}: hostile squad is dangerous but survivable`, a[5] > 22 && a[5] < 65 && b[5] >= a[5] * (id === 'trainer' ? 0.8 : 1.2), `median survival ${a[5].toFixed(0)}s flying straight (${a[0].toFixed(0)}..${a[9].toFixed(0)}), ${b[5].toFixed(0)}s evading; both include about 8s before they arrive ${process.env.WHY ? why.join() : ''}`); }
}
{ const s = sky('racer', 4, false); s.tr.hull = 40; s.run(30); const air = s.tr.hull; s.ac.reset(0, 1.07, 0, 0, 20); s.p.throttle = 0; s.tr.update(1 / 72, s.ac); const roll = s.tr.hull; s.p.brake = 1; s.run(20); const down = s.tr.hull;
  check('hull is repaired only when landed', air === 40 && roll === 40 && down === 100, `${air}% after 30s in the air, ${roll}% while rolling, ${down}% after stopping`); }
for (const id of ['trainer', 'racer', 'jet'] as const) { let dead = 0, hurt = 0, low = 1e9; const l: number[] = []; for (let k = 0; k < 8; k++) { const s = sky(id, 120 + k, true); s.run(8.5); s.ac.reset(0, 1.07, 0, 0, 0); s.p.throttle = 0; s.p.brake = 1; const t0 = s.time(); s.run(120, () => { for (const b of s.tr.bots) if (b.state === 'hostile') low = Math.min(low, b.p.y); }); if (s.ac.crashed === 'Shot down') dead++; hurt += s.n.hurt ?? 0; l.push(s.time() - t0); } l.sort((a, b) => a - b);
  check(`${id}: squads strafe you while landed`, hurt / 8 >= 8 && l[4] > 20 && low > 20, `${(hurt / 8).toFixed(0)} hits each time, shot down ${dead} of 8 within 2 minutes, median ${l[4].toFixed(0)}s, lowest pass ${low.toFixed(0)}m`); }
{ const s = sky('racer', 7, true); s.run(9); s.tr.bots.forEach((b, i) => { if (b.state === 'hostile') for (let k = 0; k < 10; k++) s.g.events.push({ kind: 'hit', p: b.p.clone(), color: i, mine: true }); }); s.tr.update(1 / 72, s.ac); s.ac.reset(0, 1.07, 0, 0, 0); s.p.throttle = 0; s.p.brake = 1; let gap = 0; s.run(90, (t) => { if (!gap && s.tr.bots.some((b) => b.state === 'hostile')) gap = t; });
  check('next squad comes after about 60s, even when landed', gap > 58 && gap < 63, `${gap.toFixed(1)}s`); }
{ const s = newPanel(); const seq = [2, 3, 3, 1, 0].map((i) => { flip(s, i); return s.page; }).join(); flip(s, 5); flip(s, 6); flip(s, 8); check('panel switches', seq === 'combat,nav,auto,flight,auto' && s.mapNear && !s.sight && s.light && switchOn(s, true, 0) && switchOn(s, true, 7) && !switchOn(s, true, 6), seq); }
{ const s = sky('racer', 7, false), a = new AutoPage(), ac = s.ac, seen: string[] = []; const go = (agl: number, sec = 5) => { for (let t = 0; t < sec; t += 0.1) a.update(ac, s.p, s.tr, agl, 0.1); seen.push(a.page); };
  go(900); s.tr.threat = true; go(900, 0.1); s.tr.threat = false; go(900, 1); go(900); ac.pos.set(0, 200, 3000); ac.ias = 55; s.p.throttle = 0.2; go(170); s.tr.hull = 50; go(170, 0.1); check('automatic page follows the situation without flicker', seen.join() === 'flight,combat,combat,flight,nav,combat', seen.join()); }
{ const s = sky('jet', 7, false), ac = s.ac, b = s.tr.bots[5]; ac.reset(3000, 324, 0, 0, 100); b.state = 'hostile'; b.p.set(3000, 700, 1000); const get = (p: 'combat' | 'nav', k: string) => pageRows(p, ac, s.p, true, s.tr, 3, 300).find((r) => r.k === k)!.v;
  const v = [get('combat', 'AT'), get('combat', 'HEIGHT'), get('nav', 'RUNWAY'), get('nav', 'STEER'), get('nav', 'TURN')].join('|'); b.p.set(4000, 324, 0); const r = get('combat', 'AT'); const rows = PAGES.slice(1).every((p) => pageRows(p as 'nav', ac, s.p, true, s.tr, 0, 0).length === 7); check('combat and nav pages read correctly', v === "6 O'CLOCK|HIGH|3.0 km|270|LEFT 90" && r === "3 O'CLOCK" && rows, `${v}|${r}`); }
{ const s = sky('racer', 6, true); s.run(9); const i = s.tr.bots.findIndex((b) => b.state === 'hostile'), b = s.tr.bots[i]; let n = 0; while (b.state === 'hostile' && n < 50) { n++; s.g.events.length = 0; s.g.events.push({ kind: 'hit', p: b.p.clone(), color: i, mine: true }); s.tr.update(1 / 72, s.ac); } check('hostile planes take 10 hits', n === 10, `${n}`); }
{ const s = sky('jet', 8, true); s.p.throttle = 1; s.run(14); s.p.boost = 1; s.run(20); const early = s.tr.hull; s.run(60); check('jet: boost outruns a squad', early > 0 && s.tr.hull === early && !s.ac.crashed, `hull ${early.toFixed(0)}% after 20s of boost, ${s.tr.hull.toFixed(0)}% a minute later`); }
{ const s = sky('jet', 3, true); s.run(9); const first = s.tr.bots.filter((b) => b.state === 'hostile').length; s.tr.bots.forEach((b, i) => { if (!b.peaceful) for (let k = 0; k < 10; k++) s.g.events.push({ kind: 'hit', p: b.p.clone(), color: i, mine: true }); }); s.tr.update(1 / 72, s.ac); const dead = s.tr.bots.every((b) => b.state !== 'hostile'), pts = s.g.score; s.ac.vel.multiplyScalar(1); s.run(8); const falling = s.tr.bots.filter((b) => !b.peaceful && b.state === 'down').length; s.run(16); const burning = s.tr.bots.filter((b) => b.landed && b.state === 'down').length; s.run(45); const again = s.tr.bots.filter((b) => b.state === 'hostile').length; s.tr.setHostiles(false); s.run(25);
  check('squads of three, scored, replaced, and gone when switched off', first === 3 && dead && falling === 3 && burning === 3 && pts >= 15 && again === 3 && !s.tr.bots.some((b) => b.state === 'hostile'), `${first} arrive, score ${pts}, ${burning} wrecks burning 24s later, then ${again} more`); }
{ let hits = 0; for (const [vx, vz] of [[60, 0], [-80, 30], [0, -70], [40, 90]]) { const s = sky('racer', 9, false), b = s.tr.bots[0], ac = s.ac; s.tr.bots.forEach((o) => { if (o !== b) o.state = 'gone'; o.wait = 99; }); s.g.balloons.forEach((x) => { x.wait = 99; }); b.p.set(60, 930, -520); b.v.set(vx, 0, vz); b.speed = b.v.length();
  // Turn the nose until the ring covers the lead circle, then fire once per gun.
  for (let k = 0; k < 6; k++) { const want = s.g.leadPoint(ac, b.p, b.v, b.err).clone().sub(ac.pos).normalize(), have = s.g.aimPoint(ac, b.err).clone().sub(ac.pos).normalize(); ac.quat.premultiply(ac.quat.clone().setFromUnitVectors(have, want)); }
  let hit = false; for (let t = 0; t < 1.5; t += 1 / 72) { s.g.update(1 / 72, ac, t < 0.05); if (s.g.events.some((e) => e.kind === 'hit')) hit = true; b.p.addScaledVector(b.v, 1 / 72); } if (hit) hits++; }
  check('ring on the lead circle hits a moving plane', hits === 4, `${hits} of 4 crossing targets`); }
{ const url = URL.createObjectURL(new Blob([readFileSync(new URL('../public/terrain.bin', import.meta.url))])), data = await TerrainData.load(url);
  for (const id of ['trainer', 'racer', 'jet'] as const) { const S = PLANES[id];
  const ac = new Aircraft(data), cs = new ControlSystem(), p = newPilotInput(); ac.spec = S; ac.wind.set(1.6, 0, 2.6); ac.reset(0, RUNWAY.elev + 1.075, RUNWAY.halfLen - 45, 0, 0); p.throttle = 1; p.flapNotch = 1; let off = 0, x = 0, z = 0;
  for (let t = 0; t < (id === 'trainer' ? 60 : 30) && !ac.crashed; t += 1 / 72) { p.pitch = ac.ias * KT > S.rotate && ac.attitude().pitch * D < 7 ? 0.45 : 0; if (!off && ac.pos.y > RUNWAY.elev + 3) { off = t; x = ac.pos.x; z = ac.pos.z; } cs.update(1 / 72, ac, p); ac.update(1 / 72); }
  check(`${id}: take-off from the real runway in wind`, off > 0 && Math.abs(x) < RUNWAY.halfWidth && z > -RUNWAY.halfLen && !ac.crashed && ac.pos.y > 150, `lift-off ${off.toFixed(1)}s, ${x.toFixed(1)}m off centreline, ${(RUNWAY.halfLen + z).toFixed(0)}m of runway left; ${st(ac)}`); } }
{ const data = await TerrainData.load(URL.createObjectURL(new Blob([readFileSync(new URL('../public/terrain.bin', import.meta.url))]))); let low = 1e9, bad = 0, under = 0, n = 0; const t0 = performance.now(); let steps = 0;
  for (const id of ['trainer', 'jet'] as const) for (let k = 0; k < 4; k++) { const s = sky(id, 70 + k, true, data); s.ac.reset(-4000 + k * 2500, 1500, 3000 - k * 2500, k * 80, PLANES[id].cruise); s.tr.reset(s.ac); s.run(90, () => { s.tr.hull = 100; steps++; for (const b of s.tr.bots) if (isFlying(b)) { const h = b.p.y - data.height(b.p.x, b.p.z); n++; low = Math.min(low, h); if (h < 18.5) under++; if (!Number.isFinite(b.p.x + b.quat.x + b.speed)) bad++; } }); }
  check('planes stay clear of the mountains', !bad && under / n < 0.004, `lowest ${low.toFixed(0)}m, at the floor ${((under / n) * 100).toFixed(2)}% of the time, ${((performance.now() - t0) / steps).toFixed(3)}ms a frame for everything`); }
{ const data = await TerrainData.load(URL.createObjectURL(new Blob([readFileSync(new URL('../public/terrain.bin', import.meta.url))])));
  // The hard case: a pilot hugging the terrain straight through the mountains, moved along a path so nothing else interferes.
  for (const id of ['trainer', 'racer', 'jet'] as const) { let low = 1e9, near = 0, n = 0, moved = 0, close = 0; for (let k = 0; k < 6; k++) { const s = sky(id, 90 + k, true, data), ac = s.ac, V = PLANES[id].cruise, h0 = k * 1.05; ac.pos.set(Math.sin(h0) * -7000, 900, Math.cos(h0) * 7000 - 5000); s.tr.reset(ac); const was = s.tr.bots.map((b) => b.p.clone()), seen: boolean[] = [];
    for (let t = 0; t < 100; t += 1 / 72) { const h = h0 + Math.sin(t * 0.12) * 1.3; ac.vel.set(Math.sin(h) * V, 0, -Math.cos(h) * V); const x = ac.pos.x + ac.vel.x / 72, z = ac.pos.z + ac.vel.z / 72, y = Math.max(data.height(x, z), data.height(x + ac.vel.x, z + ac.vel.z)) + 80, dy = Math.max(-0.5 * V, Math.min(0.7 * V, (y - ac.pos.y) * 1.5)); ac.vel.y = dy; ac.pos.set(x, ac.pos.y + dy / 72, z); ac.airspeed = V; ac.onGround = false; ac.crashed = null; s.tr.hull = 100; ac.quat.setFromAxisAngle({ x: 0, y: 1, z: 0 } as never, -h);
      s.g.update(1 / 72, ac, false); s.tr.update(1 / 72, ac); s.tr.bots.forEach((b, i) => { if (!isFlying(b)) return; const agl = b.p.y - data.height(b.p.x, b.p.z); n++; low = Math.min(low, agl); if (agl < 30) near++; if (!b.peaceful && t > 9) { if (seen[i] && b.p.distanceTo(was[i]) > 200) moved++; seen[i] = true; if (b.p.distanceTo(ac.pos) < 1200) close++; } was[i].copy(b.p); }); } }
    check(`${id}: planes avoid the ground in a low mountain chase`, low > 15 && near / n < 0.002 && moved === 0 && close > 0, `lowest ${low.toFixed(0)}m, below 30m ${((near / n) * 100).toFixed(2)}% of the time, ${moved} teleports, near you ${((close / (6 * 3 * 91 * 72)) * 100).toFixed(0)}%`); } }
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(fail ? 1 : 0);
