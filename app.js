import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { HorizontalTiltShiftShader } from 'three/addons/shaders/HorizontalTiltShiftShader.js';
import { VerticalTiltShiftShader } from 'three/addons/shaders/VerticalTiltShiftShader.js';

/* ---------- basics ---------- */
const $ = id => document.getElementById(id);
const Q = new URLSearchParams(location.search);
const LIVE = Q.get('live') ?? 'api/live';    // per-train live delay endpoint, '' turns it off
const FIXED_T = Q.get('t') ? new Date(Q.get('t')) : null; // preview another moment
const U = 10;                                // data files are in 10 m units
const D2R = Math.PI / 180, IST_MS = 330 * 60000;
const SUN_LAT = 22, SUN_LON = 80;            // sky is lit for the middle of India
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const now = () => (FIXED_T ? FIXED_T.getTime() + performance.now() : Date.now());
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Math.round(n).toLocaleString('en-IN');
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/* ---------- renderer, camera, controls ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
let pixelRatio = Math.min(devicePixelRatio, 2);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 50, 3e7);
const controls = new MapControls(camera, renderer.domElement);
Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, minDistance: 60, maxDistance: 9e6, maxPolarAngle: 1.36, zoomToCursor: true });
camera.position.set(0, 9e6, 3e6);

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType }));
composer.addPass(new RenderPass(scene, camera));
const tiltH = new ShaderPass(HorizontalTiltShiftShader), tiltV = new ShaderPass(VerticalTiltShiftShader);
tiltH.uniforms.r.value = tiltV.uniforms.r.value = 0.5;
composer.addPass(tiltH); composer.addPass(tiltV); composer.addPass(new OutputPass());
let useComposer = true;
function resize() {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setPixelRatio(pixelRatio); composer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', resize); resize();

/* ---------- light, sky, fog ---------- */
const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8270, 1);
const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0003;
scene.add(hemi, sun, sun.target);
scene.fog = new THREE.Fog(0xd5d8d6, 8e6, 3e7);
scene.background = new THREE.Color(0xd5d8d6);
let nightK = 0;

function sunPosition(date) {
  const n = date / 86400000 + 2440587.5 - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360, g = ((357.528 + 0.9856003 * n) % 360) * D2R;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R, eps = (23.439 - 4e-7 * n) * D2R;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)), dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const H = (((18.697374558 + 24.06570982441908 * n) % 24) * 15 + SUN_LON) * D2R - ra, la = SUN_LAT * D2R;
  const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(H));
  return { el: el / D2R, az };
}
const C = a => new THREE.Color(a);
const SKY_DAY = C('#cfd9de'), SKY_DUSK = C('#e9b48e'), SKY_NIGHT = C('#111833');
const sunDir = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
const nightMats = [], glows = [];  // materials that light up after dark
function updateSky() {
  const { el, az } = sunPosition(new Date(now()));
  const day = smooth(-7, 7, el);
  nightK = 1 - smooth(-5, 3, el);
  const sky = SKY_DAY.clone().lerp(SKY_DUSK, (1 - smooth(2, 14, el)) * day * 0.7).lerp(SKY_NIGHT, 1 - day);
  scene.background.copy(sky); scene.fog.color.copy(sky);
  const lit = el > -2;
  const e = lit ? Math.max(el, 14) * D2R : 50 * D2R, a = lit ? az : 200 * D2R;
  sunDir.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
  sun.intensity = lit ? 2.7 * smooth(-2, 10, el) : 0.35;
  sun.color.set(lit ? '#fff4e6' : '#9fb3ff').lerp(C('#ffc58f'), lit ? 1 - smooth(3, 25, el) : 0);
  hemi.intensity = 0.8 + 0.75 * day;
  hemi.color.set('#eef2f4').lerp(C('#5d6ea3'), 1 - day);
  hemi.groundColor.set('#9a8f74').lerp(C('#1b1b26'), 1 - day);
  for (const m of nightMats) m.opacity = nightK;
  for (const [m, c, k] of glows) m.emissive.set(c).multiplyScalar(k * nightK);
}

/* ---------- geometry helpers ---------- */
const V2 = (x, y) => new THREE.Vector2(x, y);
const dec = f => { const o = []; let x = 0, n = 0; for (let i = 0; i < f.length; i += 2) { x += f[i]; n += f[i + 1]; o.push([x * U, -n * U]); } return o; }; // -> [[x, z]]

class Flat { // flat ground layer of polygons in one mesh
  constructor() { this.p = []; this.i = []; this.tris = []; }
  poly(rings, keepTris) {
    const rs = rings.filter(r => r.length > 2);
    if (!rs.length) return;
    const cont = rs[0].map(p => V2(p[0], p[1])), holes = rs.slice(1).map(r => r.map(p => V2(p[0], p[1])));
    const tris = THREE.ShapeUtils.triangulateShape(cont, holes);
    const all = cont.concat(...holes), b = this.p.length / 2;
    for (const v of all) this.p.push(v.x, v.y);
    for (const t of tris) {
      this.i.push(b + t[0], b + t[1], b + t[2]);
      if (keepTris) this.tris.push([all[t[0]], all[t[1]], all[t[2]]]);
    }
  }
  strip(pts, w, off = 0) { // a flat band w wide along a line, shifted off metres sideways
    pts = pts.filter((p, k, a) => !k || Math.hypot(p[0] - a[k - 1][0], p[1] - a[k - 1][1]) > 0.05);
    const n = pts.length; if (n < 2) return;
    const h = w / 2, b = this.p.length / 2;
    for (let k = 0; k < n; k++) {
      const [x, z] = pts[k], p0 = pts[Math.max(k - 1, 0)], p1 = pts[Math.min(k + 1, n - 1)];
      let ax = k ? x - p0[0] : p1[0] - x, az = k ? z - p0[1] : p1[1] - z, bx = k < n - 1 ? p1[0] - x : ax, bz = k < n - 1 ? p1[1] - z : az;
      let l = Math.hypot(ax, az) || 1; ax /= l; az /= l; l = Math.hypot(bx, bz) || 1; bx /= l; bz /= l;
      let nx = -(az + bz), nz = ax + bx; l = Math.hypot(nx, nz);
      if (l < 1e-6) { nx = -az; nz = ax; l = 1; }
      nx /= l; nz /= l;
      const m = 1 / Math.max(nx * -az + nz * ax, 0.5);
      this.p.push(x + nx * (off + h) * m, z + nz * (off + h) * m, x + nx * (off - h) * m, z + nz * (off - h) * m);
      if (k) { const a = b + 2 * (k - 1); this.i.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
  }
  mesh(color, order, y = 0, parent = scene) {
    const n = this.p.length / 2; if (!n) return null;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) { pos[3 * k] = this.p[2 * k]; pos[3 * k + 1] = y; pos[3 * k + 2] = this.p[2 * k + 1]; nor[3 * k + 1] = 1; }
    const I = this.i, P = this.p;
    for (let k = 0; k < I.length; k += 3) { // face up
      const a = I[k], b = I[k + 1], c = I[k + 2];
      const cy = (P[2 * b + 1] - P[2 * a + 1]) * (P[2 * c] - P[2 * a]) - (P[2 * b] - P[2 * a]) * (P[2 * c + 1] - P[2 * a + 1]);
      if (cy < 0) { I[k + 1] = c; I[k + 2] = b; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setIndex(I);
    const m = new THREE.Mesh(g, parent === scene ? new THREE.MeshLambertMaterial({ color, depthWrite: false }) : flatMat(color));
    m.renderOrder = order; m.receiveShadow = true; m.matrixAutoUpdate = false;
    if (parent === scene) m.frustumCulled = false; else g.computeBoundingSphere();
    parent.add(m);
    return m;
  }
}

// Lines drawn as flat ribbons whose width is set per frame in the shader, so a river or a track
// stays at least a pixel or two wide from all of India down to a single platform.
const ribbons = []; // [material, real half width (m), min width (px)]
class Ribbon {
  constructor() { this.p = []; this.n = []; this.s = []; this.i = []; }
  line(pts) {
    pts = pts.filter((p, k, a) => !k || Math.hypot(p[0] - a[k - 1][0], p[1] - a[k - 1][1]) > 0.5);
    const n = pts.length; if (n < 2) return;
    const b = this.p.length / 3;
    for (let k = 0; k < n; k++) {
      const [x, z] = pts[k], p0 = pts[Math.max(k - 1, 0)], p1 = pts[Math.min(k + 1, n - 1)];
      let ax = k ? x - p0[0] : p1[0] - x, az = k ? z - p0[1] : p1[1] - z;
      let bx = k < n - 1 ? p1[0] - x : ax, bz = k < n - 1 ? p1[1] - z : az;
      let l = Math.hypot(ax, az) || 1; ax /= l; az /= l; l = Math.hypot(bx, bz) || 1; bx /= l; bz /= l;
      let nx = -(az + bz), nz = ax + bx; l = Math.hypot(nx, nz);
      if (l < 1e-6) { nx = -az; nz = ax; l = 1; }
      nx /= l; nz /= l;
      const m = 1 / Math.max(nx * -az + nz * ax, 0.5);
      this.p.push(x, 0, z, x, 0, z); this.n.push(nx * m, nz * m, nx * m, nz * m); this.s.push(1, -1);
      if (k) { const a = b + 2 * (k - 1); this.i.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
  }
  geometry() {
    if (!this.s.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(this.p.length).map((_, k) => k % 3 === 1 ? 1 : 0), 3));
    g.setAttribute('nrm', new THREE.Float32BufferAttribute(this.n, 2));
    g.setAttribute('side', new THREE.Float32BufferAttribute(this.s, 1));
    g.setIndex(this.i);
    return g;
  }
  mesh(color, order, half, px, opts = {}) { const g = this.geometry(); return g && ribbonMesh(g, color, order, half, px, opts); }
}
function ribbonMesh(g, color, order, half, px, { opacity = 1, off = 0, glow } = {}) {
  const mat = new THREE.MeshLambertMaterial({ color, depthWrite: false, transparent: opacity < 1, opacity });
  const u = { uHalf: { value: half }, uOff: { value: off } };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = 'attribute vec2 nrm;\nattribute float side;\nuniform float uHalf;\nuniform float uOff;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.xz += nrm * (side * uHalf + uOff);');
  };
  mat.u = u;
  const m = new THREE.Mesh(g, mat);
  m.renderOrder = order; m.receiveShadow = true; m.matrixAutoUpdate = false; m.frustumCulled = false;
  scene.add(m);
  ribbons.push([mat, half, px]);
  if (glow) glows.push([mat, ...glow]);
  return m;
}

function prism(pts, y0, y1) { // closed vertical prism from a 2D outline [[x,z],...]
  let s = 0; for (let k = 0; k < pts.length; k++) { const a = pts[k], b = pts[(k + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; }
  if (s < 0) pts = pts.slice().reverse();
  const P = [], N = [];
  const tri = (a, b, c, n) => { P.push(...a, ...b, ...c); N.push(...n, ...n, ...n); };
  for (let k = 0; k < pts.length; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[(k + 1) % pts.length], l = Math.hypot(bx - ax, bz - az) || 1;
    const n = [(bz - az) / l, 0, -(bx - ax) / l];
    tri([ax, y0, az], [bx, y1, bz], [bx, y0, bz], n); tri([ax, y0, az], [ax, y1, az], [bx, y1, bz], n);
  }
  for (const t of THREE.ShapeUtils.triangulateShape(pts.map(p => V2(p[0], p[1])), [])) {
    let [a, b, c] = t.map(i => pts[i]);
    if ((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) < 0) [b, c] = [c, b];
    tri([a[0], y1, a[1]], [b[0], y1, b[1]], [c[0], y1, c[1]], [0, 1, 0]);
    tri([a[0], y0, a[1]], [c[0], y0, c[1]], [b[0], y0, b[1]], [0, -1, 0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  return g;
}
const tmpC = new THREE.Color();
function paint(g, color) { // non-indexed geometry with one vertex colour
  if (g.index) g = g.toNonIndexed();
  if (g.attributes.uv) g.deleteAttribute('uv');
  tmpC.set(color);
  const n = g.attributes.position.count, c = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) { c[3 * k] = tmpC.r; c[3 * k + 1] = tmpC.g; c[3 * k + 2] = tmpC.b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
const box = (w, h, l, x, y, z) => new THREE.BoxGeometry(w, h, l).translate(x, y + h / 2, z);
function inside(ring, x, z) { // point in polygon, ring [[x,z]...]
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) r = !r;
  }
  return r;
}

/* ---------- what's where: track lookup, land mask ---------- */
const TRK = new Map(), TCELL = 500;
function addTrack(ax, az, bx, bz, link = 0) { // file the segment under every 500 m cell it passes through
  const seg = [ax, az, bx, bz, link], n = Math.ceil(Math.hypot(bx - ax, bz - az) / 250);
  for (let i = 0; i <= n; i++) {
    const k = Math.floor((ax + (bx - ax) * i / n) / TCELL) * 1e5 + Math.floor((az + (bz - az) * i / n) / TCELL);
    let a = TRK.get(k); if (!a) TRK.set(k, a = []);
    if (a[a.length - 1] !== seg) a.push(seg);
  }
}
function nearTrack(x, z, r) {
  const cx = Math.floor(x / TCELL), cz = Math.floor(z / TCELL);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const a = TRK.get((cx + i) * 1e5 + cz + j); if (!a) continue;
    for (const [ax, az, bx, bz] of a) {
      const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz, t = L ? clamp(((x - ax) * dx + (z - az) * dz) / L, 0, 1) : 0;
      if (Math.hypot(x - ax - t * dx, z - az - t * dz) < r) return true;
    }
  }
  return false;
}
function trackDir(x, z) { // heading of the nearest mapped track within 80 m, or null
  const cx = Math.floor(x / TCELL), cz = Math.floor(z / TCELL);
  let best = null, bd = 80;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [ax, az, bx, bz, link] of TRK.get((cx + i) * 1e5 + cz + j) || []) {
    const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz, t = L ? clamp(((x - ax) * dx + (z - az) * dz) / L, 0, 1) : 0, d = Math.hypot(x - ax - t * dx, z - az - t * dz) + link * 60;
    if (L > 1 && d < bd) { bd = d; best = Math.atan2(dx, dz); }
  }
  return best;
}
let LAND = null;
function landMask(polys, holes, b) { // India drawn into a 1.5 km grid, lakes cut out
  const s = 1500, w = Math.ceil((b[2] - b[0]) / s), h = Math.ceil((b[3] - b[1]) / s);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const path = list => { g.beginPath(); for (const p of list) for (const r of p) r.forEach(([x, z], k) => g[k ? 'lineTo' : 'moveTo']((x - b[0]) / s, (z - b[1]) / s)); };
  g.fillStyle = '#fff'; path(polys); g.fill('evenodd');
  g.fillStyle = '#000'; path(holes); g.fill('evenodd');
  const px = g.getImageData(0, 0, w, h).data, d = new Uint8Array(w * h);
  for (let k = 0; k < d.length; k++) d[k] = px[4 * k];
  LAND = { x0: b[0], z0: b[1], s, w, h, d };
}
const isLand = (x, z) => { if (!LAND) return false; const i = Math.floor((x - LAND.x0) / LAND.s), j = Math.floor((z - LAND.z0) / LAND.s); return i >= 0 && j >= 0 && i < LAND.w && j < LAND.h && LAND.d[j * LAND.w + i] > 127; };
const hash = (i, j, k = 0) => { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1442695041); h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
function noise(x, z) { // smooth value noise, 0..1
  const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  return (hash(i, j, 9) * (1 - a) + hash(i + 1, j, 9) * a) * (1 - b) + (hash(i, j + 1, 9) * (1 - a) + hash(i + 1, j + 1, 9) * a) * b;
}

// trees, planted only around the camera when you are close enough to see them
const TREES = 6000;
const crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ flatShading: true }), TREES);
const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.35, 1, 5).translate(0, 0.5, 0), new THREE.MeshLambertMaterial({ color: '#7a6450' }), TREES);
crowns.castShadow = crowns.receiveShadow = true; crowns.count = trunks.count = 0; crowns.frustumCulled = trunks.frustumCulled = false;
scene.add(crowns, trunks);
let planted = null;
function plantTrees(tx, tz) {
  planted = [tx, tz];
  const W = 3400, cell = 60, greens = ['#6f9a4c', '#7fa755', '#5f8a43', '#8aae5c', '#739b52'].map(C);
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3();
  let n = 0;
  for (let i = Math.floor((tx - W) / cell); i <= Math.floor((tx + W) / cell) && n < TREES; i++) for (let j = Math.floor((tz - W) / cell); j <= Math.floor((tz + W) / cell) && n < TREES; j++) {
    const x = (i + hash(i, j, 1)) * cell, z = (j + hash(i, j, 2)) * cell;
    if (hash(i, j) > 0.7 * noise(x / 700, z / 700) ** 2 + 0.05) continue;  // groves and open fields
    if (!isLand(x, z) || nearTrack(x, z, 16)) continue;
    const s = 2.6 + hash(i, j, 3) * 3.4, h = 2 + hash(i, j, 4) * 2.5;
    q.setFromAxisAngle(up, hash(i, j, 5) * 6);
    M.compose(v.set(x, h + s * 0.8, z), q, sc.set(s, s * 1.05, s)); crowns.setMatrixAt(n, M); crowns.setColorAt(n, greens[Math.floor(hash(i, j, 6) * 5)]);
    M.compose(v.set(x, 0, z), q, sc.set(1, h + s * 0.3, 1)); trunks.setMatrixAt(n, M);
    n++;
  }
  crowns.count = trunks.count = n;
  crowns.instanceMatrix.needsUpdate = trunks.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
}

/* ---------- close-up map from OpenStreetMap (OpenFreeMap vector tiles) ---------- */
// the same Lambert conic as tools/build_data.py, so tiles line up with everything else
const LCC = (() => {
  const R = 6371000, p1 = 12.5 * D2R, p2 = 35.2 * D2R, p0 = 22 * D2R;
  const n = Math.log(Math.cos(p1) / Math.cos(p2)) / Math.log(Math.tan(Math.PI / 4 + p2 / 2) / Math.tan(Math.PI / 4 + p1 / 2));
  const RF = R * Math.cos(p1) * Math.tan(Math.PI / 4 + p1 / 2) ** n / n;
  return { n, RF, r0: RF / Math.tan(Math.PI / 4 + p0 / 2) ** n, l0: 80 };
})();
const toXZ = (lon, lat) => { const r = LCC.RF / Math.tan(Math.PI / 4 + lat * D2R / 2) ** LCC.n, t = LCC.n * (lon - LCC.l0) * D2R; return [r * Math.sin(t), r * Math.cos(t) - LCC.r0]; };
const toLonLat = (x, z) => { const r = Math.hypot(x, LCC.r0 + z), t = Math.atan2(x, LCC.r0 + z); return [LCC.l0 + t / LCC.n / D2R, (2 * Math.atan((LCC.RF / r) ** (1 / LCC.n)) - Math.PI / 2) / D2R]; };
console.assert((([lo, la]) => Math.abs(lo - 77.2196) < 1e-7 && Math.abs(la - 28.643) < 1e-7)(toLonLat(...toXZ(77.2196, 28.643))), 'projection round trip');

function readTile(buf) { // a minimal Mapbox Vector Tile decoder: { layerName: [{ type, props, rings }] }
  const b = new Uint8Array(buf), td = new TextDecoder(), out = {};
  let p = 0;
  const varint = () => { let v = 0, s = 0, c; do { c = b[p++]; v += (c & 0x7f) * 2 ** s; s += 7; } while (c & 0x80); return v; };
  const skip = t => { if (t === 0) varint(); else if (t === 1) p += 8; else if (t === 2) p += varint(); else if (t === 5) p += 4; };
  const str = () => { const l = varint(), v = td.decode(b.subarray(p, p + l)); p += l; return v; };
  while (p < b.length) {
    const k = varint(); if (k !== 0x1a) { skip(k & 7); continue; } // field 3: layer
    const end = varint() + p, keys = [], vals = [], feats = [];
    let name = '';
    while (p < end) {
      const h = varint(), f = h >> 3, t = h & 7;
      if (f === 1 && t === 2) name = str();
      else if (f === 2 && t === 2) {
        const fe = varint() + p, ft = { type: 0, tags: [], geom: [] };
        while (p < fe) {
          const h2 = varint(), f2 = h2 >> 3, t2 = h2 & 7;
          if ((f2 === 2 || f2 === 4) && t2 === 2) { const pe = varint() + p, a = f2 === 2 ? ft.tags : ft.geom; while (p < pe) a.push(varint()); }
          else if (f2 === 3 && t2 === 0) ft.type = varint(); else skip(t2);
        }
        feats.push(ft);
      } else if (f === 3 && t === 2) keys.push(str());
      else if (f === 4 && t === 2) {
        const ve = varint() + p; let v = null;
        while (p < ve) {
          const h3 = varint(), f3 = h3 >> 3, t3 = h3 & 7, dv = new DataView(b.buffer, b.byteOffset + p);
          if (f3 === 1) v = str();
          else if (f3 === 2) { v = dv.getFloat32(0, true); p += 4; } else if (f3 === 3) { v = dv.getFloat64(0, true); p += 8; }
          else if (f3 === 4 || f3 === 5) v = varint(); else if (f3 === 6) { const z = varint(); v = z % 2 ? -(z + 1) / 2 : z / 2; }
          else if (f3 === 7) v = !!varint(); else skip(t3);
        }
        vals.push(v);
      } else skip(t);
    }
    out[name] = feats.map(ft => { const props = {}; for (let i = 0; i < ft.tags.length; i += 2) props[keys[ft.tags[i]]] = vals[ft.tags[i + 1]]; return { type: ft.type, props, rings: mvtGeom(ft.geom) }; });
  }
  return out;
}
function mvtGeom(g) { // command stream -> rings (polygons) or lines, in tile units
  const rings = []; let x = 0, y = 0, cur = null;
  for (let i = 0; i < g.length;) {
    const c = g[i++], id = c & 7, n = c >> 3;
    if (id === 7) continue; // ClosePath: rings are closed implicitly
    for (let k = 0; k < n; k++) {
      const dx = g[i++], dy = g[i++]; x += (dx >>> 1) ^ -(dx & 1); y += (dy >>> 1) ^ -(dy & 1);
      if (id === 1) rings.push(cur = [[x, y]]); else cur.push([x, y]);
    }
  }
  return rings;
}
const ringArea = r => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a / 2; };
function polygons(rings) { // MVT polygon rings -> [[outer, ...holes], ...]; outer rings have positive area
  const out = [];
  for (const r of rings) { if (r.length < 3) continue; const a = ringArea(r); if (a > 0) out.push([r]); else if (out.length && a < 0) out[out.length - 1].push(r); }
  return out;
}

const DETAIL = 9000, TILE_Z = 14;
const LANDCOVER = { wood: '#86a565', forest: '#86a565', grass: '#adc386', farmland: '#cfcd94', wetland: '#a5bea0', sand: '#e6d6a5', rock: '#bdb6a8', ice: '#eef2f4' };
const LANDUSE = { residential: '#e3dbc8', suburb: '#e3dbc8', neighbourhood: '#e3dbc8', village: '#e2d9c4', commercial: '#e6d5cb', retail: '#e8d2c7', industrial: '#dbd5cf', railway: '#d4cdc2',
  cemetery: '#b9c9a5', hospital: '#ead6d1', school: '#e8ddc0', university: '#e8ddc0', college: '#e8ddc0', kindergarten: '#e8ddc0', military: '#d7d2c2', stadium: '#bfd49c',
  pitch: '#b2cd86', playground: '#c0d698', track: '#d9c4a8', quarry: '#d1c8b7', garages: '#dbd5ca', bus_station: '#ddd6cc', zoo: '#b8cf92', theme_park: '#d9cfb0' };
const ROADS = { motorway: [15, '#8c8e92'], trunk: [13, '#8f9195'], primary: [11, '#94969a'], secondary: [9, '#9b9c9e'], tertiary: [7.5, '#a3a39f'], minor: [5.5, '#aaa8a1'],
  service: [3.5, '#b0ada5'], track: [2.6, '#bfae8f'], path: [1.4, '#c9bea7'], busway: [7, '#a3a39f'], raceway: [9, '#9b9c9e'] };
const WATERWAY = { river: 22, canal: 12, stream: 3.5, drain: 2.5, ditch: 1.5 };
const flatMats = new Map(), flatMat = c => flatMats.get(c) || flatMats.set(c, new THREE.MeshLambertMaterial({ color: c, depthWrite: false })).get(c);
const bldMat = new THREE.MeshLambertMaterial({ vertexColors: true });
glows.push([bldMat, '#ffd59a', 0.09]); // windows after dark
const lampTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,240,205,1)'); r.addColorStop(0.18, 'rgba(255,214,150,.75)'); r.addColorStop(1, 'rgba(255,190,110,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
const lampMat = new THREE.PointsMaterial({ map: lampTex, size: 46, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
nightMats.push(lampMat);
const crownGeo = new THREE.IcosahedronGeometry(1, 0), trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 1, 5).translate(0, 0.5, 0);
const crownMat = new THREE.MeshLambertMaterial({ flatShading: true }), trunkMat = new THREE.MeshLambertMaterial({ color: '#7a6450' });

const tiles = new Map(); // "x/y" -> { x, y, group, rails, names, state: 0 new, 1 loading, 2 ready, 3 failed }
let tileURL = Q.get('tiles'), tileErrs = 0, loadingTiles = 0, detailOn = false, lastTileCheck = 0;
async function tileTemplate() {
  if (!tileURL) tileURL = (await (await fetch('https://tiles.openfreemap.org/planet')).json()).tiles[0];
  return tileURL;
}
function updateTiles(T, camDist) {
  const on = camDist < DETAIL && tileErrs < 8; // stop asking after repeated failures (offline, or a host that blocks it)
  if (on && T - lastTileCheck > 400) { lastTileCheck = T; requestTiles(camDist); }
  let any = false;
  for (const t of tiles.values()) { const v = on && t.want && t.state === 2; if (t.group) t.group.visible = v; any ||= v; }
  detailOn = any;
}
function requestTiles(camDist) {
  const [lon, lat] = toLonLat(controls.target.x, controls.target.z), n = 2 ** TILE_Z;
  const fx = (lon + 180) / 360 * n, fy = (1 - Math.log(Math.tan(lat * D2R) + 1 / Math.cos(lat * D2R)) / Math.PI) / 2 * n;
  const size = 40075016 * Math.cos(lat * D2R) / n, r = Math.min(2, Math.ceil((camDist * 1.3 + 800) / size)), now = performance.now(), todo = [];
  for (const t of tiles.values()) t.want = false;
  for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
    const x = Math.floor(fx) + dx, y = Math.floor(fy) + dy, k = x + '/' + y;
    let t = tiles.get(k); if (!t) tiles.set(k, t = { x, y, k, group: null, rails: [], names: [], state: 0 });
    t.want = true; t.used = now;
    if (!t.state) todo.push([Math.hypot(x + 0.5 - fx, y + 0.5 - fy), t]);
  }
  todo.sort((a, b) => a[0] - b[0]);
  for (const [, t] of todo) { if (loadingTiles >= 3) break; loadTile(t); }
  if (tiles.size > 60) for (const t of [...tiles.values()].filter(t => !t.want && t.state !== 1).sort((a, b) => a.used - b.used).slice(0, tiles.size - 60)) dropTile(t);
}
async function loadTile(t) {
  t.state = 1; loadingTiles++;
  try {
    const r = await fetch((await tileTemplate()).replace('{z}', TILE_Z).replace('{x}', t.x).replace('{y}', t.y));
    if (!r.ok) { t.state = 3; if (r.status >= 500) tileErrs++; return; } // a missing tile is just empty map
    let buf = await r.arrayBuffer();
    const u = new Uint8Array(buf);
    if (u[0] === 0x1f && u[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    if (!tiles.has(t.k)) return; // dropped while loading
    buildTile(t, readTile(buf)); t.state = 2; rebuildRailGrid();
  } catch (e) { console.warn('map tile', t.k, e); t.state = 3; tileErrs++; }
  finally { loadingTiles--; }
}
function dropTile(t) {
  if (t.group) { scene.remove(t.group); t.group.traverse(o => o.geometry?.dispose()); }
  for (const nm of t.names) nm.el?.remove();
  tiles.delete(t.k); rebuildRailGrid();
}

function addBuilding(B, pts, h, wall) { // walls and a flat roof into one buffer
  if (ringArea(pts) < 0) pts = pts.slice().reverse();
  const cw = tmpC.set(wall), wr = cw.r, wg = cw.g, wb = cw.b, rr = Math.min(1, wr * 1.06), rg = Math.min(1, wg * 1.06), rb = Math.min(1, wb * 1.06);
  for (let k = 0; k < pts.length; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[(k + 1) % pts.length], l = Math.hypot(bx - ax, bz - az) || 1, nx = (bz - az) / l, nz = -(bx - ax) / l, b = B.p.length / 3;
    B.p.push(ax, 0, az, bx, 0, bz, bx, h, bz, ax, h, az);
    for (let j = 0; j < 4; j++) { B.n.push(nx, 0, nz); B.c.push(wr, wg, wb); }
    B.i.push(b, b + 2, b + 1, b, b + 3, b + 2);
  }
  const b = B.p.length / 3;
  for (const [x, z] of pts) { B.p.push(x, h, z); B.n.push(0, 1, 0); B.c.push(rr, rg, rb); }
  for (const t of THREE.ShapeUtils.triangulateShape(pts.map(p => V2(p[0], p[1])), [])) {
    let [i, j, k] = t; const a = pts[i], q = pts[j], c = pts[k];
    if ((q[1] - a[1]) * (c[0] - a[0]) - (q[0] - a[0]) * (c[1] - a[1]) < 0) [j, k] = [k, j];
    B.i.push(b + i, b + j, b + k);
  }
}
function buildTile(t, L) {
  const n = 2 ** TILE_Z, xz = ([px, py]) => toXZ((t.x + px / 4096) / n * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (t.y + py / 4096) / n))) / D2R);
  const G = t.group = new THREE.Group(); G.visible = false; scene.add(G);
  const polys = (layer, pick) => { const by = new Map(); for (const f of L[layer] || []) { const c = pick(f.props); if (!c || f.type !== 3) continue; let fl = by.get(c); if (!fl) by.set(c, fl = new Flat()); for (const pg of polygons(f.rings)) fl.poly(pg.map(r => r.map(xz)), true); } return by; };
  const trees = [];
  const plant = (fl, per) => { for (const [a, b, c] of fl.tris) { const area = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2; for (let m = area / per; m > 0 && trees.length < 3000; m--) if (rnd() < m) { let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; } trees.push([a.x + u * (b.x - a.x) + v * (c.x - a.x), a.y + u * (b.y - a.y) + v * (c.y - a.y)]); } } };
  for (const [c, fl] of polys('landcover', p => LANDCOVER[p.class] || LANDCOVER[p.subclass])) { fl.mesh(c, -26.95, 0, G); plant(fl, c === LANDCOVER.wood ? 220 : c === LANDCOVER.farmland ? 9000 : 1400); }
  for (const [c, fl] of polys('landuse', p => LANDUSE[p.class])) fl.mesh(c, -26.9, 0, G);
  for (const [, fl] of polys('park', () => '#b5c98e')) { fl.mesh('#b5c98e', -26.85, 0, G); plant(fl, 500); }
  for (const [, fl] of polys('aeroway', p => p.class)) fl.mesh('#9fa1a3', -26.82, 0, G);
  for (const [, fl] of polys('water', () => COL.water)) fl.mesh(COL.water, -26.8, 0, G);

  const ww = new Flat(), roads = new Map(), rail = new Flat(), steel = new Flat(), lamps = [];
  for (const f of L.waterway || []) if (f.type === 2 && f.props.brunnel !== 'tunnel') for (const r of f.rings) ww.strip(r.map(xz), WATERWAY[f.props.class] || 3);
  ww.mesh(COL.water, -24.9, 0, G);
  for (const f of L.transportation || []) {
    if (f.type !== 2 || f.props.brunnel === 'tunnel') continue;
    const cls = f.props.class;
    if (cls === 'rail' || cls === 'transit') {
      if (f.props.service || /subway|tram|monorail|funicular/.test(f.props.subclass || '')) continue; // sidings and city rail stay out of the main line
      for (const r of f.rings) { const pts = r.map(xz); rail.strip(pts, 5); steel.strip(pts, 0.18, -0.75); steel.strip(pts, 0.18, 0.75); for (let k = 1; k < pts.length; k++) t.rails.push([...pts[k - 1], ...pts[k]]); }
      continue;
    }
    const R = ROADS[cls]; if (!R) continue;
    let fl = roads.get(cls); if (!fl) roads.set(cls, fl = new Flat());
    for (const r of f.rings) {
      const pts = r.map(xz); fl.strip(pts, R[0]);
      const gap = { motorway: 40, trunk: 40, primary: 40, secondary: 45, tertiary: 55, minor: 70 }[cls];
      if (gap && lamps.length < 9000) for (let k = 1; k < pts.length; k++) { // street lamps on both sides
        const [ax, az] = pts[k - 1], [bx, bz] = pts[k], l = Math.hypot(bx - ax, bz - az), nx = (bz - az) / l, nz = -(bx - ax) / l, o = R[0] / 2 + 1.2;
        for (let d = gap / 2; d < l; d += gap) { const x = ax + (bx - ax) * d / l, z = az + (bz - az) * d / l, s = (Math.floor(d / gap) % 2) * 2 - 1; lamps.push(x + nx * o * s, 8, z + nz * o * s); }
      }
    }
  }
  for (const [cls, fl] of roads) fl.mesh(ROADS[cls][1], cls === 'motorway' || cls === 'trunk' ? -24.4 : cls === 'primary' || cls === 'secondary' ? -24.5 : -24.6, 0, G);
  rail.mesh(COL.rail, -21.6, 0, G); steel.mesh(COL.steel, -21.55, 0.02, G);
  if (lamps.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(lamps, 3)); g.computeBoundingSphere(); const p = new THREE.Points(g, lampMat); p.renderOrder = 8; G.add(p); }

  const B = { p: [], n: [], c: [], i: [] };
  for (const f of L.building || []) {
    if (f.type !== 3 || f.props.hide_3d) continue;
    for (const pg of polygons(f.rings)) {
      const pts = pg[0].map(xz); if (pts.length < 3) continue;
      const hs = Math.abs(Math.round(pts[0][0] * 3 + pts[0][1] * 7)), rh = f.props.render_height;
      const h = rh > 5 ? Math.min(rh, 300) : 3.5 + (hs % 4) * 3; // most Indian buildings have no height on the map: give them one to four floors
      addBuilding(B, pts, h, CITY[hs % CITY.length]);
    }
  }
  if (B.i.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(B.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(B.c, 3));
    g.setIndex(B.i); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, bldMat); m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; G.add(m);
  }
  if (trees.length) {
    const cr = new THREE.InstancedMesh(crownGeo, crownMat, trees.length), tk = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3(), greens = ['#6f9a4c', '#7fa755', '#5f8a43', '#8aae5c', '#739b52'].map(C);
    trees.forEach(([x, z], k) => {
      const s = 2.4 + rnd() * 3, h = 2 + rnd() * 2.5; q.setFromAxisAngle(up, rnd() * 6);
      M.compose(v.set(x, h + s * 0.8, z), q, sc.set(s, s * 1.05, s)); cr.setMatrixAt(k, M); cr.setColorAt(k, greens[k % 5]);
      M.compose(v.set(x, 0, z), q, sc.set(1, h + s * 0.3, 1)); tk.setMatrixAt(k, M);
    });
    cr.castShadow = true; cr.computeBoundingSphere(); tk.computeBoundingSphere(); G.add(cr, tk);
  }
  for (const f of L.place || []) if (f.props.name && /suburb|quarter|neighbourhood|village|hamlet|town|city/.test(f.props.class) && f.rings[0]) {
    const [x, z] = xz(f.rings[0][0]); t.names.push({ x, z, name: f.props['name:en'] || f.props.name_en || f.props.name, el: null });
  }
}

// trains near the camera ride on the mapped track: a grid of the tiles' rail segments to snap to
const RCELL = 150; let railGrid = new Map(), railVer = 0;
function rebuildRailGrid() {
  railGrid = new Map(); railVer++;
  for (const t of tiles.values()) if (t.state === 2) for (const s of t.rails) {
    const n = Math.ceil(Math.hypot(s[2] - s[0], s[3] - s[1]) / 75);
    for (let i = 0; i <= n; i++) { const k = Math.floor((s[0] + (s[2] - s[0]) * i / n) / RCELL) * 1e6 + Math.floor((s[1] + (s[3] - s[1]) * i / n) / RCELL); let a = railGrid.get(k); if (!a) railGrid.set(k, a = []); if (a[a.length - 1] !== s) a.push(s); }
  }
}
function snapRail(x, z, r, out) { // nearest point on mapped track within r metres -> out [x, z, dirx, dirz]
  const m = Math.ceil(r / RCELL), cx = Math.floor(x / RCELL), cz = Math.floor(z / RCELL);
  let bd = r, hit = false;
  for (let i = -m; i <= m; i++) for (let j = -m; j <= m; j++) for (const [ax, az, bx, bz] of railGrid.get((cx + i) * 1e6 + cz + j) || []) {
    const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz; if (L < 0.01) continue;
    const u = clamp(((x - ax) * dx + (z - az) * dz) / L, 0, 1), px = ax + u * dx, pz = az + u * dz, d = Math.hypot(x - px, z - pz);
    if (d < bd) { bd = d; hit = true; const l = Math.sqrt(L); out[0] = px; out[1] = pz; out[2] = dx / l; out[3] = dz / l; }
  }
  return hit;
}
const SN = [0, 0, 0, 0], SN2 = [0, 0, 0, 0];
const stXZ = st => { // a station's spot on the mapped track when the close-up map is on
  if (!detailOn) return [st.x, st.z];
  if (st.snapV !== railVer) { st.snapV = railVer; st.sp = snapRail(st.x, st.z, 800, SN2) ? [SN2[0], SN2[1]] : [st.x, st.z]; }
  return st.sp;
};

/* ---------- the map ---------- */
const COL = { sea: '#9cc6d2', slab: '#8c7b63', other: '#ddd6c2', india: '#cdd0a2', sand: '#e6d4a2', deccan: '#d3c998', tibet: '#d2c8b0', mangrove: '#a3b886',
  urban: '#e4dcc8', water: '#8cc0d2', border: '#8a826a', state: '#a69f86', rail: '#665a50', link: '#8a7d70', steel: '#d9d5cf' };
const CITY = ['#f1e7d6', '#ecdcc4', '#e5d3bb', '#f5f0e6', '#e8dccb', '#efdcc2', '#e0cfbb', '#f3e5d0', '#eed6cb', '#e9e5d9', '#dfe3e2', '#f0d9b5'];
const places = [], VIEWS = {};
let BOUNDS = [-2e6, -2e6, 2e6, 2e6]; // camera target limits x0, z0, x1, z1
const railMats = {};

function buildMap(M) {
  // the slab: a block of earth with the sea on top, India and its neighbours on the sea
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
  const india = M.india.map(p => p.map(dec)), land = M.land.map(p => p.map(dec));
  for (const p of india) for (const [x, z] of p[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const ix = [x0, z0, x1, z1];
  for (const p of land) for (const [x, z] of p[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const W = x1 - x0, D = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, depth = 90e3;
  const slab = new THREE.Mesh(new THREE.BoxGeometry(W, depth, D).translate(cx, -depth / 2 - 30, cz), [
    ...[0, 1].map(() => new THREE.MeshLambertMaterial({ color: COL.slab })), new THREE.MeshLambertMaterial({ color: COL.sea }),
    new THREE.MeshLambertMaterial({ color: '#4d4236' }), ...[0, 1].map(() => new THREE.MeshLambertMaterial({ color: COL.slab }))]);
  slab.receiveShadow = true; slab.renderOrder = -40; scene.add(slab);
  const sea = new Flat(); sea.poly([[[x0, z0], [x1, z0], [x1, z1], [x0, z1]]]); sea.mesh(COL.sea, -31);
  BOUNDS = [x0 + 20e3, z0 + 20e3, x1 - 20e3, z1 - 20e3];
  VIEWS.india = [[(ix[0] + ix[2]) / 2, (ix[1] + ix[3]) / 2 + 60e3], Math.max(ix[3] - ix[1], (ix[2] - ix[0]) / Math.min(camera.aspect, 1.6)) / 0.62, 0.62, 0];

  const layer = (list, color, order, keep) => { const f = new Flat(); for (const r of list) f.poly(r, keep); f.m = f.mesh(color, order); return f; };
  layer(land, COL.other, -30);
  layer(india, COL.india, -29);
  for (const k of ['tibet', 'deccan', 'sand', 'mangrove']) layer(M.tints.filter(t => t[0] === k).map(t => t.slice(1).map(dec)), COL[k], -28);
  const urban = M.urban.map(p => p.map(dec));
  glow(layer(urban, COL.urban, -27).m, '#ffcf8a', 0.14);
  layer(M.lakes.map(p => p.map(dec)), COL.water, -26);

  const rv = [new Ribbon(), new Ribbon(), new Ribbon()];
  for (const r of M.rivers) rv[r[0] - 1].line(dec(r.slice(1)));
  rv.forEach((r, k) => r.mesh(COL.water, -25, [100, 220, 380][k], [0.9, 1.3, 2][k]));
  const st = new Ribbon(); for (const l of M.states) st.line(dec(l)); st.mesh(COL.state, -24, 0, 0.9, { opacity: 0.75 });
  const bd = new Ribbon(); for (const l of M.border) bd.line(dec(l)); bd.mesh(COL.border, -23, 0, 1.6);

  // railway: ballast everywhere, steel rails up close, straight dashes where the track isn't mapped
  const rail = new Ribbon(), link = new Ribbon();
  for (const c of M.rail) {
    let id = 0; const pts = c.map(d => { id += d; return [PTS[2 * id], PTS[2 * id + 1]]; });
    rail.line(pts); for (let k = 1; k < pts.length; k++) addTrack(...pts[k - 1], ...pts[k]);
  }
  for (const [a, b] of M.links) { link.line([[PTS[2 * a], PTS[2 * a + 1]], [PTS[2 * b], PTS[2 * b + 1]]]); addTrack(PTS[2 * a], PTS[2 * a + 1], PTS[2 * b], PTS[2 * b + 1], 1); }
  landMask(india, M.lakes.map(p => p.map(dec)), [ix[0] - 30e3, ix[1] - 30e3, ix[2] + 30e3, ix[3] + 30e3]);
  railMats.link = link.mesh(COL.link, -22, 3.5, 1.3, { opacity: 0.8 });
  const g = rail.geometry();
  railMats.ballast = ribbonMesh(g, COL.rail, -21, 3.5, 1.6);
  railMats.steel = [ribbonMesh(g, COL.steel, -20, 0.09, 0.7, { off: -0.75 }), ribbonMesh(g, COL.steel, -20, 0.09, 0.7, { off: 0.75 })];

  buildHills(M.hills);
  buildTowns(M.towns, urban);
  buildStations();
  for (const [x, n, name] of M.labels) places.push({ x: x * U, z: -n * U, name, kind: 'land', min: 9e5, max: 1e9 });
  for (const t of M.towns) {
    const pop = t[2], name = t[3];
    VIEWS[name] = VIEWS[name] || [[t[0] * U, -t[1] * U], 30e3, 0.9, 0];
    places.push({ x: t[0] * U, z: -t[1] * U, name, kind: pop > 4000 ? 'big' : '', max: pop > 4000 ? 1e9 : pop > 1500 ? 5e6 : pop > 700 ? 2.2e6 : pop > 300 ? 9e5 : 4e5, min: 0, pop });
  }
}
const glow = (mesh, c, k) => mesh && glows.push([mesh.material, c, k]);

function buildHills(H) {
  if (!H.length) return;
  const cone = new THREE.ConeGeometry(1, 1, 7, 1).translate(0, 0.5, 0), cap = new THREE.ConeGeometry(0.43, 0.43, 7, 1).translate(0, 0.795, 0);
  const mat = new THREE.MeshLambertMaterial({ flatShading: true });
  const hills = new THREE.InstancedMesh(cone, mat, H.length), snowy = H.filter(h => h[4]);
  const caps = new THREE.InstancedMesh(cap, new THREE.MeshLambertMaterial({ color: '#f7f8fa', flatShading: true }), snowy.length);
  const M4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), s = new THREE.Vector3();
  const rock = ['#9b8f74', '#8f8670', '#a39679', '#8a7f68'].map(C), green = ['#9aa673', '#8f9e69', '#a5ad7b', '#93a16c'].map(C);
  let j = 0;
  H.forEach(([x, n, h, r, snow], k) => {
    q.setFromAxisAngle(up, rnd() * 7); M4.compose(v.set(x * U, 0, -n * U), q, s.set(r * U, h * U, r * U));
    hills.setMatrixAt(k, M4); hills.setColorAt(k, (snow ? rock : green)[k % 4]);
    if (snow) caps.setMatrixAt(j++, M4);
  });
  for (const m of [hills, caps]) { m.castShadow = m.receiveShadow = true; scene.add(m); }
}

let buildings = null;
function buildTowns(towns, urban) {
  const polys = urban.map(p => { const r = p[0]; let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const [x, z] of r) { a = Math.min(a, x); b = Math.min(b, z); c = Math.max(c, x); d = Math.max(d, z); } return [r, a, b, c, d]; });
  const spots = [];
  for (const [tx, tn, pop] of towns) {
    if (pop < 250) continue;
    const X = tx * U, Z = -tn * U, R = 220 * pop ** 0.42, want = Math.min(2400, Math.round(10 * pop ** 0.55));
    const mine = polys.filter(p => p[1] < X + R && p[3] > X - R && p[2] < Z + R && p[4] > Z - R);
    if (!mine.length) continue;
    for (let got = 0, tries = 0; got < want && tries < want * 5; tries++) {
      const a = rnd() * 7, d = R * Math.sqrt(-Math.log(1 - rnd() * 0.98)) * 0.55, x = X + Math.cos(a) * d, z = Z + Math.sin(a) * d;
      if (!mine.some(p => x > p[1] && x < p[3] && z > p[2] && z < p[4] && inside(p[0], x, z))) continue;
      const core = Math.exp(-3 * d / R), w = 10 + rnd() * 22, l = 10 + rnd() * 22, h = (5 + rnd() ** 3 * 16) * (1 + (pop > 5000 ? 3 : 1.4) * core);
      if (nearTrack(x, z, 28 + Math.max(w, l))) continue;
      spots.push([x, z, w, l, h, rnd() * 3]); got++;
    }
  }
  if (!spots.length) return;
  const mat = new THREE.MeshLambertMaterial();
  buildings = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), mat, spots.length);
  const M4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), s = new THREE.Vector3();
  spots.forEach(([x, z, w, d, h, a], k) => {
    q.setFromAxisAngle(up, a); M4.compose(v.set(x, 0, z), q, s.set(w, h, d));
    buildings.setMatrixAt(k, M4); buildings.setColorAt(k, C(CITY[k % CITY.length]));
  });
  buildings.castShadow = buildings.receiveShadow = true; scene.add(buildings);
  glows.push([mat, '#ffc27a', 0.22]);
}

let platforms = null, stnDots = null;
function buildStations() { // platform with a yellow edge, a canopy on pillars, and a cream station building with a red roof
  for (const st of ST) st.hd = trackDir(st.x, st.z) ?? st.hd;
  const taken = new Map(), cell = (x, z) => Math.floor(x / 1000) * 1e5 + Math.floor(z / 1000);
  const list = ST.filter(s => s.n > 0).sort((a, b) => b.n - a.n).filter(st => { // stations on top of each other share one building
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of taken.get(cell(st.x, st.z) + i * 1e5 + j) || []) if (Math.hypot(o.x - st.x, o.z - st.z) < 400) return false;
    const k = cell(st.x, st.z); (taken.get(k) || taken.set(k, []).get(k)).push(st); return true;
  });
  const cube = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const mk = (color, n) => { const m = new THREE.InstancedMesh(cube, new THREE.MeshLambertMaterial({ color }), n); m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
  const busy = list.filter(st => st.n > 30).length;
  const plat = mk('#d9d2c3', list.length), edge = mk('#e3c13a', list.length), roof = mk('#8f969d', busy), pil = mk('#6e737a', busy * 36), hall = mk('#ead9b6', list.length), top = mk('#a5432f', list.length);
  const M4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), s = new THREE.Vector3();
  let r = 0, pi = 0;
  list.forEach((st, k) => {
    const hd = st.hd ?? 0, L = st.n > 60 ? 620 : st.n > 15 ? 420 : 260, nx = Math.cos(hd), nz = -Math.sin(hd), ux = Math.sin(hd), uz = Math.cos(hd);
    const at = (o, a = 0) => v.set(st.x + nx * o + ux * a, 0, st.z + nz * o + uz * a); // o metres off the track, a along it
    const hh = st.n > 60 ? 14 : 8, hl = Math.min(L * 0.4, 120);
    q.setFromAxisAngle(up, hd);
    M4.compose(at(10), q, s.set(8, 1.0, L)); plat.setMatrixAt(k, M4);
    M4.compose(at(6.3), q, s.set(0.6, 1.02, L)); edge.setMatrixAt(k, M4);
    M4.compose(at(24), q, s.set(16, hh, hl)); hall.setMatrixAt(k, M4);
    M4.compose(at(24).setY(hh), q, s.set(18, 0.8, hl + 2)); top.setMatrixAt(k, M4);
    if (st.n > 30) {
      const cl = L * 0.5, np = st.n > 60 ? 18 : 12;
      M4.compose(at(10).setY(5), q, s.set(7.5, 0.35, cl)); roof.setMatrixAt(r++, M4);
      for (let j = 0; j < np; j++) for (const o of [8, 12]) { M4.compose(at(o, -cl / 2 + cl * (j + 0.5) / np).setY(1), q, s.set(0.3, 4, 0.3)); pil.setMatrixAt(pi++, M4); }
    }
  });
  pil.count = pi;
  glows.push([hall.material, '#ffd9a0', 0.5], [plat.material, '#fff3cf', 0.25]);
  platforms = [plat, edge, roof, pil, hall, top];

  // a small square for every station, so you can find them from further out
  const all = ST.filter(s => s.n > 0), g = new THREE.BufferGeometry(), pos = new Float32Array(all.length * 3);
  all.forEach((st, k) => { pos[3 * k] = st.x; pos[3 * k + 1] = 200; pos[3 * k + 2] = st.z; });
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  stnDots = new THREE.Points(g, new THREE.PointsMaterial({ color: '#b5523b', size: 3.5 * pixelRatio, sizeAttenuation: false, transparent: true, depthWrite: false, fog: false }));
  stnDots.renderOrder = 5; stnDots.frustumCulled = false; scene.add(stnDots);
}

/* ---------- timetable ---------- */
// kind: [name, ui colour, body, trim, lead body, lead trim, coaches, lead: 0 engine, 1 Vande Bharat nose, 2 flat-fronted driving car]
const KINDS = {
  vb: ['Vande Bharat', '#2a6be0', '#eef0f2', '#1d4fa6', '#eef0f2', '#1d4fa6', 16, 1],
  raj: ['Rajdhani', '#c2272d', '#a8242c', '#e9dcc0', '#c8432c', '#f1efe8', 20, 0],
  sht: ['Shatabdi', '#2f5fb3', '#2e5aa6', '#e9dcc0', '#c8432c', '#f1efe8', 18, 0],
  drn: ['Duronto', '#b5a21c', '#e1d35c', '#3d8a45', '#c8432c', '#f1efe8', 18, 0],
  tej: ['Tejas', '#d98a2b', '#d4892f', '#4b3a2a', '#c8432c', '#f1efe8', 18, 0],
  hms: ['Humsafar', '#5b5fd1', '#4f5fc4', '#e7e3f0', '#c8432c', '#f1efe8', 20, 0],
  gr: ['Garib Rath', '#2e8b57', '#3e8f58', '#f2e7c9', '#c8432c', '#f1efe8', 18, 0],
  ab: ['Amrit Bharat', '#e0621b', '#e2702e', '#7d8288', '#e2702e', '#7d8288', 22, 0],
  dd: ['Double Decker', '#a98b14', '#c9a227', '#6c2d2a', '#c8432c', '#f1efe8', 12, 0],
  sf: ['Superfast', '#b0413a', '#ac3a33', '#d8d4cc', '#c8432c', '#f1efe8', 22, 0],
  exp: ['Mail / Express', '#3b5b95', '#34588f', '#d8d4cc', '#c8432c', '#f1efe8', 22, 0],
  spl: ['Special', '#7a5fb0', '#6b5fa8', '#d8d4cc', '#c8432c', '#f1efe8', 18, 0],
  memu: ['Passenger & MEMU', '#8a6d4e', '#e3d2a8', '#8b2f2a', '#e3d2a8', '#8b2f2a', 12, 2],
  sub: ['Suburban', '#6c7a86', '#d9c78f', '#7a2d33', '#d9c78f', '#7a2d33', 12, 2],
};
const KORDER = Object.keys(KINDS);
const PREMIUM = new Set(['vb', 'raj', 'sht', 'drn', 'tej', 'hms', 'gr', 'ab']);
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
let PTS = null, ST = [], SEG = [], TR = [], FEED = '';
const segOf = new Map();

function loadTimetable(T) {
  const f = T.pts, P = new Float32Array(f.length); let x = 0, n = 0;
  for (let i = 0; i < f.length; i += 2) { x += f[i]; n += f[i + 1]; P[i] = x * U; P[i + 1] = -n * U; }
  PTS = P;
  ST = T.st.map(([code, name, p, n], i) => ({ i, code, name: ST_NAMES[code] || name, p, n, x: P[2 * p], z: P[2 * p + 1], hd: null, calls: [] }));
  for (const s of T.seg) {
    const a = s[0], b = s[1], k = s.length - 2, xz = new Float32Array(2 * k), cum = new Float32Array(k);
    let id = 0;
    for (let i = 0; i < k; i++) {
      id += s[i + 2]; xz[2 * i] = P[2 * id]; xz[2 * i + 1] = P[2 * id + 1];
      if (i) cum[i] = cum[i - 1] + Math.hypot(xz[2 * i] - xz[2 * i - 2], xz[2 * i + 1] - xz[2 * i - 1]);
    }
    segOf.set(a * 65536 + b, SEG.length);
    SEG.push({ xz, cum, len: cum[k - 1] || 0 });
    if (k > 1 && cum[k - 1] > 1) {  // platforms line up with the track
      if (ST[a].hd == null) ST[a].hd = Math.atan2(xz[2] - xz[0], xz[3] - xz[1]);
      if (ST[b].hd == null) ST[b].hd = Math.atan2(xz[2 * k - 2] - xz[2 * k - 4], xz[2 * k - 1] - xz[2 * k - 3]);
    }
  }
  TR = T.tr.map(([num, name, kind, mask, d0, d1, t0, row]) => {
    const n = row.length / 3, S = new Int32Array(n), arr = new Float64Array(n), dep = new Float64Array(n);
    let t = t0;
    for (let i = 0; i < n; i++) { S[i] = row[3 * i]; arr[i] = t + row[3 * i + 1]; dep[i] = arr[i] + row[3 * i + 2]; t = dep[i]; }
    return { num, name, kind: KINDS[kind] ? kind : 'exp', mask, d0, d1, S, arr, dep, last: arr[n - 1], legs: null, cum: null, from: ST[S[0]], to: ST[S[n - 1]] };
  });
  TR.forEach((tr, t) => tr.S.forEach((st, i) => ST[st].calls.push(t, i))); // which trains stop where
  FEED = T.feedStart || '';
}
const ST_NAMES = { MAS: 'Chennai Central', CSMT: 'Mumbai CSMT', KOAA: 'Kolkata', SBC: 'KSR Bengaluru', SMVB: 'SMVT Bengaluru', JAT: 'Jammu Tawi', DDN: 'Dehradun' }; // feed names people won't search for

function prep(tr) { // routes a train's legs the first time it runs
  if (tr.cum) return;
  const n = tr.S.length; tr.legs = []; tr.cum = new Float64Array(n);
  for (let i = 0; i < n - 1; i++) {
    const a = tr.S[i], b = tr.S[i + 1];
    const seg = a === b ? null : SEG[segOf.get(Math.min(a, b) * 65536 + Math.max(a, b))] || null;
    tr.legs.push([seg, a > b]);
    tr.cum[i + 1] = tr.cum[i] + (seg ? seg.len : 0);
  }
}
function segAt(seg, u, out) {
  const cum = seg.cum, xz = seg.xz, k = cum.length;
  if (k < 2 || !(seg.len > 0)) { out[0] = xz[0]; out[1] = xz[1]; return out; }
  let lo = 0, hi = k - 2;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cum[m] <= u) lo = m; else hi = m - 1; }
  const L = cum[lo + 1] - cum[lo], t = L > 0 ? clamp((u - cum[lo]) / L, 0, 1) : 0;
  out[0] = xz[2 * lo] + (xz[2 * lo + 2] - xz[2 * lo]) * t; out[1] = xz[2 * lo + 1] + (xz[2 * lo + 3] - xz[2 * lo + 1]) * t;
  return out;
}
const tA = [0, 0], tB = [0, 0];
function at(tr, s, out) { // point s metres along the journey; carries on straight past either end
  const c = tr.cum, n = c.length, total = c[n - 1];
  if (s < 0 || s > total) {
    const e = s < 0 ? 0 : total, k = s < 0 ? 1 : -1;
    at(tr, e, tA); at(tr, clamp(e + k * 30, 0, total), tB);
    const L = Math.hypot(tB[0] - tA[0], tB[1] - tA[1]) || 1, over = s < 0 ? -s : s - total;
    out[0] = tA[0] - (tB[0] - tA[0]) / L * over; out[1] = tA[1] - (tB[1] - tA[1]) / L * over;
    return out;
  }
  let lo = 0, hi = n - 2;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (c[m] <= s) lo = m; else hi = m - 1; }
  const [seg, rev] = tr.legs[lo];
  if (!seg) { const st = ST[tr.S[lo]]; out[0] = st.x; out[1] = st.z; return out; }
  const u = s - c[lo];
  return segAt(seg, rev ? seg.len - u : u, out);
}

// a train takes about three minutes to get up to speed and three to stop; r is that share of the leg
const ease = (u, r) => { const v = 1 / (1 - r); return u < r ? v * u * u / (2 * r) : u > 1 - r ? 1 - v * (1 - u) ** 2 / (2 * r) : v * (u - r / 2); };
const vel = (u, r) => { const v = 1 / (1 - r); return u < r ? v * u / r : u > 1 - r ? v * (1 - u) / r : v; };
console.assert(Math.abs(ease(0.5, 0.1) - 0.5) < 1e-9 && Math.abs(ease(1, 0.02) - 1) < 1e-9 && Math.abs(vel(0.5, 0.2) - 1.25) < 1e-9, 'speed profile');

function evaluate(inst, m) { // m: minutes since midnight of the day the train left its origin
  const tr = inst.tr, A = tr.arr, Dp = tr.dep, n = A.length;
  if (m < Dp[0]) { inst.i = 0; inst.halt = 1; inst.s = 0; inst.v = 0; return; }
  if (m >= A[n - 1]) { inst.i = n - 1; inst.halt = 2; inst.s = tr.cum[n - 1]; inst.v = 0; return; }
  let lo = 0, hi = n - 1;
  while (lo < hi) { const md = (lo + hi + 1) >> 1; if (A[md] <= m) lo = md; else hi = md - 1; }
  inst.i = lo;
  if (m < Dp[lo]) { inst.halt = 1; inst.s = tr.cum[lo]; inst.v = 0; return; }
  const T = A[lo + 1] - Dp[lo], u = T > 0 ? (m - Dp[lo]) / T : 1, L = tr.cum[lo + 1] - tr.cum[lo], r = clamp(3 / T, 0.004, 0.25);
  inst.halt = 0; inst.s = tr.cum[lo] + L * ease(u, r); inst.v = T > 0 ? L / (T * 60) * vel(u, r) : 0;
}

function istNow() {
  const d = new Date(now() + IST_MS);
  return { m: d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 + d.getUTCMilliseconds() / 60000, dow: (d.getUTCDay() + 6) % 7, y: d.getUTCFullYear(), mo: d.getUTCMonth(), day: d.getUTCDate() };
}
const ymd = (y, mo, day) => { const d = new Date(Date.UTC(y, mo, day)); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); };
const hhmm = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const days = mask => mask === 127 ? 'Daily' : DAYS.filter((_, k) => mask >> k & 1).join(' ');

/* ---------- running trains ---------- */
const running = new Map(); // "12301@20261214" -> instance
let clock = istNow();
function refreshRunning() {
  clock = istNow();
  const dates = [];
  for (let d = 0; d < 8; d++) dates.push(ymd(clock.y, clock.mo, clock.day - d));
  const seen = new Set();
  for (const tr of TR) {
    const maxD = Math.min(7, Math.floor((tr.last + 10) / 1440));
    for (let d = 0; d <= maxD; d++) {
      const key = tr.num + '@' + dates[d], old = running.get(key), m = clock.m + d * 1440 - (old ? old.delay : 0);
      if (m < tr.dep[0] - 10 || m > tr.last + 4) continue;   // ten minutes at the platform before leaving, four after arriving
      if (!(tr.mask >> ((clock.dow - d % 7 + 7) % 7) & 1) || dates[d] < tr.d0 || dates[d] > tr.d1) continue;
      seen.add(key);
      if (!old) { prep(tr); running.set(key, { key, tr, d, date: dates[d], delay: 0, live: null, liveAt: 0, i: 0, halt: 1, s: 0, v: 0, x: 0, z: 0, yaw: 0, ox: 0, oz: 0, tag: null, tagText: '' }); }
    }
  }
  for (const [k, inst] of running) if (!seen.has(k)) { inst.tag?.remove(); running.delete(k); if (selected === k) closeSheet(); }
  $('count').textContent = fmt(running.size);
}

const P2 = [0, 0], P3 = [0, 0];
function moveTrains() {
  clock = istNow();
  const tx = controls.target.x, tz = controls.target.z;
  for (const inst of running.values()) {
    evaluate(inst, clock.m + inst.d * 1440 - inst.delay);
    at(inst.tr, inst.s, P2); inst.x = P2[0]; inst.z = P2[1];
    at(inst.tr, inst.s - 40, P3);
    if (Math.hypot(P2[0] - P3[0], P2[1] - P3[1]) > 1) inst.yaw = Math.atan2(P2[0] - P3[0], P2[1] - P3[1]);
    // close in, move onto the real mapped track; keep last frame's offset so it stays on the same line of a double track
    if (detailOn && Math.abs(inst.x - tx) < 8000 && Math.abs(inst.z - tz) < 8000 && (snapRail(inst.x + inst.ox, inst.z + inst.oz, 150, SN) || snapRail(inst.x, inst.z, 500, SN))) {
      inst.ox = SN[0] - inst.x; inst.oz = SN[1] - inst.z; inst.x = SN[0]; inst.z = SN[1];
      const sg = SN[2] * Math.sin(inst.yaw) + SN[3] * Math.cos(inst.yaw) < 0 ? -1 : 1; inst.yaw = Math.atan2(SN[2] * sg, SN[3] * sg);
    } else inst.ox = inst.oz = 0;
  }
}

/* ---------- train models ---------- */
function partGeos(lead) { // [body, trim, fixed] for a coach (lead 0) or the front unit (lead 1 loco, 2 driving car)
  if (lead === 1) return [
    mergeGeometries([paint(box(3.1, 2.55, 18.4, 0, 1.2, 0), '#fff'), paint(box(2.9, 1.5, 0.9, 0, 1.25, 9.6), '#fff')]),
    paint(box(3.14, 0.32, 18.2, 0, 2.05, 0), '#fff'),
    mergeGeometries([paint(box(2.7, 0.35, 15, 0, 3.75, 0), '#8e959c'), paint(box(0.12, 0.9, 2.2, 0, 4.1, 3), '#3b3f45'), paint(box(0.12, 0.9, 2.2, 0, 4.1, -3), '#3b3f45'),
      paint(box(2.6, 0.75, 0.08, 0, 2.75, 9.21), '#20262d'), paint(box(0.5, 0.25, 0.1, 0, 3.45, 9.22), '#ffe9a6'),
      paint(box(2.6, 1, 4.4, 0, 0.2, 5.6), '#2b2b2e'), paint(box(2.6, 1, 4.4, 0, 0.2, -5.6), '#2b2b2e')]),
  ];
  if (lead === 2) return [
    mergeGeometries([paint(box(3.1, 2.75, 20.6, 0, 1.15, -0.9), '#fff'), paint(prism([[-1.55, 9.4], [1.55, 9.4], [1.1, 11.2], [-1.1, 11.2]], 1.15, 3.4), '#fff')]),
    paint(box(3.14, 0.34, 21.4, 0, 1.65, -0.5), '#fff'),
    mergeGeometries([paint(box(2.86, 0.3, 20, 0, 3.9, -0.9), '#a7abb0'), paint(box(3.16, 0.62, 18.6, 0, 2.55, -1), '#2a3038'),
      paint(box(2.1, 0.8, 0.08, 0, 2.6, 11.22), '#20262d'), paint(box(2.5, 0.9, 3.2, 0, 0.25, 6.5), '#2b2b2e'), paint(box(2.5, 0.9, 3.2, 0, 0.25, -7.8), '#2b2b2e')]),
  ];
  return [
    paint(box(3.1, 2.75, 22.4, 0, 1.15, 0), '#fff'),
    paint(box(3.14, 0.3, 21.6, 0, 1.75, 0), '#fff'),
    mergeGeometries([paint(box(2.86, 0.3, 22, 0, 3.9, 0), '#a7abb0'), paint(box(3.16, 0.62, 20.4, 0, 2.55, 0), '#2a3038'),
      paint(box(2.5, 0.9, 3.2, 0, 0.25, 7.2), '#2b2b2e'), paint(box(2.5, 0.9, 3.2, 0, 0.25, -7.2), '#2b2b2e'),
      paint(box(2.2, 2.2, 0.6, 0, 1.4, 11.4), '#3a3d42'), paint(box(2.2, 2.2, 0.6, 0, 1.4, -11.4), '#3a3d42')]),
  ];
}
const CAP = { 0: 14000, 1: 700, 2: 700 }, LEN = { 0: 22.5, 1: 19.4, 2: 22.4 };
const paintMat = new THREE.MeshLambertMaterial({ vertexColors: true }), fixedMat = new THREE.MeshLambertMaterial({ vertexColors: true });
const fleet = [0, 1, 2].map(lead => {
  const parts = partGeos(lead).map((g, k) => { const m = new THREE.InstancedMesh(g, k < 2 ? paintMat : fixedMat, CAP[lead]); m.count = 0; m.castShadow = true; m.frustumCulled = false; scene.add(m); return m; });
  return { parts, n: 0 };
});
// detailed models for close views: rounded LHB coaches, a WAP-7 style engine, Vande Bharat and EMU driving cars
const extrude = (pts, len) => new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => V2(x, y))), { depth: len, bevelEnabled: false }).translate(0, 0, -len / 2);
const sideways = (prof, w) => new THREE.ExtrudeGeometry(new THREE.Shape(prof.map(([z, y]) => V2(z, y))), { depth: w, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(w / 2, 0, 0); // profile in (z, y), w wide
const rbox = (w, h, l, rx, x, y, z) => new THREE.BoxGeometry(w, h, l).rotateX(rx).translate(x, y, z);
const SIDE = [[-1.5, 1.15], [1.5, 1.15], [1.6, 1.45], [1.6, 3.62], [-1.6, 3.62], [-1.6, 1.45]];
const ROOF = Array.from({ length: 11 }, (_, k) => [1.6 * Math.cos(Math.PI * k / 10), 3.62 + 0.6 * Math.sin(Math.PI * k / 10)]);
function bogie(z, axles, F) {
  const r = axles === 3 ? 0.55 : 0.46, sp = axles === 3 ? 1.75 : 2.5;
  F.push(paint(box(2.5, 0.42, sp * (axles - 1) + 1.5, 0, r - 0.12, z), '#2b2d31'));
  for (let i = 0; i < axles; i++) for (const x of [-0.74, 0.74]) F.push(paint(new THREE.CylinderGeometry(r, r, 0.14, 10).rotateZ(Math.PI / 2).translate(x, r, z + (i - (axles - 1) / 2) * sp), '#1d1f22'));
}
function carParts(front) { // a coach; front 'emu' adds a driving cab, 'vb' a Vande Bharat nose
  const vb = front === 'vb', len = vb ? 19.6 : 22.6, zc = vb ? -1.5 : 0, B = [paint(extrude(SIDE, len).translate(0, 0, zc), '#fff')];
  const T = [paint(box(3.24, vb ? 0.4 : 0.22, len - 1.4, 0, vb ? 1.5 : 2.0, zc), '#fff'), paint(box(3.24, 0.1, len - 1.4, 0, 3.36, zc), '#fff')];
  const F = [paint(extrude(ROOF, len - 0.2).translate(0, 0, zc), vb ? '#dfe3e6' : '#a9adb2'), paint(box(2.6, 0.55, 17, 0, 0.62, 0), '#34373c'),
    paint(box(1.5, 0.32, 2.4, 0, 4.1, -7.8), '#c9ccd0'), paint(box(2.1, 2.3, 0.3, 0, 1.35, -11.42), '#1b1c1e')];
  const G = [];
  if (vb) {
    B.push(paint(new THREE.SphereGeometry(1, 18, 12, 0, Math.PI).scale(1.6, 1.25, 3.6).translate(0, 2.4, 8.3), '#fff'));
    F.push(paint(new THREE.SphereGeometry(1, 16, 6, 0, Math.PI, 0, Math.PI / 2).scale(1.6, 0.6, 1.4).translate(0, 3.62, 8.1), '#dfe3e6'), paint(box(3.12, 0.5, 18, 0, 0.62, -1.5), '#9aa0a6'));
    G.push(paint(new THREE.SphereGeometry(1.015, 18, 6, Math.PI / 2 - 0.75, 1.5, 0.4, 0.55).scale(1.6, 1.25, 3.6).translate(0, 2.4, 8.3), '#fff'));
    for (const x of [-0.75, 0.75]) G.push(paint(box(0.4, 0.14, 0.05, x, 1.65, 10.75), '#fff'));
  } else {
    F.push(paint(box(1.5, 0.32, 2.4, 0, 4.1, 7.8), '#c9ccd0'));
    if (front === 'emu') { G.push(paint(box(2.5, 0.95, 0.04, 0, 2.35, 11.31), '#fff')); for (const x of [-1, 1]) G.push(paint(box(0.3, 0.2, 0.04, x, 1.6, 11.31), '#fff')); }
    else F.push(paint(box(2.1, 2.3, 0.3, 0, 1.35, 11.42), '#1b1c1e'));
  }
  for (const z of [vb ? 6.4 : 10.1, -10.1]) for (const x of [-1.615, 1.615]) { F.push(paint(box(0.03, 2.05, 0.9, x, 1.35, z), '#5c626a')); G.push(paint(box(0.05, 0.5, 0.45, x, 2.6, z), '#fff')); }
  const n = vb ? 7 : 9, z0 = vb ? -8.6 : -7.6;
  for (let i = 0; i < n; i++) for (const x of [-1.612, 1.612]) G.push(paint(box(0.04, 0.82, vb ? 1.6 : 1.35, x, 2.37, z0 + i * (vb ? 1.95 : 1.9)), '#fff'));
  bogie(7.6, 2, F); bogie(-7.6, 2, F);
  return [B, T, F, G].map(a => mergeGeometries(a));
}
function locoParts() { // WAP-7 style electric: cab, side louvres, two pantographs, three-axle bogies
  const B = [paint(extrude([[-1.55, 1.25], [1.55, 1.25], [1.55, 3.95], [-1.55, 3.95]], 17.4).translate(0, 0, -0.6), '#fff'),
    paint(sideways([[8.1, 1.25], [9.9, 1.25], [9.9, 2.55], [9.25, 3.6], [8.1, 3.95]], 3.1), '#fff')];
  const T = [paint(box(3.14, 0.35, 17.2, 0, 2.0, -0.6), '#fff'), paint(box(2.9, 0.35, 0.05, 0, 2.0, 9.92), '#fff')];
  const F = [paint(box(2.8, 0.22, 15.5, 0, 3.95, -0.8), '#8e959c'), paint(sideways([[9.9, 0.15], [10.6, 0.15], [9.9, 1.25]], 2.8), '#3d4045'),
    paint(box(2.4, 0.6, 4.5, 0, 0.55, -1), '#2b2d31'), paint(box(2.2, 2.2, 0.15, 0, 1.4, -9.35), '#3a3d42')];
  for (const z of [-6.5, -3.2, 0.1]) for (const x of [-1.565, 1.565]) F.push(paint(box(0.03, 0.9, 2.6, x, 2.55, z), '#5b6067'));
  for (const z of [-6.8, 4.2]) F.push(paint(box(1.1, 0.18, 1.3, 0, 4.17, z), '#3b3f45'), paint(rbox(0.08, 0.08, 1.4, -0.55, 0, 4.62, z + 0.15), '#3b3f45'),
    paint(rbox(0.08, 0.08, 1.2, 0.75, 0, 5.12, z - 0.05), '#3b3f45'), paint(box(1.7, 0.06, 0.3, 0, 5.4, z - 0.4), '#2b2d31'));
  bogie(5, 3, F); bogie(-6, 3, F);
  const G = [];
  for (const x of [-0.62, 0.62]) G.push(paint(rbox(1.15, 0.95, 0.04, -0.554, x, 3.09, 9.6), '#fff'));
  for (const x of [-0.9, 0.9]) G.push(paint(box(0.3, 0.22, 0.04, x, 1.55, 9.93), '#fff'));
  for (const x of [-1.565, 1.565]) G.push(paint(box(0.04, 0.7, 0.9, x, 2.75, 7.4), '#fff'));
  return [B, T, F, G].map(a => mergeGeometries(a));
}
const glassMat = new THREE.MeshLambertMaterial({ vertexColors: true, color: '#2b3946' });
glows.push([glassMat, '#ffd48a', 0.9]); // lit windows and headlights after dark
const FINE_LEN = { 0: 22.6, 1: 20.4, 2: 23.2, 3: 22.6 };
const fineFleet = [carParts(), locoParts(), carParts('vb'), carParts('emu')].map((geos, lead) => {
  const cap = lead ? 120 : 2400;
  const parts = geos.map((g, k) => { const m = new THREE.InstancedMesh(g, k < 2 ? paintMat : k === 2 ? fixedMat : glassMat, cap); m.count = 0; m.castShadow = m.receiveShadow = true; m.frustumCulled = false; scene.add(m); return m; });
  return { parts, n: 0, cap };
});
for (const [k, f] of fleet.entries()) f.cap = CAP[k];

const dots = (() => {
  const N = 12000, g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  const m = new THREE.Points(g, new THREE.PointsMaterial({ size: 4.5 * pixelRatio, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false, fog: false }));
  m.frustumCulled = false; m.renderOrder = 6; scene.add(m);
  return m;
})();
const kindCol = Object.fromEntries(KORDER.map(k => [k, KINDS[k].slice(1, 6).map(C)]));

const boost = d => clamp(d / 1200, 1, 25); // how much bigger than life trains are drawn at this zoom
const M4 = new THREE.Matrix4(), QT = new THREE.Quaternion(), V = new THREE.Vector3(), SC = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
function place(f, s, len, inst, body, trim, bW, bL) {
  if (f.n >= f.cap) return;
  ptAt(inst, s + len * 0.35, tA); ptAt(inst, s - len * 0.35, tB);
  const dx = tA[0] - tB[0], dz = tA[1] - tB[1], yaw = Math.hypot(dx, dz) > 0.01 ? Math.atan2(dx, dz) : inst.yaw;
  QT.setFromAxisAngle(UP, yaw); M4.compose(V.set((tA[0] + tB[0]) / 2, 0.3, (tA[1] + tB[1]) / 2), QT, SC.set(bW, bW, bL));
  for (const p of f.parts) p.setMatrixAt(f.n, M4);
  f.parts[0].setColorAt(f.n, body); f.parts[1].setColorAt(f.n, trim);
  f.n++;
}
let line = null; // set while placing a train that waits at its first or last station: it stands straight along the platform
const ptAt = (inst, s, out) => {
  if (line) { out[0] = line.x + line.ux * (s - inst.s); out[1] = line.z + line.uz * (s - inst.s); return out; }
  at(inst.tr, s, out);
  if (inst.ox || inst.oz) { const x = out[0] + inst.ox, z = out[1] + inst.oz; if (snapRail(x, z, 60, SN2)) { out[0] = SN2[0]; out[1] = SN2[1]; } else { out[0] = x; out[1] = z; } }
  return out;
};
function lineUp(inst, bW) {
  const tr = inst.tr, end = inst.halt === 2, st = ST[tr.S[inst.i]], total = tr.cum[tr.cum.length - 1];
  if (!(inst.halt && (inst.i === 0 || end))) return null;
  let hd = st.hd ?? inst.yaw, sx = st.x, sz = st.z;
  if ((inst.ox || inst.oz) && snapRail(st.x + inst.ox, st.z + inst.oz, 300, SN2)) { sx = SN2[0]; sz = SN2[1]; hd = Math.atan2(SN2[2], SN2[3]); } // the real platform track
  let ux = Math.sin(hd), uz = Math.cos(hd);
  at(tr, end ? total : Math.min(80, total), tA); at(tr, end ? Math.max(total - 80, 0) : 0, tB); // the way it will leave, or the way it came in
  if (ux * (tA[0] - tB[0]) + uz * (tA[1] - tB[1]) < 0) { ux = -ux; uz = -uz; }
  const slot = (parseInt(tr.num, 10) % 6 + 1) * 5.5 * bW, nx = Math.cos(hd), nz = -Math.sin(hd); // tracks on the far side from the platform
  return { x: sx - nx * slot, z: sz - nz * slot, ux, uz };
}
let nearList = [];
function drawTrains(camDist) {
  // far away: a dot per train; closer in: models, made bigger and stubbier the further out you are
  const pos = dots.geometry.attributes.position.array, col = dots.geometry.attributes.color.array;
  let k = 0;
  for (const inst of running.values()) {
    if (k >= 12000) break;
    const c = kindCol[inst.tr.kind][0];
    pos[3 * k] = inst.x; pos[3 * k + 1] = 300; pos[3 * k + 2] = inst.z;
    col[3 * k] = c.r; col[3 * k + 1] = c.g; col[3 * k + 2] = c.b; k++;
  }
  dots.geometry.setDrawRange(0, k);
  dots.geometry.attributes.position.needsUpdate = dots.geometry.attributes.color.needsUpdate = true;
  dots.material.opacity = smooth(12e3, 30e3, camDist);
  dots.visible = dots.material.opacity > 0.01;

  for (const f of fleet.concat(fineFleet)) f.n = 0;
  nearList = [];
  if (camDist < 60e3) {
    const tx = controls.target.x, tz = controls.target.z, R = camDist * 2.4 + 3000;
    for (const inst of running.values()) { const d = Math.hypot(inst.x - tx, inst.z - tz); if (d < R || inst.key === selected) nearList.push([d, inst]); }
    nearList.sort((a, b) => a[0] - b[0]);
    if (nearList.length > 600) nearList.length = 600;
    const bW = boost(camDist), bL = bW ** 0.6, fine = camDist < 5000;  // detailed models only where you can see them
    const F = fine ? fineFleet : fleet, LN = fine ? FINE_LEN : LEN;
    for (const [, inst] of nearList) {
      const K = KINDS[inst.tr.kind], [ , body, trim, lb, lt] = kindCol[inst.tr.kind], lead = fine ? [1, 2, 3][K[7]] : K[7] ? 2 : 1;
      const coaches = bW < 4 ? K[6] : Math.max(3, Math.round(K[6] * 4 / bW));
      const leadLen = LN[lead] * bL, pitch = (LN[0] + 1) * bL;
      let s = inst.s - leadLen / 2;
      line = lineUp(inst, bW);
      place(F[lead], s, leadLen, inst, lb, lt, bW, bL);
      s -= leadLen / 2 + pitch / 2 + 0.5 * bL;
      for (let c = 0; c < coaches; c++, s -= pitch) place(F[0], s, LN[0] * bL, inst, body, trim, bW, bL);
      line = null;
    }
  }
  for (const f of fleet.concat(fineFleet)) for (const p of f.parts) {
    p.count = f.n; p.instanceMatrix.needsUpdate = true;
    if (p.instanceColor) p.instanceColor.needsUpdate = true;
  }
}

/* ---------- labels and tags ---------- */
const tagsEl = $('tags');
const v3 = new THREE.Vector3();
function project(x, y, z) {
  v3.set(x, y, z).project(camera);
  return v3.z < 1 && Math.abs(v3.x) < 1.1 && Math.abs(v3.y) < 1.1 ? [(v3.x + 1) / 2 * innerWidth, (1 - v3.y) / 2 * innerHeight] : null;
}
const show = (el, s) => { el.style.display = ''; el.style.transform = `translate(${s[0].toFixed(1)}px,${s[1].toFixed(1)}px) translate(-50%,-50%)`; };
const hide = el => { if (el.style.display !== 'none') el.style.display = 'none'; };
const stnLabels = new Map();
function updateLabels(camDist) {
  const boxes = [], free = (s, w, h) => {
    const b = [s[0] - w / 2, s[1] - h / 2, s[0] + w / 2, s[1] + h / 2];
    if (boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) return false;
    boxes.push(b); return true;
  };
  // the open station, then train tags: they are what you came for
  const want = new Set(), stnLabel = st => {
    let el = stnLabels.get(st);
    if (!el) {
      el = document.createElement('button'); el.type = 'button'; el.className = 'place stn' + (st.n >= 250 ? ' big' : '');
      el.innerHTML = `${esc(st.name)}<small>${esc(st.code)}</small>`; el.onclick = () => openStation(st);
      tagsEl.appendChild(el); stnLabels.set(st, el);
    }
    return el;
  };
  if (board) { const [bx, bz] = stXZ(board), s = project(bx, 0, bz); if (s) { free(s, (board.name.length + board.code.length) * 7 + 24, 18); const el = stnLabel(board); el.classList.add('big'); show(el, s); want.add(board); } }
  const tagged = new Set();
  if (camDist < 90e3 || selected) {
    const list = camDist < 90e3 ? nearList.slice(0, 26).map(e => e[1]) : [];
    const sel = selected && running.get(selected);
    if (sel && !list.includes(sel)) list.unshift(sel);
    for (const inst of list) {
      const s = project(inst.x, 5 * boost(camDist) + 3, inst.z);
      if (!s) continue;
      const isSel = inst.key === selected;
      if (!isSel && !free([s[0], s[1] - 10], 110, 22)) continue;
      if (!inst.tag) {
        inst.tag = document.createElement('button'); inst.tag.className = 'tag'; inst.tag.type = 'button';
        inst.tag.addEventListener('click', e => { e.stopPropagation(); select(inst.key); });
        tagsEl.appendChild(inst.tag);
      }
      const K = KINDS[inst.tr.kind], text = `<i style="--c:${K[1]}"></i>${inst.tr.num}<small>${esc(short(inst.tr))}</small>`;
      if (text !== inst.tagText) { inst.tag.innerHTML = text; inst.tagText = text; inst.tag.setAttribute('aria-label', `${inst.tr.num} ${inst.tr.name}`); }
      inst.tag.classList.toggle('sel', isSel);
      inst.tag.style.display = ''; inst.tag.style.zIndex = isSel ? 3 : 2;
      inst.tag.style.transform = `translate(${s[0].toFixed(1)}px,${s[1].toFixed(1)}px) translate(-50%,-100%)`;
      tagged.add(inst);
    }
  }
  for (const inst of running.values()) if (inst.tag && !tagged.has(inst)) hide(inst.tag);

  // stations: all of them close in, only the big ones further out; click one for its departures
  const minN = camDist < 40e3 ? 0 : camDist < 150e3 ? 100 : camDist < 700e3 ? 250 : Infinity;
  const stations = () => {
    const tx = controls.target.x, tz = controls.target.z, R = Math.max(camDist * 2, 20e3);
    let n = 0;
    for (const st of STN_BY_TRAFFIC) {
      if (st.n < minN || n >= 40) break;
      if (st === board || Math.abs(st.x - tx) > R || Math.abs(st.z - tz) > R) continue;
      const [sx, sz] = stXZ(st), s = project(sx, 0, sz);
      if (!s || !free(s, (st.name.length + st.code.length) * 6.6 + 24, 16)) continue;
      show(stnLabel(st), s); want.add(st); n++;
    }
  };
  const towns = () => {
    for (const pl of places) {
      if (!pl.el) { pl.el = document.createElement('div'); pl.el.className = 'place ' + pl.kind; pl.el.textContent = pl.name; tagsEl.appendChild(pl.el); }
      const s = camDist < pl.max && camDist > pl.min && project(pl.x, 0, pl.z);
      if (s && free(s, pl.name.length * 7.5 + 8, 16)) show(pl.el, s); else hide(pl.el);
    }
  };
  if (camDist < 60e3) { stations(); towns(); } else { towns(); stations(); }
  for (const [st, el] of stnLabels) if (!want.has(st)) hide(el);
  const named = new Set(); // neighbourhood names from the close-up map
  if (detailOn) for (const t of tiles.values()) if (t.group?.visible) for (const nm of t.names) {
    const s = project(nm.x, 0, nm.z); if (!s || named.size > 24 || !free(s, nm.name.length * 6.8 + 8, 15)) continue;
    if (!nm.el) { nm.el = document.createElement('div'); nm.el.className = 'place area'; nm.el.textContent = nm.name; tagsEl.appendChild(nm.el); }
    show(nm.el, s); named.add(nm);
  }
  for (const t of tiles.values()) for (const nm of t.names) if (nm.el && !named.has(nm)) hide(nm.el);
}
let STN_BY_TRAFFIC = [];
const short = tr => tr.name.replace(/\b(Express|Exp|Special|Superfast)\b/g, '').replace(/\s+/g, ' ').trim().slice(0, 22);

/* ---------- selection, sheet, list ---------- */
const RIDE_AZ = Math.PI - 0.5; // behind the train and a little to one side, so you see the windows and livery
let selected = null, following = false, riding = false, recenter = false, LIVE_OFF = !LIVE;
const ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff6a2b', transparent: true, opacity: 0.9, depthWrite: false, fog: false }));
ring.renderOrder = 7; ring.visible = false; scene.add(ring);

function select(key, follow) {
  const inst = running.get(key); if (!inst) return;
  closeBoard();
  selected = key; showSheet(); fetchLive(inst);
  if (follow) setFollow(true);
  else if (!following) flyTo([inst.x, inst.z], Math.min(camera.position.distanceTo(controls.target), 9000), 0.95, null, 1200);
}
function phase(inst) {
  const tr = inst.tr, st = ST[tr.S[inst.i]], nx = ST[tr.S[Math.min(inst.i + 1, tr.S.length - 1)]];
  if (inst.halt === 2) return [`Arrived at ${st.name}`, '#8a8f98'];
  if (inst.halt === 1) return inst.i === 0 ? [`At the platform in ${st.name}`, '#2f6fdb'] : [`Halted at ${st.name}`, '#d99a12'];
  return [`Running to ${nx.name}`, '#18a957'];
}
function showSheet() {
  const inst = running.get(selected); if (!inst) return;
  const tr = inst.tr, K = KINDS[tr.kind], n = tr.S.length, [ph, col] = phase(inst), dl = inst.delay;
  $('tnum').textContent = tr.num;
  $('tname').textContent = tr.name.toLowerCase().includes(K[0].split(' ')[0].toLowerCase()) ? tr.name : `${tr.name} · ${K[0]}`;
  $('phase').style.setProperty('--c', col); $('phase').querySelector('span').textContent = ph;
  const nx = inst.halt === 2 || inst.i + 1 >= n ? -1 : inst.i + 1;   // the next stop, -1 once arrived
  const leave = inst.halt === 1 ? tr.dep[inst.i] + dl : null;
  const facts = [
    ['Speed', inst.halt ? 'Stopped' : fmt(inst.v * 3.6) + ' km/h'],
    leave != null ? ['Leaves', hhmm(leave)] : ['Next stop', nx > 0 ? ST[tr.S[nx]].code + ' ' + hhmm(tr.arr[nx] + dl) : '—'],
    ['Delay', inst.live ? (dl > 0 ? `+${fmt(dl)} min` : 'On time') : LIVE_OFF ? 'Timetable' : 'Checking…'],
    ['From', tr.from.code + ' ' + hhmm(tr.dep[0])], ['To', tr.to.code + ' ' + hhmm(tr.last)],
    ['Done', `${fmt(inst.s / 1000)}/${fmt(tr.cum[n - 1] / 1000)} km`],
  ];
  $('facts').innerHTML = facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
  const up = []; if (nx > 0) for (let i = nx; i < n && up.length < 3; i++) up.push(`<b>${esc(ST[tr.S[i]].name)}</b> ${hhmm(tr.arr[i] + dl)}`);
  $('next').innerHTML = (up.length ? 'Next: ' + up.join(' · ') : 'Final stop') + ` · runs ${days(tr.mask)}` + (inst.live ? ' · live from RailRadar' : '');
  $('track').href = `https://www.google.com/search?q=${encodeURIComponent(tr.num + ' running status')}`;
  $('sheet').classList.add('open');
}
function closeSheet() { selected = null; setFollow(false); $('sheet').classList.remove('open'); ring.visible = false; }
function setFollow(on) {
  following = on && !!selected; if (!following) riding = false;
  $('follow').classList.toggle('on', following); $('follow').textContent = following ? 'Following · tap to stop' : 'Follow this train';
  controls.enablePan = !following;
  controls.touches.ONE = following ? THREE.TOUCH.ROTATE : THREE.TOUCH.PAN;
  controls.mouseButtons.LEFT = following ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
  if (following) { const inst = running.get(selected); const d = camera.position.distanceTo(controls.target); flyTo([inst.x, inst.z], riding ? 110 : clamp(d, 300, 6000), riding ? 1.3 : null, riding ? inst.yaw + RIDE_AZ : null, 1400); }
}
$('close').onclick = closeSheet;
$('follow').onclick = () => setFollow(!following);

async function fetchLive(inst) {
  if (LIVE_OFF || Date.now() - inst.liveAt < 110000) return;
  inst.liveAt = Date.now();
  try {
    const d = String(inst.date);
    const r = await fetch(`${LIVE}?n=${encodeURIComponent(inst.tr.num)}&d=${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`);
    if (r.status === 501 || r.status === 404 && !r.headers.get('content-type')?.includes('json')) { LIVE_OFF = true; return; } // no key set, or no api on this host
    if (!r.ok) return;
    const j = await r.json();
    if (typeof j.delay === 'number') { inst.delay = clamp(j.delay, -30, 1440); inst.live = j; if (inst.key === selected) recenter = true; }
  } catch (e) { LIVE_OFF = true; console.warn('live', e); }
}

function nextRun(tr) {
  for (let d = 0; d < 8; d++) {
    const dow = (clock.dow + d) % 7, date = ymd(clock.y, clock.mo, clock.day + d);
    if (!(tr.mask >> dow & 1) || date < tr.d0 || date > tr.d1 || (d === 0 && tr.dep[0] - 10 <= clock.m)) continue;
    return `${d === 0 ? 'today' : d === 1 ? 'tomorrow' : DAYS[dow]} ${hhmm(tr.dep[0])}`;
  }
  return null;
}
function row(inst) {
  const tr = inst.tr, K = KINDS[tr.kind], n = tr.S.length;
  const sub = inst.halt === 2 ? `Arrived at ${tr.to.name}` : inst.halt ? `At ${ST[tr.S[inst.i]].name}` : `→ ${ST[tr.S[Math.min(inst.i + 1, n - 1)]].name} ${hhmm(tr.arr[inst.i + 1] + inst.delay)}`;
  return `<button type="button" data-k="${esc(inst.key)}"><i style="--c:${K[1]}"></i><b>${tr.num} ${esc(tr.name)}</b><em>${inst.halt ? '' : fmt(inst.v * 3.6) + ' km/h'}</em><span>${esc(sub)}</span></button>`;
}
function renderList() {
  const q = $('q').value.trim().toLowerCase();
  let html = '';
  if (q) {
    const QU = q.toUpperCase();
    const stns = ST.filter(st => st.n && (st.code.startsWith(QU) || st.name.toLowerCase().includes(q))).sort((a, b) => (b.code === QU) - (a.code === QU) || b.n - a.n).slice(0, 8);
    if (stns.length) html += '<h3>Stations</h3>' + stns.map(st => `<button type="button" data-s="${st.i}"><i class="sq"></i><b>${esc(st.name)}</b><em>${fmt(st.n)} trains</em><span>${esc(st.code)} · see trains arriving and leaving</span></button>`).join('');
    const hit = tr => tr.num.startsWith(q) || tr.name.toLowerCase().includes(q) || [tr.from, tr.to].some(s => s.code.toLowerCase() === q || s.name.toLowerCase().includes(q));
    const live = [...running.values()].filter(i => hit(i.tr)).sort((a, b) => a.tr.num.localeCompare(b.tr.num));
    if (live.length && stns.length) html += '<h3>Trains running now</h3>';
    html += live.slice(0, 80).map(row).join('');
    const on = new Set(live.map(i => i.tr));
    const idle = TR.filter(tr => !on.has(tr) && hit(tr)).slice(0, 30);
    if (idle.length) html += `<h3>Not running right now</h3>` + idle.map(tr => { const nr = nextRun(tr); return `<button type="button" class="off" tabindex="-1"><i style="--c:${KINDS[tr.kind][1]}"></i><b>${tr.num} ${esc(tr.name)}</b><em></em><span>${esc(nr ? `Leaves ${tr.from.name} ${nr}` : `Runs ${days(tr.mask)}`)}</span></button>`; }).join('');
    if (!html) html = `<p>Nothing matches “${esc(q)}”. Try a train number like 12301 or a station code like HWH.</p>`;
  } else {
    const groups = new Map(KORDER.map(k => [k, []]));
    for (const inst of running.values()) groups.get(inst.tr.kind).push(inst);
    for (const [k, list] of groups) {
      if (!list.length) continue;
      list.sort((a, b) => a.tr.num.localeCompare(b.tr.num));
      html += `<h3>${KINDS[k][0]} · ${fmt(list.length)}</h3>` + list.slice(0, 40).map(row).join('') + (list.length > 40 ? `<p>and ${fmt(list.length - 40)} more. Search to find one.</p>` : '');
    }
    if (!html) html = '<p>Loading the timetable…</p>';
  }
  $('rows').innerHTML = html;
}
function toggleList(open) {
  $('list').classList.toggle('open', open); $('listBtn').setAttribute('aria-expanded', open); $('listBtn').classList.toggle('on', open);
  if (open) { renderList(); $('sheet').classList.remove('open'); closeBoard(); if (innerWidth > 640) $('q').focus(); }
  else if (selected) $('sheet').classList.add('open');
}
$('listBtn').onclick = () => toggleList(!$('list').classList.contains('open'));
$('listClose').onclick = () => toggleList(false);
$('q').oninput = renderList;
$('rows').onclick = e => {
  const b = e.target.closest('button[data-k],button[data-s]'); if (!b) return;
  toggleList(false);
  if (b.dataset.s) openStation(ST[+b.dataset.s]); else select(b.dataset.k);
};
$('q').onkeydown = e => { if (e.key === 'Enter') $('rows').querySelector('button[data-s],button[data-k]')?.click(); };

/* ---------- station board ---------- */
let board = null;
function openStation(st) {
  closeSheet(); board = st; renderBoard(); $('board').classList.add('open');
  flyTo([st.x, st.z], clamp(camera.position.distanceTo(controls.target), 1500, 5000), 0.95, null, 1500);
}
function closeBoard() { board = null; $('board').classList.remove('open'); }
$('bclose').onclick = closeBoard;
$('brows').onclick = e => { const b = e.target.closest('button[data-k]'); if (b) select(b.dataset.k); };
function boardRows(st) { // every call at this station from two minutes ago to four hours ahead
  const rows = [];
  for (let k = 0; k < st.calls.length; k += 2) {
    const tr = TR[st.calls[k]], i = st.calls[k + 1], last = i === tr.S.length - 1;
    for (let d = -1; d <= Math.min(7, Math.floor(tr.last / 1440)); d++) {
      const date = ymd(clock.y, clock.mo, clock.day - d), inst = running.get(tr.num + '@' + date), dl = inst ? inst.delay : 0, base = clock.m + d * 1440;
      const ta = tr.arr[i] + dl - base, td = (last ? tr.arr[i] : tr.dep[i]) + dl - base;
      if (td < -2 || ta > 240) continue;
      if (!(tr.mask >> (((clock.dow - d) % 7 + 7) % 7) & 1) || date < tr.d0 || date > tr.d1) continue;
      rows.push({ tr, i, ta, td, inst, last, when: i === 0 ? td : ta });
    }
  }
  return rows.sort((a, b) => a.when - b.when).slice(0, 60);
}
function renderBoard() {
  const st = board; if (!st) return;
  $('bname').textContent = st.name;
  $('bsub').textContent = `${st.code} · ${fmt(st.n)} trains stop here`;
  const el = $('brows'), y = el.scrollTop;
  el.innerHTML = boardRows(st).map(r => {
    const tr = r.tr, [state, col] = r.when > 0.5 ? [`in ${fmt(r.when)} min`, '#2f6fdb'] : r.td >= 0 ? [r.i === 0 ? 'Boarding' : 'At platform', '#18a957'] : ['Left', '#8a8f98'];
    const sub = (r.i === 0 ? `Starts here · to ${tr.to.name}` : r.last ? `From ${tr.from.name} · ends here` : `${tr.from.name} → ${tr.to.name}`) + (r.inst?.live && r.inst.delay > 0 ? ` · ${fmt(r.inst.delay)} min late` : '');
    return `<button type="button" ${r.inst ? `data-k="${esc(r.inst.key)}"` : 'class="off" tabindex="-1"'}><strong class="t">${hhmm(clock.m + r.when)}</strong><b>${tr.num} ${esc(tr.name)}</b><em style="--c:${col}">${state}</em><span>${esc(sub)}</span></button>`;
  }).join('') || '<p>No trains stop here in the next four hours.</p>';
  el.scrollTop = y;
}
console.assert((() => { const d = -1, dow = 6; return (((dow - d) % 7 + 7) % 7) === 0; })(), 'tomorrow after Sunday is Monday');

function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3600); }

$('ride').onclick = () => {
  const tx = controls.target.x, tz = controls.target.z, all = [...running.values()];
  const left = i => i.tr.arr[i.i + 1] - (clock.m + i.d * 1440 - i.delay);
  const moving = all.filter(i => !i.halt && left(i) > 6);
  const pool = moving.filter(i => PREMIUM.has(i.tr.kind));
  // nearby, at speed, and with a station coming up in the next half hour or so
  const pick = (pool.length ? pool : moving).map(i => [Math.hypot(i.x - tx, i.z - tz) / 3e5 + Math.abs(left(i) - 25) / 20 - i.v / 15 + rnd() * 2, i]).sort((a, b) => a[0] - b[0])[0]?.[1];
  if (!pick) { toast(running.size ? 'Every train is at a station right now. Try again in a minute.' : 'Waiting for the timetable…'); return; }
  toggleList(false); riding = true; select(pick.key, true);
  const nx = ST[pick.tr.S[pick.i + 1]];
  toast(`Riding ${pick.tr.num} ${pick.tr.name}, next stop ${nx.name} in ${fmt(left(pick))} min`);
};

/* ---------- camera moves ---------- */
let tween = null;
function flyTo(t, dist, polar, az, ms) {
  const sph = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
  tween = { t0: performance.now(), ms, from: { x: controls.target.x, z: controls.target.z, r: sph.radius, p: sph.phi, a: sph.theta },
    to: { x: t[0], z: t[1], r: dist, p: polar ?? sph.phi, a: az == null ? sph.theta : sph.theta + angDiff(az, sph.theta) } };
}
function stepTween(T) {
  if (!tween) return;
  let u = clamp((T - tween.t0) / tween.ms, 0, 1); u = u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2;
  const f = tween.from, t = tween.to, L = (a, b) => a + (b - a) * u;
  let tx = L(f.x, t.x), tz = L(f.z, t.z);
  const inst = following && running.get(selected);
  if (inst) { tx = L(f.x, inst.x); tz = L(f.z, inst.z); }
  const r = Math.exp(L(Math.log(f.r), Math.log(t.r))); // zoom evenly from all of India down to a train
  controls.target.set(tx, 0, tz);
  camera.position.setFromSpherical(new THREE.Spherical(r, L(f.p, t.p), L(f.a, t.a))).add(controls.target);
  camera.lookAt(controls.target);
  if (u >= 1) tween = null;
}
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => { setFollow(false); const v = VIEWS[b.dataset.view]; if (v) flyTo(v[0], v[1], v[2], v[3], 1800); };
controls.addEventListener('start', () => { tween = null; riding = false; });

// tap a train
let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
  let best = null, bd = 30;
  for (const inst of running.values()) { const s = project(inst.x, 0, inst.z); if (s) { const d = Math.hypot(s[0] - e.clientX, s[1] - e.clientY); if (d < bd) { bd = d; best = inst; } } }
  if (best) { select(best.key); return; }
  if (!stnDots?.visible) return;
  let bs = null; bd = 14; // no train there: maybe a station
  for (const st of STN_BY_TRAFFIC) { const s = project(st.x, 0, st.z); if (s) { const d = Math.hypot(s[0] - e.clientX, s[1] - e.clientY); if (d < bd) { bd = d; bs = st; } } }
  if (bs) openStation(bs);
});

/* ---------- status ---------- */
function setStatus(cls, text) { const s = $('status'); s.className = cls; $('statusText').textContent = text; }
const IST = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
function statusTick() {
  if (!TR.length) return;
  let moving = 0; for (const i of running.values()) if (!i.halt) moving++;
  setStatus('live', `${fmt(moving)} trains moving · ${fmt(running.size - moving)} at stations`);
  $('wx').innerHTML = `${esc(IST.format(new Date(now())))} IST<small>Timetable · ${fmt(TR.length)} trains</small>`;
  if (selected && $('sheet').classList.contains('open')) { showSheet(); const inst = running.get(selected); if (inst) fetchLive(inst); }
  if ($('list').classList.contains('open') && document.activeElement !== $('q')) renderList();
  if (board && Math.floor(Date.now() / 1000) % 3 === 0) renderBoard();
}

/* ---------- frame loop ---------- */
let slow = 0, frames = 0, started = 0, lastRefresh = 0;
const last = { t: performance.now() };
function frame(T) {
  requestAnimationFrame(frame);
  const dt = Math.min((T - last.t) / 1000, 0.1); last.t = T;
  if (T - lastRefresh > 2000) { lastRefresh = T; refreshRunning(); }
  moveTrains();
  const inst = selected && running.get(selected);
  if (recenter) { recenter = false; if (inst && !following) flyTo([inst.x, inst.z], camera.position.distanceTo(controls.target), null, null, 900); } // a live delay moved it
  stepTween(T);
  if (following && inst && !tween) {
    const dx = inst.x - controls.target.x, dz = inst.z - controls.target.z;
    controls.target.x += dx; controls.target.z += dz; camera.position.x += dx; camera.position.z += dz;
    if (riding) { // swing round behind the train
      const off = camera.position.clone().sub(controls.target), sph = new THREE.Spherical().setFromVector3(off);
      sph.theta += angDiff(inst.yaw + RIDE_AZ, sph.theta) * (1 - Math.exp(-dt / 1.2));
      camera.position.setFromSpherical(sph).add(controls.target);
    }
  }
  controls.target.x = clamp(controls.target.x, BOUNDS[0], BOUNDS[2]); controls.target.z = clamp(controls.target.z, BOUNDS[1], BOUNDS[3]);
  if (!tween) controls.update();
  const camDist = camera.position.distanceTo(controls.target);
  updateTiles(T, camDist);
  camera.near = clamp(camDist * 0.02, 1, 5e4); camera.far = camDist * 12 + 3e5; camera.updateProjectionMatrix();
  scene.fog.near = camDist * 1.5; scene.fog.far = camDist * 5 + 4000;

  // line widths: real size up close, never thinner than a pixel or so
  const mpp = camDist * 2 * Math.tan(camera.fov * D2R / 2) / innerHeight, bW = boost(camDist);
  for (const [mat, half, px] of ribbons) mat.u.uHalf.value = Math.max(half, px * mpp / 2);
  if (railMats.ballast) {
    railMats.ballast.material.u.uHalf.value = Math.max(3.5 * Math.min(bW, 6), 1.6 * mpp / 2);
    railMats.ballast.visible = railMats.link.visible = !detailOn; // the real mapped track takes over close in
    for (const m of railMats.steel) m.visible = camDist < 700 && !detailOn;
  }
  if (buildings) buildings.visible = camDist < 500e3 && !detailOn;
  if (platforms) for (const m of platforms) m.visible = camDist < 120e3 && !detailOn;
  if (stnDots) { stnDots.material.opacity = smooth(500e3, 200e3, camDist) * smooth(1500, 4000, camDist) * !detailOn; stnDots.visible = stnDots.material.opacity > 0.01; }
  drawTrains(camDist);

  // shadows follow the view: crisp up close, wide when zoomed out
  const half = clamp(camDist * 0.75, 150, 3e6), sc = sun.shadow.camera;
  sun.target.position.copy(controls.target);
  sun.position.copy(controls.target).addScaledVector(sunDir, half * 2 + 3000);
  if (sc.right !== half) { sc.left = sc.bottom = -half; sc.right = sc.top = half; sc.far = half * 4 + 7000; sc.updateProjectionMatrix(); sun.shadow.normalBias = half / 600; }

  if (inst) { ring.visible = !following; ring.position.set(inst.x, 1, inst.z); ring.scale.setScalar(clamp(camDist * 0.014, 14, 60e3)); }
  const near = camDist < 7000 && !detailOn;
  crowns.visible = trunks.visible = near;
  if (near && (!planted || Math.hypot(controls.target.x - planted[0], controls.target.z - planted[1]) > 700)) plantTrees(controls.target.x, controls.target.z);
  const blur = clamp((camDist - 300) / 6000, 0, 1) * 1.5 + 0.3;
  tiltH.uniforms.h.value = blur / innerWidth; tiltV.uniforms.v.value = blur / innerHeight;
  if (useComposer) composer.render(); else renderer.render(scene, camera);
  updateLabels(camDist);

  // drop the expensive bits once if the device can't keep up
  if (started && T - started > 4000 && useComposer) {
    frames++; slow += dt > 0.045 ? 1 : 0;
    if (frames > 120) { if (slow > 60) { useComposer = false; pixelRatio = Math.min(pixelRatio, 1.5); renderer.setPixelRatio(pixelRatio); resize(); } frames = slow = 0; }
  }
}

/* ---------- start ---------- */
async function load(urls) {
  const got = urls.map(() => 0), total = urls.map(() => 0);
  const bar = () => { const a = got.reduce((x, y) => x + y, 0), b = total.reduce((x, y) => x + y, 0);
    $('bar').firstElementChild.style.width = (b ? Math.min(95, a / b * 95) : Math.min(90, a / 60000)) + '%';
    $('loadText').textContent = `Loading India and the timetable… ${(a / 1e6).toFixed(1)} MB`; };
  return Promise.all(urls.map(async (u, k) => {
    const r = await fetch(u);
    if (!r.ok) throw new Error(u + ' ' + r.status);
    total[k] = +r.headers.get('content-length') || 0;
    const reader = r.body.getReader(), chunks = [];
    for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got[k] += value.length; bar(); }
    return JSON.parse(new TextDecoder().decode(await new Blob(chunks).arrayBuffer()));
  }));
}
(async () => {
  try {
    const [M, T] = await load(['data/india.json', 'data/trains.json']);
    $('loadText').textContent = 'Laying 60,000 km of track…';
    await new Promise(r => setTimeout(r, 30));
    loadTimetable(T);
    STN_BY_TRAFFIC = ST.filter(s => s.n > 0).sort((a, b) => b.n - a.n);
    buildMap(M);
    if (FEED) $('feedDate').textContent = `(${new Date(Date.UTC(+FEED.slice(0, 4), +FEED.slice(4, 6) - 1, +FEED.slice(6))).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })})`;
  } catch (e) {
    console.error(e); $('loadText').textContent = 'India could not load. Refresh to try again.'; return;
  }
  refreshRunning(); moveTrains(); updateSky(); statusTick();
  setInterval(statusTick, 1000);
  setInterval(updateSky, 30000);
  $('loader').classList.add('gone');
  const v = VIEWS.india;
  camera.position.set(v[0][0], v[1] * 2.2, v[0][1] + v[1] * 0.6); controls.target.set(v[0][0], 0, v[0][1]); controls.update();
  flyTo(v[0], v[1], v[2], v[3], 2600);
  requestAnimationFrame(T => { last.t = T; started = T; frame(T); });
})();
