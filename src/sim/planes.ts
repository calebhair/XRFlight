import { Vector3 } from 'three';

/** Everything that makes one aircraft fly differently from another. SI units, body axes as in aircraft.ts. */
export type PlaneId = 'trainer' | 'racer' | 'jet';
export interface Wheel { pos: Vector3; k: number; c: number; steer: boolean; brake: boolean }
export interface PlaneSpec {
  id: PlaneId; name: string; mass: number; inertia: Vector3;
  wing: { area: number; k: number; incidence: number; inner: number; outer: number };
  tail: { area: number; arm: number }; fin: { area: number; arm: number };
  /** Fuselage drag area, extra with the gear down, and extra with the airbrake out (m^2 x Cd). */
  drag: number; gearDrag: number; airbrake: number;
  /** `output` is watts for a propeller and newtons for a jet. `boost` is the extra fraction while boosting. */
  engine: { kind: 'prop' | 'jet'; output: number; v0: number; idle: number; spool: number; boost: number; torque: number; pFactor: number; disc: number };
  wheels: Wheel[]; hull: Vector3[];
  /** Speed (m/s) at which the controls are as effective as the trainer's at 55 m/s. Schedules the assist gains. */
  auth: number;
  /** Below this speed the assist starts lowering the nose. */
  slow: number;
  rollRate: number; gMax: number; gPush: number;
  /** Flaps retract by themselves above flapMax; the gear is down only below gearSpeed. */
  flapMax: number; gearSpeed: number;
  /** Air-start speed and rotation speed (kt). */
  cruise: number; rotate: number;
  /** Airspeed dial in knots: range, tick, label step, then flap, green, yellow and red marks. */
  asi: { min: number; max: number; tick: number; label: number; white: [number, number]; green: [number, number]; red: number };
  /** Ground shadow: [half span, wing z, half chord, sweep], [body centre, body half length, tail z, tail half span]. */
  shadow: [number[], number[]];
  /** Size relative to the trainer, for the outside camera. */
  size: number;
}

const gear = (scale: number, x: number, z: number, nose: number): Wheel[] => [
  { pos: new Vector3(-x, -1.12, z), k: 42000 * scale, c: 5200 * scale, steer: false, brake: true },
  { pos: new Vector3(x, -1.12, z), k: 42000 * scale, c: 5200 * scale, steer: false, brake: true },
  { pos: new Vector3(0, -1.12, nose), k: 30000 * scale, c: 3600 * scale, steer: true, brake: false },
];
const pts = (...p: [number, number, number][]) => p.map((v) => new Vector3(...v));

export const PLANES: Record<PlaneId, PlaneSpec> = {
  trainer: {
    id: 'trainer', name: 'Trainer', mass: 760, inertia: new Vector3(1350, 2050, 1050),
    wing: { area: 11.2, k: 0.072, incidence: 3.6, inner: 1.15, outer: 2.85 }, tail: { area: 2.35, arm: 3.75 }, fin: { area: 1.25, arm: 3.85 },
    drag: 0.135, gearDrag: 0, airbrake: 0,
    engine: { kind: 'prop', output: 107000, v0: 37, idle: 90, spool: 0.45, boost: 0, torque: 110, pFactor: 600, disc: 2.66 },
    wheels: gear(1, 1.1, 0.32, -1.3), hull: pts([-3.85, -0.05, 0.1], [3.85, -0.05, 0.1], [0, -0.5, -2], [0, 0.05, 4.1], [0, 1.2, 0.4], [0, 1.3, 4]),
    auth: 55, slow: 40, rollRate: 2.1, gMax: 5.8, gPush: 5.8, flapMax: Infinity, gearSpeed: Infinity, cruise: 62, rotate: 60,
    asi: { min: 20, max: 220, tick: 10, label: 20, white: [47, 90], green: [54, 155], red: 190 },
    shadow: [[3.8, 0.15, 0.68, 0], [0.95, 3.15, 3.8, 1.35]], size: 1,
  },
  racer: {
    id: 'racer', name: 'Air racer', mass: 1150, inertia: new Vector3(1800, 2700, 1150),
    wing: { area: 11, k: 0.07, incidence: 2, inner: 1.15, outer: 2.8 }, tail: { area: 2.7, arm: 3.75 }, fin: { area: 1.6, arm: 3.85 },
    drag: 0.12, gearDrag: 0.12, airbrake: 0.5,
    engine: { kind: 'prop', output: 660000, v0: 65, idle: 120, spool: 0.4, boost: 0.5, torque: 330, pFactor: 1500, disc: 3.1 },
    wheels: gear(1.5, 1.2, 0.34, -1.5), hull: pts([-3.65, -0.05, 0.1], [3.65, -0.05, 0.1], [0, -0.5, -2.4], [0, 0.05, 4.1], [0, 1.2, 0.4], [0, 1.4, 4]),
    auth: 59, slow: 48, rollRate: 3.4, gMax: 6.8, gPush: 4, flapMax: 75, gearSpeed: 72, cruise: 130, rotate: 80,
    asi: { min: 40, max: 400, tick: 20, label: 40, white: [58, 145], green: [66, 300], red: 370 },
    shadow: [[3.6, 0.15, 0.68, 0], [0.75, 3.4, 3.8, 1.4]], size: 1.05,
  },
  jet: {
    id: 'jet', name: 'Jet', mass: 4300, inertia: new Vector3(9000, 13000, 4800),
    wing: { area: 17, k: 0.09, incidence: 1, inner: 1.3, outer: 3 }, tail: { area: 4.5, arm: 4.6 }, fin: { area: 2.8, arm: 4.6 },
    drag: 0.4, gearDrag: 0.35, airbrake: 1.6,
    engine: { kind: 'jet', output: 25000, v0: 0, idle: 500, spool: 0.8, boost: 1.25, torque: 0, pFactor: 0, disc: 1 },
    wheels: gear(5.66, 1.25, 0.45, -2.3), hull: pts([-4.1, -0.1, 2.6], [4.1, -0.1, 2.6], [0, -0.45, -2.2], [0, 0, -3.9], [0, -0.1, 5], [0, 1.2, 0.4], [0, 1.9, 5]),
    auth: 92, slow: 74, rollRate: 3.2, gMax: 6.8, gPush: 3.5, flapMax: 105, gearSpeed: 95, cruise: 200, rotate: 130,
    asi: { min: 50, max: 850, tick: 25, label: 100, white: [88, 205], green: [102, 660], red: 780 },
    shadow: [[4.1, 0.9, 0.95, 0.38], [0.55, 4.45, 4.6, 1.7]], size: 1.35,
  },
};
export const PLANE_IDS = Object.keys(PLANES) as PlaneId[];
