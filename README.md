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
| Brakes | Either trigger | Space | Triggers |
| Flaps down / up | A / B | F / V | A / B |
| Trim (assist off) | Right thumbstick while holding the stick | [ / ] | D-pad |
| Recentre | X | Home | Back |
| Menu | Y | M / Esc | Start |

Joysticks and HOTAS are read through the browser Gamepad API, in VR too.

**Stability assist** (on by default) makes the stick command pitch and roll rate, holds the flight path when released,
coordinates the rudder and limits angle of attack. Turn it off for direct control surfaces, trim, stalls and torque.

## Layout

- `src/sim` – flight model and control laws. No rendering, so it runs in Node.
- `src/world` – atmosphere, terrain, clouds, trees, buildings.
- `src/aircraft` – aircraft, cockpit and instruments.
- `src/xr`, `src/input`, `src/audio.ts` – VR hands and menu, desktop input, synthesised sound.
- `scripts/bake-terrain.ts` – generates `public/terrain.bin` (`npm run bake`).

## Checks

- `npm run test:flight` – headless take-off, turn, stall and landing checks.
- `http://localhost:5173/?emulate` – emulated Quest 3 (dev only). Enter VR and press J to exercise every control.
- `?lite` – forces the lighter detail level used on standalone headsets.
