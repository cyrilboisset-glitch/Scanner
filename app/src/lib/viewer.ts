import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { TriMesh } from '@core/mesh/mesh';
import { boundingBox } from '@core/mesh/mesh';

export type ViewerMode = 'orbit' | 'measure' | 'pick';
export interface PickInfo { point: [number, number, number]; normal: [number, number, number] }

/** Visionneuse three.js (repère Z vers le haut, millimètres). */
export class MeshViewer {
  el: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
  private controls: OrbitControls;
  private mesh: THREE.Mesh | null = null;
  private mat: THREE.MeshStandardMaterial;
  private bboxHelper: THREE.Box3Helper | null = null;
  private labels: HTMLElement[] = [];
  private labelWrap: HTMLElement;
  private readout: HTMLElement;
  private clip = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e6);
  private clipOn = false;
  private markers = new THREE.Group();
  private mode: ViewerMode = 'orbit';
  private measurePts: THREE.Vector3[] = [];
  private raycaster = new THREE.Raycaster();
  private raf = 0; private ro: ResizeObserver;
  private grid: THREE.GridHelper;
  private showBox = true;
  onMeasure?: (mm: number | null) => void;
  onPick?: (p: PickInfo) => void;
  geometry: TriMesh | null = null;

  constructor() {
    this.el = document.createElement('div'); this.el.className = 'viewer';
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.localClippingEnabled = true;
    this.el.append(this.renderer.domElement);
    this.labelWrap = document.createElement('div'); this.labelWrap.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden';
    this.el.append(this.labelWrap);
    this.readout = document.createElement('div'); this.readout.className = 'vlabel'; this.el.append(this.readout);
    this.camera.up.set(0, 0, 1);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.1));
    const d = new THREE.DirectionalLight(0xffffff, 1.6); d.position.set(80, -120, 160); this.scene.add(d);
    const d2 = new THREE.DirectionalLight(0x99bbff, .6); d2.position.set(-100, 80, 40); this.scene.add(d2);
    this.grid = new THREE.GridHelper(200, 20, 0x5a7088, 0x2e3e50); this.grid.rotation.x = Math.PI / 2; this.scene.add(this.grid);
    this.scene.add(this.markers);
    this.mat = new THREE.MeshStandardMaterial({ color: 0x8fc7ee, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide, clippingPlanes: [this.clip], flatShading: false });
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.12;
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(this.el);
    let down: { x: number; y: number } | null = null;
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
    dom.addEventListener('pointerup', (e) => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) this.click(e); down = null; });
    const loop = () => { this.raf = requestAnimationFrame(loop); this.controls.update(); this.renderer.render(this.scene, this.camera); this.placeLabels(); };
    loop();
    this.resize();
  }
  static webglAvailable() { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } }

  private resize() { const w = this.el.clientWidth || 300, h = this.el.clientHeight || 300; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }

  setMesh(m: TriMesh, keepCamera = false) {
    this.geometry = m;
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
    g.setIndex(new THREE.BufferAttribute(m.indices, 1));
    g.computeVertexNormals();
    this.mesh = new THREE.Mesh(g, this.mat); this.scene.add(this.mesh);
    const bb = boundingBox(m);
    if (this.bboxHelper) this.scene.remove(this.bboxHelper);
    const box = new THREE.Box3(new THREE.Vector3(...bb.min), new THREE.Vector3(...bb.max));
    this.bboxHelper = new THREE.Box3Helper(box, new THREE.Color(0xffb020)); this.bboxHelper.visible = this.showBox; this.scene.add(this.bboxHelper);
    const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
    this.grid.position.set(ctr.x, ctr.y, bb.min[2] - 0.01);
    const ext = Math.max(size.x, size.y, size.z, 1);
    const gs = Math.ceil((ext * 2.4) / 10) * 10; this.grid.scale.setScalar(gs / 200);
    this.bbox = { min: bb.min, max: bb.max, size: [size.x, size.y, size.z] };
    if (!keepCamera) {
      const dist = ext * 2.4;
      this.camera.position.set(ctr.x + dist * 0.6, ctr.y - dist * 0.8, ctr.z + dist * 0.55);
      this.camera.near = ext / 100; this.camera.far = ext * 50; this.camera.updateProjectionMatrix();
      this.controls.target.copy(ctr); this.controls.update();
    }
    this.buildLabels(); this.clearMarkers(); this.updateClip();
    this.readout.textContent = `${size.x.toFixed(1)} × ${size.y.toFixed(1)} × ${size.z.toFixed(1)} mm`.replace(/\./g, ',');
  }
  bbox: { min: number[]; max: number[]; size: number[] } | null = null;

  private buildLabels() {
    this.labels.forEach((l) => l.remove()); this.labels = [];
    for (let i = 0; i < 3; i++) { const l = document.createElement('div'); l.style.cssText = 'position:absolute;transform:translate(-50%,-50%);background:rgba(0,0,0,.7);color:#ffd27a;padding:1px 6px;border-radius:6px;font-size:12px;white-space:nowrap'; this.labelWrap.append(l); this.labels.push(l); }
  }
  private placeLabels() {
    if (!this.bbox) return;
    const { min, max, size } = this.bbox;
    const pts: [number, number, number][] = [[(min[0] + max[0]) / 2, min[1], min[2]], [max[0], (min[1] + max[1]) / 2, min[2]], [max[0], max[1], (min[2] + max[2]) / 2]];
    const w = this.el.clientWidth, h = this.el.clientHeight;
    this.labels.forEach((l, i) => {
      const v = new THREE.Vector3(...pts[i]).project(this.camera);
      l.style.display = this.showBox && v.z < 1 ? 'block' : 'none';
      l.style.left = `${((v.x + 1) / 2) * w}px`; l.style.top = `${((1 - v.y) / 2) * h}px`;
      l.textContent = `${'XYZ'[i]} ${size[i].toFixed(1).replace('.', ',')} mm`;
    });
  }
  setShowBox(v: boolean) { this.showBox = v; if (this.bboxHelper) this.bboxHelper.visible = v; }
  setMode(m: ViewerMode) { this.mode = m; this.el.style.cursor = m === 'orbit' ? 'grab' : 'crosshair'; if (m !== 'measure') { this.measurePts = []; this.onMeasure?.(null); this.clearMarkers(); } }
  setWireframe(v: boolean) { this.mat.wireframe = v; }

  /** Plan de coupe : axe 0..2, position (mm), garde le côté inférieur (ou supérieur si flip). */
  setClip(on: boolean, axis = 2, pos = 0, flip = false) {
    this.clipOn = on;
    const n = new THREE.Vector3(); n.setComponent(axis, flip ? 1 : -1);
    this.clip.normal.copy(n); this.clip.constant = flip ? -pos : pos;
    this.updateClip();
  }
  private updateClip() { if (!this.clipOn) { this.clip.normal.set(0, 0, -1); this.clip.constant = 1e7; } }

  private clearMarkers() { while (this.markers.children.length) { const c = this.markers.children.pop()!; (c as THREE.Mesh).geometry?.dispose(); } }
  private marker(p: THREE.Vector3, color: number) {
    const r = Math.max(0.5, (this.bbox ? Math.max(...this.bbox.size) : 50) / 90);
    const s = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 12), new THREE.MeshBasicMaterial({ color, depthTest: false })); s.position.copy(p); s.renderOrder = 10; this.markers.add(s);
  }
  private click(e: PointerEvent) {
    if (this.mode === 'orbit' || !this.mesh) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hits = this.raycaster.intersectObject(this.mesh).filter((h) => !this.clipOn || this.clip.distanceToPoint(h.point) <= 0);
    if (!hits.length) return;
    const hit = hits[0];
    if (this.mode === 'measure') {
      if (this.measurePts.length >= 2) { this.measurePts = []; this.clearMarkers(); }
      this.measurePts.push(hit.point.clone()); this.marker(hit.point, 0xffb020);
      if (this.measurePts.length === 2) {
        const [a, b] = this.measurePts; const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: 0xffb020, depthTest: false })); line.renderOrder = 10; this.markers.add(line);
        this.onMeasure?.(a.distanceTo(b));
      } else this.onMeasure?.(null);
    } else if (this.mode === 'pick') {
      const n = (hit.face?.normal ?? new THREE.Vector3(0, 0, 1)).clone().normalize();
      this.clearMarkers(); this.marker(hit.point, 0xff5d5d);
      const tip = hit.point.clone().add(n.clone().multiplyScalar(Math.max(3, (this.bbox ? Math.max(...this.bbox.size) : 30) / 8)));
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([hit.point, tip]), new THREE.LineBasicMaterial({ color: 0xff5d5d, depthTest: false })); line.renderOrder = 10; this.markers.add(line);
      this.onPick?.({ point: [hit.point.x, hit.point.y, hit.point.z], normal: [n.x, n.y, n.z] });
    }
  }
  lastMeasure(): number | null { return this.measurePts.length === 2 ? this.measurePts[0].distanceTo(this.measurePts[1]) : null; }
  view(preset: 'iso' | 'face' | 'dessus' | 'droite') {
    if (!this.bbox) return;
    const c = this.controls.target.clone(); const ext = Math.max(...this.bbox.size) * 2.4;
    const dir = { iso: [0.6, -0.8, 0.55], face: [0, -1, 0.0001], dessus: [0, -0.0001, 1], droite: [1, 0, 0.0001] }[preset];
    this.camera.position.set(c.x + dir[0] * ext, c.y + dir[1] * ext, c.z + dir[2] * ext); this.controls.update();
  }
  snapshot(): string { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL('image/png'); }
  dispose() { cancelAnimationFrame(this.raf); this.ro.disconnect(); this.renderer.dispose(); this.mesh?.geometry.dispose(); }
}
