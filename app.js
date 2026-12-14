import * as THREE from './vendor/three.module.js';

const canvas = document.querySelector('#scene');
const state = {
  flow: 4.8,
  height: 3.2,
  pouring: false,
  aim: new THREE.Vector3(0, 0.91, 0),
  aimValid: true,
  milkMl: 126,
  elapsed: 0,
  lastRecord: 0,
  lastPourAt: 0,
  recording: [],
  replay: null,
  vr: false,
};

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.14;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');

const scene = new THREE.Scene();
scene.background = new THREE.Color('#34322b');
scene.fog = new THREE.FogExp2('#34322b', 0.045);
const workstation = new THREE.Group();
scene.add(workstation);
const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 80);
camera.position.set(3.55, 3.2, 5.5);
camera.lookAt(0, 0.68, 0);

const hemi = new THREE.HemisphereLight('#e4d7c2', '#26251f', 2.05);
scene.add(hemi);
const keyLight = new THREE.DirectionalLight('#ffdfa9', 3.15);
keyLight.position.set(-3.5, 6, 3.3);
scene.add(keyLight);
const fillLight = new THREE.PointLight('#c6d0c0', 20, 10, 2);
fillLight.position.set(2.5, 2.6, -2.2);
scene.add(fillLight);

const table = new THREE.Mesh(
  new THREE.BoxGeometry(10, 0.2, 8),
  new THREE.MeshStandardMaterial({ color: '#4b4032', roughness: 0.78, metalness: 0.03 }),
);
table.position.set(0, -0.12, 0);
workstation.add(table);
const tableEdge = new THREE.Mesh(
  new THREE.BoxGeometry(10.02, 0.045, 8.02),
  new THREE.MeshStandardMaterial({ color: '#302b24', roughness: 0.48 }),
);
tableEdge.position.set(0, -0.23, 0);
workstation.add(tableEdge);
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(100, 100),
  new THREE.MeshStandardMaterial({ color: '#24241f', roughness: 0.93 }),
);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.29;
scene.add(floor);

const surfaceY = 0.89;
const cup = new THREE.Group();
workstation.add(cup);
const ceramic = new THREE.MeshPhysicalMaterial({ color: '#e8dfca', roughness: 0.21, clearcoat: 0.52, clearcoatRoughness: 0.19, metalness: 0.015, side: THREE.DoubleSide });
const cupProfile = [
  new THREE.Vector2(0.53, 0.04), new THREE.Vector2(0.59, 0.08),
  new THREE.Vector2(0.64, 0.27), new THREE.Vector2(0.71, 0.55),
  new THREE.Vector2(0.75, 0.82), new THREE.Vector2(0.73, 0.9),
  new THREE.Vector2(0.67, 0.89), new THREE.Vector2(0.65, 0.79),
  new THREE.Vector2(0.60, 0.53), new THREE.Vector2(0.54, 0.29),
  new THREE.Vector2(0.49, 0.1), new THREE.Vector2(0.46, 0.08),
];
cup.add(new THREE.Mesh(new THREE.LatheGeometry(cupProfile, 72), ceramic));
const cupFoot = new THREE.Mesh(new THREE.TorusGeometry(0.51, 0.025, 12, 72), ceramic);
cupFoot.rotation.x = Math.PI / 2;
cupFoot.position.y = 0.055;
cup.add(cupFoot);
const rim = new THREE.Mesh(new THREE.TorusGeometry(0.705, 0.037, 18, 96), new THREE.MeshPhysicalMaterial({ color: '#f1e7d3', roughness: 0.17, clearcoat: 0.72 }));
rim.rotation.x = Math.PI / 2;
rim.position.y = surfaceY;
cup.add(rim);
const handle = new THREE.Mesh(new THREE.TorusGeometry(0.285, 0.087, 18, 52), ceramic);
handle.rotation.y = Math.PI / 2;
handle.position.set(0.77, 0.51, 0);
cup.add(handle);
const handleJoinA = new THREE.Mesh(new THREE.SphereGeometry(0.105, 20, 16), ceramic);
handleJoinA.position.set(0.72, 0.71, 0);
cup.add(handleJoinA);
const handleJoinB = handleJoinA.clone();
handleJoinB.position.y = 0.31;
cup.add(handleJoinB);

const surfaceResolution = 192;
const simCanvas = document.createElement('canvas');
simCanvas.width = surfaceResolution;
simCanvas.height = surfaceResolution;
const simContext = simCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
const initialImage = simContext.createImageData(surfaceResolution, surfaceResolution);
for (let py = 0; py < surfaceResolution; py++) {
  for (let px = 0; px < surfaceResolution; px++) {
    const nx = (px / (surfaceResolution - 1) - 0.5) * 2;
    const nz = (py / (surfaceResolution - 1) - 0.5) * 2;
    const dist = Math.hypot(nx, nz);
    const i = (py * surfaceResolution + px) * 4;
    const ripple = Math.sin(dist * 31 + Math.sin(nx * 15) * 0.6) * 3 + Math.cos(nz * 18 + nx * 7) * 2;
    const inside = dist < 0.965;
    initialImage.data[i] = inside ? 73 + ripple : 48;
    initialImage.data[i + 1] = inside ? 39 + ripple * 0.65 : 31;
    initialImage.data[i + 2] = inside ? 23 + ripple * 0.38 : 23;
    initialImage.data[i + 3] = 255;
  }
}
simContext.putImageData(initialImage, 0, 0);
const surfaceTexture = new THREE.CanvasTexture(simCanvas);
surfaceTexture.colorSpace = THREE.SRGBColorSpace;
surfaceTexture.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 4);
surfaceTexture.needsUpdate = true;
const coffeeDisk = new THREE.Mesh(
  new THREE.CircleGeometry(0.66, 96),
  new THREE.MeshStandardMaterial({ map: surfaceTexture, roughness: 0.24, metalness: 0.015 }),
);
coffeeDisk.rotation.x = -Math.PI / 2;
coffeeDisk.position.y = surfaceY - 0.009;
cup.add(coffeeDisk);

const ring = new THREE.Mesh(
  new THREE.TorusGeometry(0.083, 0.006, 8, 40),
  new THREE.MeshBasicMaterial({ color: '#e0c494', transparent: true, opacity: 0.75 }),
);
ring.rotation.x = Math.PI / 2;
ring.position.y = surfaceY + 0.015;
workstation.add(ring);

const jug = new THREE.Group();
const steel = new THREE.MeshStandardMaterial({ color: '#9da29b', metalness: 0.82, roughness: 0.24 });
const jugProfile = [new THREE.Vector2(0.18, 0), new THREE.Vector2(0.22, 0.08), new THREE.Vector2(0.28, 0.48), new THREE.Vector2(0.25, 0.65), new THREE.Vector2(0.22, 0.69)];
jug.add(new THREE.Mesh(new THREE.LatheGeometry(jugProfile, 48), steel));
const jugRim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.025, 10, 48), steel);
jugRim.position.y = 0.66;
jug.add(jugRim);
const jugHandle = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.038, 12, 40), steel);
jugHandle.rotation.y = Math.PI / 2;
jugHandle.position.set(-0.27, 0.4, 0);
jug.add(jugHandle);
const spout = new THREE.Mesh(new THREE.ConeGeometry(0.092, 0.26, 24), steel);
spout.rotation.x = Math.PI / 2;
spout.position.set(0, 0.59, 0.32);
jug.add(spout);
const tip = new THREE.Object3D();
tip.position.set(0, 0.53, 0.45);
jug.add(tip);
jug.scale.setScalar(0.58);
scene.add(jug);

const stream = new THREE.Mesh(
  new THREE.CylinderGeometry(0.018, 0.057, 1, 12, 1, true),
  new THREE.MeshPhysicalMaterial({ color: '#f3eddd', roughness: 0.15, transmission: 0.08, transparent: true, opacity: 0.88, side: THREE.DoubleSide }),
);
stream.visible = false;
scene.add(stream);
const streamGlow = new THREE.PointLight('#fff0d5', 2.5, 1.3, 2);
scene.add(streamGlow);

const mugShadow = new THREE.Mesh(
  new THREE.CircleGeometry(0.95, 48),
  new THREE.MeshBasicMaterial({ color: '#171511', transparent: true, opacity: 0.32 }),
);
mugShadow.rotation.x = -Math.PI / 2;
mugShadow.position.set(0.12, -0.01, 0.16);
mugShadow.scale.set(1.3, 0.68, 1);
workstation.add(mugShadow);

const count = 72;
const total = count * count;
const ix = (x, y) => y * count + x;
class SurfaceFluid {
  constructor() {
    this.u = new Float32Array(total); this.u2 = new Float32Array(total);
    this.v = new Float32Array(total); this.v2 = new Float32Array(total);
    this.pressure = new Float32Array(total); this.pressure2 = new Float32Array(total);
    this.divergence = new Float32Array(total);
    this.milk = new Float32Array(total); this.milk2 = new Float32Array(total);
    this.foam = new Float32Array(total); this.foam2 = new Float32Array(total);
    this.pixels = simContext.createImageData(surfaceResolution, surfaceResolution);
    this.renderClock = 0;
  }
  reset() {
    for (const key of ['u', 'u2', 'v', 'v2', 'pressure', 'pressure2', 'divergence', 'milk', 'milk2', 'foam', 'foam2']) this[key].fill(0);
    this.renderTexture(0);
  }
  sample(field, x, y) {
    const x0 = Math.max(1, Math.min(count - 2, Math.floor(x)));
    const y0 = Math.max(1, Math.min(count - 2, Math.floor(y)));
    const fx = x - x0; const fy = y - y0;
    const a = field[ix(x0, y0)] * (1 - fx) + field[ix(x0 + 1, y0)] * fx;
    const b = field[ix(x0, y0 + 1)] * (1 - fx) + field[ix(x0 + 1, y0 + 1)] * fx;
    return a * (1 - fy) + b * fy;
  }
  advect(src, dst, u, v, dt, fade) {
    for (let y = 1; y < count - 1; y++) {
      for (let x = 1; x < count - 1; x++) {
        const i = ix(x, y);
        const px = x - u[i] * dt * count * 0.68;
        const py = y - v[i] * dt * count * 0.68;
        dst[i] = this.sample(src, px, py) * fade;
      }
    }
    for (let x = 0; x < count; x++) { dst[ix(x, 0)] = 0; dst[ix(x, count - 1)] = 0; }
    for (let y = 0; y < count; y++) { dst[ix(0, y)] = 0; dst[ix(count - 1, y)] = 0; }
  }
  addJet(x, z, rate, height, dt) {
    const gx = Math.round((x / 1.32 + 0.5) * (count - 1));
    const gy = Math.round((z / 1.32 + 0.5) * (count - 1));
    const radius = 4.3 + rate * 0.13;
    const heightMix = THREE.MathUtils.clamp((height - 1) / 15, 0, 1);
    const foamYield = 0.98 - heightMix * 0.67;
    const amount = rate * dt * 0.105;
    for (let oy = -12; oy <= 12; oy++) {
      const yy = gy + oy;
      if (yy < 2 || yy > count - 3) continue;
      for (let ox = -12; ox <= 12; ox++) {
        const xx = gx + ox;
        if (xx < 2 || xx > count - 3) continue;
        const rx = ox / radius; const ry = oy / radius;
        const d2 = rx * rx + ry * ry;
        if (d2 > 9) continue;
        const i = ix(xx, yy);
        const g = Math.exp(-d2 * 0.83);
        const dx = (xx - gx) / count; const dy = (yy - gy) / count;
        const swirl = rate * 0.9 * g;
        this.u[i] += ((dx * 2.3 - dy * 1.3) * swirl) * dt;
        this.v[i] += ((dy * 2.3 + dx * 1.3) * swirl) * dt;
        this.milk[i] = Math.min(1, this.milk[i] + amount * g * (1 - heightMix * 0.16));
        this.foam[i] = Math.min(1, this.foam[i] + amount * g * foamYield * 1.55);
      }
    }
  }
  project() {
    for (let y = 1; y < count - 1; y++) {
      for (let x = 1; x < count - 1; x++) {
        const i = ix(x, y);
        this.divergence[i] = -0.5 * (this.u[ix(x + 1, y)] - this.u[ix(x - 1, y)] + this.v[ix(x, y + 1)] - this.v[ix(x, y - 1)]);
        this.pressure[i] = 0;
      }
    }
    for (let k = 0; k < 5; k++) {
      for (let y = 1; y < count - 1; y++) {
        for (let x = 1; x < count - 1; x++) {
          const i = ix(x, y);
          this.pressure2[i] = (this.divergence[i] + this.pressure[ix(x - 1, y)] + this.pressure[ix(x + 1, y)] + this.pressure[ix(x, y - 1)] + this.pressure[ix(x, y + 1)]) * 0.25;
        }
      }
      const p = this.pressure; this.pressure = this.pressure2; this.pressure2 = p;
    }
    for (let y = 2; y < count - 2; y++) {
      for (let x = 2; x < count - 2; x++) {
        const i = ix(x, y);
        this.u[i] -= 0.5 * (this.pressure[ix(x + 1, y)] - this.pressure[ix(x - 1, y)]);
        this.v[i] -= 0.5 * (this.pressure[ix(x, y + 1)] - this.pressure[ix(x, y - 1)]);
      }
    }
  }
  step(dt, pouring, x, z, flow, height) {
    if (pouring) this.addJet(x, z, flow, height, dt);
    this.advect(this.u, this.u2, this.u, this.v, dt, 0.994);
    this.advect(this.v, this.v2, this.u, this.v, dt, 0.994);
    [this.u, this.u2] = [this.u2, this.u];
    [this.v, this.v2] = [this.v2, this.v];
    this.project();
    this.advect(this.milk, this.milk2, this.u, this.v, dt, 0.9995);
    this.advect(this.foam, this.foam2, this.u, this.v, dt, 0.9988);
    [this.milk, this.milk2] = [this.milk2, this.milk];
    [this.foam, this.foam2] = [this.foam2, this.foam];
    this.renderClock += dt;
    if (this.renderClock > 1 / 24) { this.renderTexture(this.renderClock); this.renderClock = 0; }
  }
  renderTexture(time) {
    const data = this.pixels.data;
    const smooth = (x) => x * x * (3 - 2 * x);
    for (let py = 0; py < surfaceResolution; py++) {
      const gy = py / (surfaceResolution - 1) * (count - 1);
      for (let px = 0; px < surfaceResolution; px++) {
        const gx = px / (surfaceResolution - 1) * (count - 1);
        const i = (py * surfaceResolution + px) * 4;
        const dx = (px / (surfaceResolution - 1) - 0.5) * 2; const dy = (py / (surfaceResolution - 1) - 0.5) * 2;
        const d = Math.hypot(dx, dy);
        const edge = smooth(THREE.MathUtils.clamp((0.97 - d) * 19, 0, 1));
        const milk = THREE.MathUtils.clamp(this.sample(this.milk, gx, gy), 0, 1);
        const foam = THREE.MathUtils.clamp(this.sample(this.foam, gx, gy), 0, 1);
        const vel = Math.min(1, Math.hypot(this.sample(this.u, gx, gy), this.sample(this.v, gx, gy)) * 2.6);
        const waves = Math.sin(d * 53 + Math.sin(dx * 14 + time) * 0.72 + Math.cos(dy * 13) * 0.5) * 0.026;
        const rings = Math.sin(d * 84 + Math.atan2(dy, dx) * 3.4 + time * 0.55) * 0.02 * (milk + foam);
        let coffee = 0.13 + milk * 0.27 + waves + rings;
        let white = smooth(THREE.MathUtils.clamp(foam * 1.6 + milk * 0.16, 0, 1));
        white *= 0.88 + Math.max(0, waves + rings) * 1.4 - vel * 0.09;
        const speck = Math.sin(px * 12.989 + py * 78.233) * Math.cos(py * 4.11 + px * 0.9) * 0.012;
        const r = (41 + coffee * 160) * (1 - white) + (232 + speck * 255) * white;
        const g = (22 + coffee * 105) * (1 - white) + (223 + speck * 205) * white;
        const b = (14 + coffee * 56) * (1 - white) + (201 + speck * 190) * white;
        data[i] = Math.max(0, Math.min(255, r * edge + 26 * (1 - edge)));
        data[i + 1] = Math.max(0, Math.min(255, g * edge + 18 * (1 - edge)));
        data[i + 2] = Math.max(0, Math.min(255, b * edge + 12 * (1 - edge)));
        data[i + 3] = 255;
      }
    }
    simContext.putImageData(this.pixels, 0, 0);
    surfaceTexture.needsUpdate = true;
  }
}
const fluid = new SurfaceFluid();

const hudCanvas = document.createElement('canvas');
hudCanvas.width = 512; hudCanvas.height = 320;
const hudCtx = hudCanvas.getContext('2d');
const hudTexture = new THREE.CanvasTexture(hudCanvas);
hudTexture.colorSpace = THREE.SRGBColorSpace;
const hudGroup = new THREE.Group();
const hudPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(0.78, 0.49),
  new THREE.MeshBasicMaterial({ map: hudTexture, transparent: true, depthTest: false, side: THREE.DoubleSide }),
);
hudPlane.renderOrder = 20;
hudGroup.add(hudPlane);
hudGroup.position.set(0.54, -0.1, -1.18);
hudGroup.visible = false;
camera.add(hudGroup);
scene.add(camera);
function drawVRPanel() {
  const g = hudCtx;
  g.clearRect(0, 0, 512, 320);
  g.fillStyle = 'rgba(28,29,26,0.94)';
  g.beginPath();
  g.roundRect(4, 4, 504, 312, 16);
  g.fill();
  g.strokeStyle = 'rgba(236,222,197,0.2)'; g.lineWidth = 2; g.stroke();
  g.fillStyle = '#caa477'; g.font = '500 17px monospace'; g.fillText('POURLATTE  /  PICO VR', 28, 43);
  g.fillStyle = '#eee8da'; g.font = '600 23px sans-serif'; g.fillText('倒奶控制', 28, 83);
  const drawSlider = (y, label, value, min, max, unit) => {
    g.fillStyle = '#bcb9af'; g.font = '16px sans-serif'; g.fillText(label, 28, y - 17);
    g.fillStyle = '#e8d8bf'; g.font = '500 18px monospace'; g.textAlign = 'right'; g.fillText(`${value.toFixed(1)} ${unit}`, 480, y - 17); g.textAlign = 'left';
    g.fillStyle = '#515149'; g.beginPath(); g.roundRect(28, y, 452, 7, 4); g.fill();
    const t = THREE.MathUtils.clamp((value - min) / (max - min), 0, 1);
    g.fillStyle = '#c7a071'; g.beginPath(); g.roundRect(28, y, Math.max(8, 452 * t), 7, 4); g.fill();
    g.fillStyle = '#ead3b4'; g.beginPath(); g.arc(28 + 452 * t, y + 3.5, 9, 0, Math.PI * 2); g.fill();
  };
  drawSlider(132, '流量 / FLOW', state.flow, 0.8, 9, 'ml/s');
  drawSlider(211, '奶嘴高度 / HEIGHT', state.height, 1, 16, 'cm');
  g.fillStyle = '#a8a99d'; g.font = '14px sans-serif';
  g.fillText('指向滑轨拖动参数 · 指向杯面后按扳机注奶', 28, 275);
  g.fillStyle = state.pouring ? '#d69278' : '#a4b28e';
  g.beginPath(); g.arc(32, 294, 5, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#bbb8ae'; g.fillText(state.pouring ? '正在注奶' : '右手扳机开始 / 松开停止', 46, 299);
  hudTexture.needsUpdate = true;
}
function setParameter(name, normalized) {
  const t = THREE.MathUtils.clamp(normalized, 0, 1);
  if (name === 'flow') {
    state.flow = 0.8 + t * (9 - 0.8);
    flowSlider.value = state.flow.toFixed(1);
    document.querySelector('#flowValue').textContent = state.flow.toFixed(1);
    styleRange(flowSlider);
  } else {
    state.height = 1 + t * 15;
    heightSlider.value = state.height.toFixed(1);
    document.querySelector('#heightValue').textContent = state.height.toFixed(1);
    styleRange(heightSlider);
  }
  drawVRPanel();
}

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const pourPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -surfaceY);
const aimPoint = new THREE.Vector3();
const tipWorld = new THREE.Vector3();
const lowerPoint = new THREE.Vector3();
const streamAxis = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const clock = new THREE.Clock();
const canvasBounds = () => canvas.getBoundingClientRect();
let mouseDown = false;
let xrController = null;
let xrGrip = null;
let toastTimeout = null;

function say(message) {
  const el = document.querySelector('#toast');
  el.textContent = message;
  el.classList.add('visible');
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => el.classList.remove('visible'), 2800);
}

function updateStatus() {
  document.querySelector('#statusText').textContent = state.vr ? 'PICO VR 已连接' : state.pouring ? '正在注奶' : '模拟就绪';
  document.querySelector('#pourLabel').textContent = state.pouring ? '正在注奶' : '按住注奶';
  document.querySelector('#pourButton').classList.toggle('active', state.pouring);
  document.querySelector('#milkAmount').firstChild.textContent = `${Math.max(0, state.milkMl).toFixed(0)} `;
  document.querySelector('.recipe-meter span').style.width = `${Math.max(0, state.milkMl / 300 * 100)}%`;
}

function setPouring(value) {
  const next = Boolean(value) && state.milkMl > 0;
  if (state.pouring === next) return;
  state.pouring = next;
  if (next) {
    state.lastPourAt = performance.now();
    state.lastRecord = 0;
    if (state.recording.length === 0) state.elapsed = 0;
  }
  updateStatus();
}

function updatePointer(event) {
  const b = canvasBounds();
  pointer.x = ((event.clientX - b.left) / b.width) * 2 - 1;
  pointer.y = -((event.clientY - b.top) / b.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.ray.intersectPlane(pourPlane, aimPoint);
  if (hit) {
    state.aim.copy(aimPoint);
    workstation.worldToLocal(state.aim);
    state.aim.y = surfaceY;
    state.aimValid = Math.hypot(state.aim.x, state.aim.z) < 0.94;
  } else state.aimValid = false;
}

canvas.addEventListener('pointermove', (event) => {
  if (renderer.xr.isPresenting) return;
  updatePointer(event);
});
canvas.addEventListener('pointerdown', (event) => {
  if (renderer.xr.isPresenting || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  updatePointer(event);
  mouseDown = true;
  setPouring(true);
});
canvas.addEventListener('pointerup', (event) => {
  mouseDown = false;
  if (!renderer.xr.isPresenting) setPouring(false);
  if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
});
canvas.addEventListener('pointercancel', () => { mouseDown = false; setPouring(false); });

const flowSlider = document.querySelector('#flowSlider');
const heightSlider = document.querySelector('#heightSlider');
function styleRange(el) {
  const percent = ((Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min))) * 100;
  el.style.setProperty('--fill', `${percent}%`);
}
flowSlider.addEventListener('input', () => {
  state.flow = Number(flowSlider.value);
  document.querySelector('#flowValue').textContent = state.flow.toFixed(1);
  styleRange(flowSlider);
});
heightSlider.addEventListener('input', () => {
  state.height = Number(heightSlider.value);
  document.querySelector('#heightValue').textContent = state.height.toFixed(1);
  styleRange(heightSlider);
});
styleRange(flowSlider); styleRange(heightSlider);

function refillCup() {
  fluid.reset();
  state.milkMl = 126;
  state.elapsed = 0;
  state.recording = [];
  state.replay = null;
  setPouring(false);
  updateStatus();
  say('杯面已清洁，重新注入浓缩咖啡');
}
document.querySelector('#resetButton').addEventListener('click', refillCup);
document.querySelector('#clearButton').addEventListener('click', refillCup);

const pourButton = document.querySelector('#pourButton');
pourButton.addEventListener('pointerdown', (event) => { event.preventDefault(); pourButton.setPointerCapture(event.pointerId); setPouring(true); });
pourButton.addEventListener('pointerup', () => setPouring(false));
pourButton.addEventListener('pointercancel', () => setPouring(false));
pourButton.addEventListener('lostpointercapture', () => setPouring(false));

document.querySelector('#replayButton').addEventListener('click', () => {
  if (state.recording.length < 2) { say('先完成一笔倒奶，再回放你的动作'); return; }
  const take = state.recording.map((sample) => ({ ...sample }));
  fluid.reset();
  state.milkMl = 126;
  state.elapsed = 0;
  state.replay = { samples: take, index: 0, time: 0 };
  setPouring(false);
  say('正在回放倒奶轨迹');
});

const controllers = [renderer.xr.getController(0), renderer.xr.getController(1)];
const grips = [renderer.xr.getControllerGrip(0), renderer.xr.getControllerGrip(1)];
let activeController = null;
controllers.forEach((controller, index) => {
  const ray = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]),
    new THREE.LineBasicMaterial({ color: '#d6b17c', transparent: true, opacity: 0.38 }),
  );
  ray.scale.z = 3;
  controller.add(ray);
  controller.addEventListener('selectstart', () => {
    activeController = controller;
    raycaster.setFromXRController(controller);
    const hit = raycaster.intersectObject(hudPlane, false)[0];
    if (hit) {
      const y = (1 - hit.uv.y) * hudCanvas.height;
      controller.userData.adjusting = y >= 94 && y <= 169 ? 'flow' : y >= 174 && y <= 248 ? 'height' : null;
      if (controller.userData.adjusting) setParameter(controller.userData.adjusting, hit.uv.x);
      setPouring(false);
      return;
    }
    controller.userData.adjusting = null;
    setPouring(true);
  });
  controller.addEventListener('selectend', () => {
    if (controller.userData.adjusting) controller.userData.adjusting = null;
    else setPouring(false);
  });
  controller.addEventListener('connected', (event) => {
    const source = event.data;
    controller.userData.inputSource = source;
    controller.userData.handedness = source?.handedness || 'none';
    if (source?.handedness === 'right' || !activeController) activeController = controller;
    grips[index].add(jug);
    jug.position.set(0, -0.08, -0.08);
    jug.rotation.set(0, Math.PI, 0);
    jug.scale.setScalar(0.58);
    if (source?.handedness) say(`${source.handedness === 'right' ? '右' : '左'}手控制器已连接 · 扳机倒奶`);
  });
  controller.addEventListener('disconnected', () => {
    if (activeController === controller) activeController = controllers.find((item) => item !== controller && item.userData.inputSource) || null;
    setPouring(false);
  });
  scene.add(controller);
  scene.add(grips[index]);
});
xrController = controllers[0];
xrGrip = grips[0];
scene.add(jug);

function updateXRInput() {
  if (!renderer.xr.isPresenting) return;
  const controller = activeController || controllers.find((item) => item.userData.inputSource) || xrController;
  activeController = controller;
  raycaster.setFromXRController(controller);
  const uiHit = raycaster.intersectObject(hudPlane, false)[0];
  if (controller.userData.adjusting && uiHit) {
    const y = (1 - uiHit.uv.y) * hudCanvas.height;
    if (controller.userData.adjusting === 'flow' && y >= 94 && y <= 169) setParameter('flow', uiHit.uv.x);
    else if (controller.userData.adjusting === 'height' && y >= 174 && y <= 248) setParameter('height', uiHit.uv.x);
    state.aimValid = false;
    return;
  }
  if (uiHit) { state.aimValid = false; return; }
  const hit = raycaster.ray.intersectPlane(pourPlane, aimPoint);
  if (hit) {
    state.aim.copy(aimPoint);
    workstation.worldToLocal(state.aim);
    state.aim.y = surfaceY;
    state.aimValid = Math.hypot(state.aim.x, state.aim.z) < 0.94;
  } else state.aimValid = false;
  const source = controller.userData.inputSource;
  const gamepad = source?.gamepad;
  if (gamepad && gamepad.buttons.length > 0) {
    const trigger = gamepad.buttons[0];
    if (trigger && trigger.pressed !== state.pouring) setPouring(trigger.pressed);
  }
}

function updateDesktopJug() {
  if (renderer.xr.isPresenting) return;
  const targetX = THREE.MathUtils.clamp(state.aim.x, -1.35, 1.35);
  const targetZ = THREE.MathUtils.clamp(state.aim.z - 0.43, -1.45, 1.05);
  const targetY = surfaceY + 0.11 + state.height * 0.06;
  const localTarget = workstation.localToWorld(new THREE.Vector3(targetX, targetY, targetZ));
  jug.position.x = THREE.MathUtils.damp(jug.position.x, localTarget.x, 8, 1 / 60);
  jug.position.z = THREE.MathUtils.damp(jug.position.z, localTarget.z, 8, 1 / 60);
  jug.position.y = THREE.MathUtils.damp(jug.position.y, localTarget.y, 8, 1 / 60);
  jug.rotation.set(0, 0, 0);
  if (state.pouring) jug.rotation.x = THREE.MathUtils.damp(jug.rotation.x, -0.18 - state.flow * 0.018, 5, 1 / 60);
  else jug.rotation.x = THREE.MathUtils.damp(jug.rotation.x, 0, 5, 1 / 60);
}

function updateStream() {
  if (!state.pouring || state.milkMl <= 0 || !state.aimValid) { stream.visible = false; streamGlow.intensity = 0; return; }
  jug.updateWorldMatrix(true, false);
  jug.localToWorld(tipWorld.copy(tip.position));
  lowerPoint.copy(state.aim);
  workstation.localToWorld(lowerPoint);
  const length = Math.max(0.09, tipWorld.distanceTo(lowerPoint));
  stream.position.copy(tipWorld).add(lowerPoint).multiplyScalar(0.5);
  streamAxis.copy(lowerPoint).sub(tipWorld).normalize();
  tmpQuat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), streamAxis);
  stream.quaternion.copy(tmpQuat);
  stream.scale.set(1, length, 1);
  stream.visible = true;
  streamGlow.position.copy(lowerPoint).add(new THREE.Vector3(0, 0.08, 0));
  streamGlow.intensity = 0.65 + state.flow * 0.2;
}

function updateRing(dt) {
  ring.position.x = state.aim.x;
  ring.position.z = state.aim.z;
  const nearCup = state.aimValid;
  ring.visible = nearCup;
  const pulse = 1 + Math.sin(performance.now() * 0.004) * 0.11;
  ring.scale.setScalar(pulse);
  ring.material.opacity = state.pouring ? 0.95 : 0.58;
}

function recordFrame(dt) {
  state.elapsed += dt;
  if (!state.pouring || !state.aimValid) return;
  state.milkMl = Math.max(0, state.milkMl - state.flow * dt);
  updateStatus();
  if (state.milkMl <= 0) { setPouring(false); say('奶缸已空 · 清杯后可重新开始'); return; }
  state.lastRecord += dt;
  if (state.lastRecord >= 1 / 30) {
    state.recording.push({ x: state.aim.x, z: state.aim.z, flow: state.flow, height: state.height, dt: state.lastRecord });
    state.lastRecord = 0;
  }
}

function updateReplay(dt) {
  if (!state.replay) return false;
  state.replay.time += dt;
  const current = state.replay.samples[state.replay.index];
  if (!current) { state.replay = null; say('回放完成'); return false; }
  state.aim.set(current.x, surfaceY, current.z);
  state.aimValid = true;
  state.flow = current.flow;
  state.height = current.height;
  flowSlider.value = String(state.flow); heightSlider.value = String(state.height);
  document.querySelector('#flowValue').textContent = state.flow.toFixed(1);
  document.querySelector('#heightValue').textContent = state.height.toFixed(1);
  styleRange(flowSlider); styleRange(heightSlider);
  const totalDt = Math.max(current.dt, 1 / 30);
  if (state.replay.time >= totalDt) {
    state.replay.time -= totalDt;
    state.replay.index++;
  }
  return true;
}

function updateTimer() {
  const seconds = Math.floor(state.elapsed);
  document.querySelector('#timer').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function resize() {
  const width = Math.max(1, canvas.clientWidth);
  const height = Math.max(1, canvas.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

renderer.xr.addEventListener('sessionstart', () => {
  state.vr = true;
  workstation.position.set(0, 0.76, -0.82);
  floor.position.y = 0;
  pourPlane.constant = -(surfaceY + workstation.position.y);
  hudGroup.visible = true;
  drawVRPanel();
  document.querySelector('#vrLabel').textContent = '退出 VR';
  document.querySelector('#sceneHint').textContent = '用右手控制器指向杯面，按下扳机开始注奶';
  document.querySelector('#statusText').textContent = 'PICO VR 已连接';
  say('PICO WebXR 已启动 · 右手扳机倒奶');
});
renderer.xr.addEventListener('sessionend', () => {
  state.vr = false;
  workstation.position.set(0, 0, 0);
  floor.position.y = -0.29;
  pourPlane.constant = -surfaceY;
  hudGroup.visible = false;
  for (const controller of controllers) controller.userData.adjusting = null;
  scene.attach(jug);
  state.aimValid = true;
  setPouring(false);
  document.querySelector('#vrLabel').textContent = '进入 VR';
  document.querySelector('#sceneHint').textContent = '移动光标选择落点，按住鼠标开始注奶';
  updateStatus();
});

document.querySelector('#vrButton').addEventListener('click', async () => {
  if (renderer.xr.isPresenting) { await renderer.xr.getSession()?.end(); return; }
  if (!navigator.xr?.isSessionSupported) { say('当前浏览器没有提供 WebXR，请用 PICO 浏览器打开 HTTPS 网页'); return; }
  try {
    const supported = await navigator.xr.isSessionSupported('immersive-vr');
    if (!supported) { say('未检测到沉浸式 VR 支持，请在 PICO 浏览器和头显模式中打开'); return; }
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
    await renderer.xr.setSession(session);
  } catch (error) {
    const name = error instanceof Error ? error.name : 'XR error';
    say(name === 'NotAllowedError' ? 'WebXR 请求未获准，请在头显中允许进入 VR' : '无法启动 WebXR，请确认网页通过 HTTPS 打开');
  }
});

function animate() {
  const frameDt = Math.min(clock.getDelta(), 0.05);
  updateXRInput();
  if (!renderer.xr.isPresenting && !mouseDown && !pourButton.matches(':active')) setPouring(false);
  updateDesktopJug();
  const replaying = updateReplay(frameDt);
  if (replaying) setPouring(true);
  else if (state.replay === null && !mouseDown && !renderer.xr.isPresenting && !pourButton.matches(':active')) setPouring(false);
  if (state.pouring && state.aimValid) {
    fluid.step(Math.min(frameDt, 1 / 45), true, state.aim.x, state.aim.z, state.flow, state.height);
    if (!replaying) recordFrame(frameDt);
  } else if (performance.now() - state.lastPourAt < 1800) {
    fluid.step(Math.min(frameDt, 1 / 45), false, state.aim.x, state.aim.z, state.flow, state.height);
  }
  updateStream();
  updateRing(frameDt);
  if (state.vr && Math.floor(performance.now() / 60) !== animate.lastHudFrame) {
    animate.lastHudFrame = Math.floor(performance.now() / 60);
    drawVRPanel();
  }
  updateTimer();
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(animate);

if (navigator.xr?.isSessionSupported) {
  navigator.xr.isSessionSupported('immersive-vr').then((supported) => {
    document.querySelector('#vrButton').setAttribute('aria-label', supported ? '进入 PICO VR' : 'WebXR 当前不可用');
    if (!supported) document.querySelector('#vrButton').title = '请在支持 WebXR 的 PICO 浏览器中通过 HTTPS 打开';
  }).catch(() => {});
}
