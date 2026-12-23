# XR Flight

A WebXR light-aircraft simulator built with three.js, TypeScript and Vite.

## Run

```
npm install
npm run dev
```

Open http://localhost:5173 on the desktop. WebXR needs a secure page, so on a headset use one of:

- **USB:** `adb reverse tcp:5173 tcp:5173`, then open `http://localhost:5173` in the headset browser.
- **Wi-Fi:** `npm run dev:https`, then open the `https://<your-ip>:5173` address and accept the certificate warning.

`npm run build` writes a static site to `dist/`; host it over https.

## Controls

| | VR controllers | Keyboard | Gamepad |
|---|---|---|---|
| Stick | Hold right grip, then move or tilt your hand. Or right thumbstick | Arrows / WASD | Right stick |
| Throttle | Hold left grip and slide. Or left thumbstick up/down | Shift / Z | Left stick up/down |
| Rudder | Left thumbstick left/right | Q / E | Left stick left/right |
| Boost (racer, jet) | Hold left trigger, throttle above half | X, throttle above half | Left trigger, throttle above half |
| Shoot | Right trigger | Space | Right trigger |
| Brakes, airbrake | Left trigger, throttle below half | B, or X with throttle below half | Left trigger, throttle below half |
| Flaps down / up | A / B | F / V | A / B |
| Trim (assist off) | Right thumbstick while holding the stick | [ / ] | D-pad |
| Recentre | X | Home | Back |
| Menu | Y | M / Esc | Start |

Joysticks and HOTAS are read through the browser Gamepad API, in VR too.

**Stability assist** (on by default) makes the stick command pitch and roll rate, holds the flight path when released,
coordinates the rudder and limits angle of attack. Turn it off for direct control surfaces, trim, stalls and torque.

## Aircraft

Pick one with **Aircraft** on the start page or in the headset menu. Switching restarts the flight.

| | Level top speed | With boost | Rotate at |
|---|---|---|---|
| Trainer | about 145 kt | none | 60 kt |
| Air racer | about 295 kt | about 340 kt | 80 kt |
| Jet | about 485 kt | about 660 kt (just past Mach 1) | 130 kt |

The racer and jet raise their gear, and drop flaps to zero, on their own as they speed up. The gear comes back down when
they slow below about 135 kt (racer) or 175 kt (jet), so slow down before landing: touching down faster than that is a crash.
Each aircraft is one entry in `src/sim/planes.ts` (how it flies) and one in `src/aircraft/exterior.ts` (how it looks).

## Shooting and effects

Balloons appear ahead of you wherever you fly. The green sight marks where rounds will be 500 m out. Points are counted on the left screen
and reset with the flight. **Steering** (Gentle, Normal, Sharp) sets stick sensitivity. **Speed effects** turns off the streaks,
wingtip vapour and shock cone.

## Other aircraft

- **Peaceful planes** (white and red, pale blue markers) fly around shooting balloons. Hit one and it turns on you (orange marker) until
  45 seconds after your last hit, or until you are 4 km away.
- **Hostile squads** (crimson, red markers) are off by default; turn on **Hostile squads** in the menu. Three planes chase you once you are
  airborne. They stay with you unless you leave them more than 7 km behind for 30 seconds, when they cut in ahead of you. They strafe you on the ground
  too. A new squad comes about 60 seconds after the last one is beaten. Each takes 10 hits and is worth 5 points.

All of them show on the moving map. To hit one, put the green ring on the small circle that leads it. Hull damage is repaired only
while you are landed and stopped (about 12 seconds from empty, pausing for 3 seconds after each hit); at zero you are shot down and the flight restarts. Behaviour and difficulty are in `src/sim/traffic.ts`.

## Panel switches

Touch one with a free hand in VR, or click it or press its number on screen. The settings are remembered.

| | Switch | |
|---|---|---|
| 1 | AUTO | Left screen changes page by itself: combat when threatened or damaged in the air, nav on approach, otherwise flight |
| 2-5 | FLIGHT, COMBAT, NAV, ENGINE | Keep the left screen on one page. Flip it again to go back to AUTO |
| 6 | MAP | Close or wide map |
| 7 | SIGHT | Gunsight, plane markers and lead circle |
| 8 | ASSIST | Stability assist |
| 9 | LIGHT | Brighter instruments |

The warning bar under the page (stall, hull, bandits, boost) is always automatic.

## Layout

- `src/sim` – flight model and control laws. No rendering, so it runs in Node.
- `src/world` – atmosphere, terrain, clouds, trees, buildings.
- `src/aircraft` – aircraft, cockpit and instruments.
- `src/xr`, `src/input`, `src/audio.ts` – VR hands and menu, desktop input, synthesised sound.
- `scripts/bake-terrain.ts` – generates `public/terrain.bin` (`npm run bake`).

## Checks

- `npm run test:panel` – headless check that a VR hand can reach and flip every panel switch.
- `npm run test:flight` – headless take-off, turn, stall and landing checks.
- `http://localhost:5173/?emulate` – emulated Quest 3 (dev only). Enter VR and press J to exercise every control.
- `?lite` – forces the lighter detail level used on standalone headsets.
