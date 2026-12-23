import { BufferGeometry, CanvasTexture, Float32BufferAttribute, Group, Line, LineBasicMaterial, Mesh, MeshBasicMaterial, PlaneGeometry, Raycaster, SRGBColorSpace, SphereGeometry, Vector3, type Object3D } from 'three';
import type { XRControls } from './xrControls.ts';

export interface MenuItem { label: string; value?: () => string; run: () => void }
const W = 1.0, ROW = 0.095, PX = 768;

/** In-headset pause menu, cockpit-locked about 1.3 m ahead and operated by pointing and pulling the trigger. */
export class XRMenu {
  readonly group = new Group();
  private readonly items: MenuItem[]; private readonly cv = document.createElement('canvas'); private readonly tex: CanvasTexture;
  private readonly panel: Mesh; private readonly h: number; private readonly rays: Line[] = []; private readonly dot: Mesh;
  private hover = -1; private readonly rc = new Raycaster(); private down = [true, true]; private readonly v = new Vector3();

  constructor(items: MenuItem[], parent: Object3D, eye: Vector3) {
    this.items = items; this.h = ROW * (items.length + 1.9); this.cv.width = PX; this.cv.height = Math.round((PX * this.h) / W);
    this.tex = new CanvasTexture(this.cv); this.tex.colorSpace = SRGBColorSpace; this.tex.anisotropy = 4;
    const mat = new MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
    this.panel = new Mesh(new PlaneGeometry(W, this.h), mat); this.panel.renderOrder = 100; this.group.add(this.panel);
    this.group.position.set(eye.x, eye.y - 0.06, eye.z - 1.3); this.group.visible = false; parent.add(this.group);
    for (let i = 0; i < 2; i++) { const g = new BufferGeometry(); g.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 0, -1], 3)); const l = new Line(g, new LineBasicMaterial({ color: 0x7fe3f5, transparent: true, opacity: 0.8, depthTest: false, toneMapped: false })); l.renderOrder = 101; l.visible = false; l.frustumCulled = false; this.rays.push(l); }
    this.dot = new Mesh(new SphereGeometry(0.008, 12, 8), new MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, toneMapped: false })); this.dot.renderOrder = 102; this.dot.visible = false; this.group.add(this.dot);
  }
  get open() { return this.group.visible; }
  show(on: boolean) { this.group.visible = on; this.hover = -1; this.down = [true, true]; if (!on) this.rays.forEach((r) => (r.visible = false)); else this.draw(); }

  draw() {
    const g = this.cv.getContext('2d')!, s = PX / W; g.setTransform(s, 0, 0, s, 0, 0); g.clearRect(0, 0, W, this.h);
    g.fillStyle = 'rgba(8,14,20,.93)'; g.beginPath(); g.roundRect(0, 0, W, this.h, 0.035); g.fill(); g.textBaseline = 'middle';
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#8fe6f5'; g.font = '600 40px Arial'; g.textAlign = 'left'; g.fillText('Paused', 0.05 * s, ROW * 0.65 * s);
    this.items.forEach((it, i) => {
      const y = ROW * (i + 1.15) * s, hot = i === this.hover; g.fillStyle = hot ? '#1d6f82' : '#15232c'; g.beginPath(); g.roundRect(0.04 * s, y + 4, 0.92 * s, ROW * s - 8, 12); g.fill();
      if (hot) { g.strokeStyle = '#c8f6ff'; g.lineWidth = 4; g.stroke(); }
      g.fillStyle = '#fff'; g.font = '600 32px Arial'; g.textAlign = 'left'; g.fillText(it.label, 0.075 * s, y + (ROW * s) / 2); if (it.value) { g.textAlign = 'right'; g.fillStyle = '#ffd479'; g.fillText(it.value(), 0.925 * s, y + (ROW * s) / 2); }
    });
    g.textAlign = 'center'; g.fillStyle = '#9fb3bd'; g.font = '24px Arial'; g.fillText('Point and pull the trigger to choose', PX / 2, this.cv.height - ROW * 0.36 * s); this.tex.needsUpdate = true;
  }

  update(ctl: XRControls) {
    if (!this.open) return; let hover = -1; this.dot.visible = false; let chosen = -1; this.panel.updateWorldMatrix(true, false);
    ctl.hands.forEach((h, i) => {
      const line = this.rays[i]; if (!line) return; if (line.parent !== h.ray) h.ray.add(line); line.visible = true; h.ray.updateWorldMatrix(true, false);
      this.rc.ray.origin.setFromMatrixPosition(h.ray.matrixWorld); this.rc.ray.direction.set(0, 0, -1).transformDirection(h.ray.matrixWorld);
      const hit = this.rc.intersectObject(this.panel, false)[0]; line.scale.z = hit ? hit.distance : 1.6;
      const pressed = !!h.source?.gamepad?.buttons[0]?.pressed;
      if (hit?.uv) { const r = Math.floor(((1 - hit.uv.y) * this.h) / ROW - 1.15); if (r >= 0 && r < this.items.length) { hover = r; if (pressed && !this.down[i]) { chosen = r; ctl.pulse(0.5, 40, h.left ? 'left' : 'right'); } } this.dot.position.copy(this.group.worldToLocal(this.v.copy(hit.point))); this.dot.visible = true; }
      this.down[i] = pressed;
    });
    if (hover !== this.hover) { this.hover = hover; if (hover >= 0) ctl.pulse(0.12, 12); this.draw(); }
    if (chosen >= 0) { this.items[chosen].run(); if (this.open) this.draw(); }
  }
}
