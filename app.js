import * as THREE from './vendor/three.module.js';

// All distances use WebXR meters. Cup and pitcher dimensions exclude their handles.
const tableSize = { width: 1.20, depth: 0.60, height: 0.75, thickness: 0.028 };
const cupRimHeight = 0.060;
const cupOpeningRadius = 0.041;
const cupFloor = 0.006;
const cupBaseRadius = 0.028;
const initialCoffeeMl = 65;
const fullPitcherMl = 150;
const initialMilkMl = 126;

const canvas = document.querySelector('#scene');
const state = {
  flow: 4.8,
  height: 3.2,
  pouring: false,
  aim: new THREE.Vector3(),
  aimValid: true,
  milkMl: initialMilkMl,
  cupMl: initialCoffeeMl,
  elapsed: 0,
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
const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 30);
function positionDesktopCamera() {
  camera.position.set(0.22, 1.05, 0.29);
  camera.lookAt(0.012, 0.786, 0);
}
positionDesktopCamera();

const hemi = new THREE.HemisphereLight('#e4d7c2', '#26251f', 2.05);
scene.add(hemi);
const keyLight = new THREE.DirectionalLight('#ffdfa9', 3.15);
keyLight.position.set(-3.5, 6, 3.3);
scene.add(keyLight);
const fillLight = new THREE.PointLight('#c6d0c0', 0.8, 2, 2);
fillLight.position.set(0.5, 1.35, -0.6);
scene.add(fillLight);

const wood = new THREE.MeshStandardMaterial({ color: '#4b4032', roughness: 0.78 });
const tableZ = -0.14;
const table = new THREE.Mesh(
  new THREE.BoxGeometry(tableSize.width, tableSize.thickness, tableSize.depth),
  wood,
);
table.position.set(0, tableSize.height - tableSize.thickness / 2, tableZ);
workstation.add(table);
const legHeight = tableSize.height - tableSize.thickness;
const legGeometry = new THREE.BoxGeometry(0.048, legHeight, 0.048);
for (const x of [-0.54, 0.54]) {
  for (const z of [-0.245, 0.245]) {
    const leg = new THREE.Mesh(legGeometry, wood);
    leg.position.set(x, legHeight / 2, tableZ + z);
    workstation.add(leg);
  }
}

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(40, 40),
  new THREE.MeshStandardMaterial({ color: '#24241f', roughness: 0.93 }),
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

const cup = new THREE.Group();
cup.position.y = tableSize.height;
workstation.add(cup);
const ceramic = new THREE.MeshPhysicalMaterial({
  color: '#e8dfca', roughness: 0.26, clearcoat: 0.5, side: THREE.DoubleSide,
});
function lathe(points, material, segments = 64) {
  const profile = points.map(([radius, height]) => new THREE.Vector2(radius, height));
  return new THREE.Mesh(new THREE.LatheGeometry(profile, segments), material);
}
cup.add(lathe([
  [0, 0.002], [0.030, 0.002], [0.033, 0.005], [0.036, 0.016],
  [0.040, 0.031], [0.043, 0.047], [0.045, 0.0575], [0.044, cupRimHeight],
  [0.042, cupRimHeight], [cupOpeningRadius, 0.058], [0.036, 0.038],
  [cupBaseRadius, cupFloor], [0, cupFloor],
], ceramic));
const cupHandle = new THREE.Mesh(new THREE.TorusGeometry(0.017, 0.0035, 10, 40), ceramic);
cupHandle.position.set(0.049, 0.032, 0);
cupHandle.scale.x = 0.84;
cup.add(cupHandle);

function cupRadiusAt(depth) {
  return THREE.MathUtils.lerp(cupBaseRadius, cupOpeningRadius, depth / (0.058 - cupFloor));
}
function cupVolumeAt(depth) {
  const top = cupRadiusAt(depth);
  return 1e6 * Math.PI * depth * (cupBaseRadius ** 2 + cupBaseRadius * top + top ** 2) / 3;
}
const maxLiquidDepth = 0.057 - cupFloor;
const capacityMl = cupVolumeAt(maxLiquidDepth);
let surfaceY, surfaceRadius;
const pourPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0));
function updateLiquidLevel() {
  let low = 0;
  let high = maxLiquidDepth;
  for (let i = 0; i < 18; i++) {
    const middle = (low + high) / 2;
    if (cupVolumeAt(middle) < state.cupMl) low = middle;
    else high = middle;
  }
  const depth = (low + high) / 2;
  surfaceY = tableSize.height + cupFloor + depth;
  surfaceRadius = cupRadiusAt(depth);
  coffeeDisk.position.y = surfaceY - tableSize.height;
  coffeeDisk.scale.setScalar(surfaceRadius);
  pourPlane.constant = -surfaceY;
}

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
  new THREE.CircleGeometry(1, 64),
  new THREE.MeshStandardMaterial({ map: surfaceTexture, roughness: 0.29 }),
);
coffeeDisk.rotation.x = -Math.PI / 2;
cup.add(coffeeDisk);
updateLiquidLevel();

const ring = new THREE.Mesh(
  new THREE.TorusGeometry(0.0034, 0.00028, 6, 24),
  new THREE.MeshBasicMaterial({ color: '#e0c494', transparent: true, opacity: 0.75 }),
);
ring.rotation.x = Math.PI / 2;
workstation.add(ring);

const jug = new THREE.Group(); // Origin at the center of the milk pitcher's handle.
const jugBody = new THREE.Group();
jugBody.position.set(0, -0.035, -0.044);
jug.add(jugBody);
const steel = new THREE.MeshStandardMaterial({
  color: '#abb3af', metalness: 0.65, roughness: 0.28, side: THREE.DoubleSide,
});
jugBody.add(lathe([
  [0, 0], [0.025, 0], [0.028, 0.003], [0.030, 0.022], [0.0295, 0.063],
  [0.028, 0.065], [0.027, 0.062], [0.0265, 0.022], [0.024, 0.003], [0, 0.003],
], steel, 48));
const jugHandle = new THREE.Mesh(new THREE.TorusGeometry(0.015, 0.0025, 8, 32), steel);
jugHandle.rotation.y = Math.PI / 2;
jugHandle.position.set(0, 0.035, 0.041);
jugBody.add(jugHandle);

// The lip is open on top. The jet starts at the center of the lip.
const lip = new THREE.BufferGeometry();
lip.setAttribute('position', new THREE.Float32BufferAttribute([
  -0.009, 0.064, -0.028, 0, 0.059, -0.036, 0.009, 0.064, -0.028,
  -0.004, 0.065, -0.039, 0, 0.064, -0.043, 0.004, 0.065, -0.039,
], 3));
lip.setIndex([0, 1, 3, 3, 1, 4, 1, 2, 5, 1, 5, 4]);
lip.computeVertexNormals();
jugBody.add(new THREE.Mesh(lip, steel));
const spoutOffset = new THREE.Vector3(0, 0.065, -0.043).add(jugBody.position);
scene.add(jug);

const streamSegments = 12;
const stream = new THREE.InstancedMesh(
  new THREE.CylinderGeometry(0.85, 1, 1, 8),
  new THREE.MeshStandardMaterial({ color: '#fff0d8', roughness: 0.48 }),
  streamSegments,
);
stream.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
stream.frustumCulled = false;
stream.visible = false;
scene.add(stream);

const mugShadow = new THREE.Mesh(
  new THREE.CircleGeometry(0.052, 40),
  new THREE.MeshBasicMaterial({ color: '#171511', transparent: true, opacity: 0.25 }),
);
mugShadow.rotation.x = -Math.PI / 2;
mugShadow.position.set(0.007, tableSize.height + 0.0001, 0.007);
mugShadow.scale.set(1.13, 0.85, 1);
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
    const gx = Math.round((x * 0.5 + 0.5) * (count - 1));
    const gy = Math.round((z * 0.5 + 0.5) * (count - 1));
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
hudCanvas.width = 640;
hudCanvas.height = 245;
const hudCtx = hudCanvas.getContext('2d');
const hudTexture = new THREE.CanvasTexture(hudCanvas);
hudTexture.colorSpace = THREE.SRGBColorSpace;
const hudPanel = new THREE.Mesh(
  new THREE.PlaneGeometry(0.30, 0.115),
  new THREE.MeshBasicMaterial({ map: hudTexture, transparent: true }),
);
hudPanel.position.set(-0.21, tableSize.height + 0.14, -0.13);
hudPanel.rotation.x = -0.47;
hudPanel.visible = false;
workstation.add(hudPanel);

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const aimPoint = new THREE.Vector3();
const tipWorld = new THREE.Vector3();
const jetVelocity = new THREE.Vector3();
const previousPoint = new THREE.Vector3();
const nextPoint = new THREE.Vector3();
const vertical = new THREE.Vector3(0, 1, 0);
const segment = new THREE.Object3D();
const clock = new THREE.Clock();
const gravity = 9.81;
let jetSeconds = 0;
let xrSource = null;
let requestedSource = null;
let pendingAlignment = false;
let activeFlow = 0;
let activeHeight = 0;
let mouseDown = false;
let toastTimeout = null;
const gripRotation = new THREE.Quaternion();
const gripOffset = new THREE.Quaternion();
const viewRotation = new THREE.Quaternion();
const forward = new THREE.Vector3();

function drawVRPanel() {
  const g = hudCtx;
  g.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
  g.fillStyle = '#20211c';
  g.fillRect(0, 0, hudCanvas.width, hudCanvas.height);
  g.fillStyle = '#d7b489';
  g.font = '600 30px sans-serif';
  g.fillText('拉花练习', 27, 49);
  g.fillStyle = '#eee8da';
  g.font = '27px sans-serif';
  if (!xrSource) {
    g.fillText('握住手柄，像端着直立的奶缸', 27, 105);
    g.fillText('按一下扳机校准握姿', 27, 149);
  } else {
    g.fillText('前倾出奶，扶正停流', 27, 105);
    g.fillText(`高度 ${activeHeight.toFixed(1)} cm    流量 ${activeFlow.toFixed(1)} ml/s`, 27, 149);
  }
  g.fillStyle = '#b3b4a7';
  g.font = '22px sans-serif';
  const note = state.milkMl <= 0.01 ? '奶缸已空，重新打开网页可再练一杯' : xrSource ? '竖直握稳并按一下扳机，可重新校准' : '校准后，移动手柄和转动手腕来倒奶';
  g.fillText(note, 27, 211);
  hudTexture.needsUpdate = true;
}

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
  document.querySelector('.recipe-meter span').style.width = `${Math.max(0, state.milkMl / fullPitcherMl * 100)}%`;
}

function setPouring(value) {
  const next = Boolean(value) && state.milkMl > 0;
  if (state.pouring === next) return;
  state.pouring = next;
  if (next) {
    state.lastPourAt = performance.now();
    if (state.recording.length === 0) state.elapsed = 0;
  }
  updateStatus();
}

function updatePointer(event) {
  const b = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - b.left) / b.width) * 2 - 1;
  pointer.y = -((event.clientY - b.top) / b.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.ray.intersectPlane(pourPlane, aimPoint);
  if (hit) {
    state.aim.copy(aimPoint);
    workstation.worldToLocal(state.aim);
    state.aim.y = surfaceY;
    state.aimValid = Math.hypot(state.aim.x, state.aim.z) < surfaceRadius;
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
  state.milkMl = initialMilkMl;
  state.cupMl = initialCoffeeMl;
  updateLiquidLevel();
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
  state.milkMl = initialMilkMl;
  state.cupMl = initialCoffeeMl;
  updateLiquidLevel();
  state.elapsed = 0;
  state.replay = { samples: take, index: 0, time: 0 };
  setPouring(false);
  say('正在回放倒奶轨迹');
});

function flightTime(targetY) {
  const h = tipWorld.y - targetY;
  return h >= 0 ? (jetVelocity.y + Math.sqrt(jetVelocity.y ** 2 + 2 * gravity * h)) / gravity : 0;
}

function jetPoint(t, target) {
  target.copy(tipWorld).addScaledVector(jetVelocity, t);
  target.y -= 0.5 * gravity * t * t;
}

function alignWorkstation(frame, space) {
  const viewer = frame.getViewerPose(space);
  if (!viewer) return;
  const { position, orientation } = viewer.transform;
  viewRotation.set(orientation.x, orientation.y, orientation.z, orientation.w);
  forward.set(0, 0, -1).applyQuaternion(viewRotation);
  forward.y = 0;
  if (forward.lengthSq() < 0.01) return;
  forward.normalize();
  workstation.rotation.y = Math.atan2(-forward.x, -forward.z);
  workstation.position.set(position.x + forward.x * 0.56, 0, position.z + forward.z * 0.56);
  pendingAlignment = false;
}

function updateXRPour(frame) {
  const session = renderer.xr.getSession();
  const space = renderer.xr.getReferenceSpace();
  activeFlow = 0;
  activeHeight = 0;
  state.aimValid = false;
  if (!frame || !space || session.visibilityState !== 'visible') return;
  if (pendingAlignment) alignWorkstation(frame, space);
  if (pendingAlignment) return;

  const source = requestedSource || xrSource;
  const pose = source?.gripSpace && frame.getPose(source.gripSpace, space);
  if (!pose || pose.emulatedPosition) {
    jug.visible = !xrSource;
    if (!xrSource) {
      jug.position.set(0.11, tableSize.height + 0.035, 0.01);
      workstation.localToWorld(jug.position);
      jug.quaternion.copy(workstation.quaternion);
    }
    return;
  }
  const { position, orientation } = pose.transform;
  gripRotation.set(orientation.x, orientation.y, orientation.z, orientation.w);
  if (requestedSource) {
    xrSource = requestedSource;
    requestedSource = null;
    gripOffset.copy(gripRotation).invert().multiply(workstation.quaternion);
  }
  jug.visible = true;
  jug.position.set(position.x, position.y, position.z);
  jug.quaternion.copy(gripRotation).multiply(gripOffset);
  tipWorld.copy(spoutOffset).applyQuaternion(jug.quaternion).add(jug.position);
  activeHeight = Math.max(0, (tipWorld.y - surfaceY) * 100);

  forward.set(0, 0, -1).applyQuaternion(jug.quaternion);
  const pitch = Math.asin(THREE.MathUtils.clamp(-forward.y, -1, 1));
  const fill = THREE.MathUtils.clamp(state.milkMl / initialMilkMl, 0, 1);
  const startAngle = THREE.MathUtils.degToRad(32 - 17 * fill);
  const fullAngle = THREE.MathUtils.degToRad(76 - 10 * fill);
  if (state.milkMl <= 0.01 || tipWorld.y <= tableSize.height) return;
  activeFlow = 9 * THREE.MathUtils.smoothstep(pitch, startAngle, fullAngle);

  jetVelocity.copy(forward).multiplyScalar(0.09 + 0.031 * activeFlow);
  const cupRimY = tableSize.height + cupRimHeight;
  const surfaceTime = flightTime(surfaceY);
  if (surfaceTime > 0) {
    jetPoint(surfaceTime, state.aim);
    workstation.worldToLocal(state.aim);
    state.aimValid = Math.hypot(state.aim.x, state.aim.z) < surfaceRadius;
    if (state.aimValid && tipWorld.y > cupRimY) {
      jetPoint(flightTime(cupRimY), aimPoint);
      workstation.worldToLocal(aimPoint);
      state.aimValid = Math.hypot(aimPoint.x, aimPoint.z) < cupOpeningRadius;
    }
  }
  jetSeconds = state.aimValid ? surfaceTime : flightTime(tableSize.height);
}

function updateDesktopPour() {
  jug.visible = true;
  activeFlow = state.pouring && state.aimValid ? state.flow : 0;
  activeHeight = state.height;
  jug.rotation.set(activeFlow > 0 ? -0.65 : -0.12, Math.PI, 0, 'YXZ');
  const limit = 0.070;
  tipWorld.set(
    THREE.MathUtils.clamp(state.aim.x, -limit, limit),
    surfaceY + state.height / 100,
    THREE.MathUtils.clamp(state.aim.z, -limit, limit),
  );
  jug.position.copy(tipWorld).sub(aimPoint.copy(spoutOffset).applyQuaternion(jug.quaternion));
  jetVelocity.set(0, 0, 0);
  jetSeconds = flightTime(surfaceY);
}

function updateStream() {
  stream.visible = activeFlow > 0.05 && jetSeconds > 0;
  if (!stream.visible) return;
  const radius = 0.0011 + Math.sqrt(activeFlow / 9) * 0.0014;
  previousPoint.copy(tipWorld);
  for (let i = 0; i < streamSegments; i++) {
    jetPoint(jetSeconds * (i + 1) / streamSegments, nextPoint);
    segment.position.copy(previousPoint).lerp(nextPoint, 0.5);
    const length = aimPoint.copy(nextPoint).sub(previousPoint).length();
    segment.quaternion.setFromUnitVectors(vertical, aimPoint.normalize());
    segment.scale.set(radius, length + 0.0005, radius);
    segment.updateMatrix();
    stream.setMatrixAt(i, segment.matrix);
    previousPoint.copy(nextPoint);
  }
  stream.instanceMatrix.needsUpdate = true;
}

function updateRing() {
  ring.visible = state.aimValid && (!state.vr || activeFlow > 0.05);
  ring.position.set(state.aim.x, surfaceY + 0.0005, state.aim.z);
  ring.material.opacity = state.pouring ? 0.80 : 0.52;
}

function applyPour(dt, replaying) {
  if (activeFlow <= 0.05) return false;
  const available = Math.min(state.milkMl, activeFlow * dt);
  const incoming = state.aimValid ? Math.min(capacityMl - state.cupMl, available) : 0;
  state.milkMl -= available;
  if (!replaying) state.elapsed += dt;
  if (incoming > 0) {
    fluid.step(dt, true, state.aim.x / surfaceRadius, state.aim.z / surfaceRadius, incoming / dt, activeHeight);
    if (!replaying) {
      state.recording.push({ x: state.aim.x, z: state.aim.z, flow: incoming / dt, height: activeHeight, dt });
    }
    state.cupMl += incoming;
    updateLiquidLevel();
  }
  state.lastPourAt = performance.now();
  if (state.milkMl <= 0.01) {
    if (!state.vr) setPouring(false);
    say('奶缸已空');
  }
  return incoming > 0;
}

function updateReplay(dt) {
  if (!state.replay) return false;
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
  state.replay.time += dt;
  while (state.replay.index < state.replay.samples.length && state.replay.time >= state.replay.samples[state.replay.index].dt) {
    state.replay.time -= state.replay.samples[state.replay.index].dt;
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
  const session = renderer.xr.getSession();
  state.vr = true;
  state.replay = null;
  mouseDown = false;
  pendingAlignment = true;
  hudPanel.visible = true;
  session.addEventListener('select', ({ inputSource }) => {
    if (inputSource.gripSpace) requestedSource = inputSource;
  });
  session.addEventListener('inputsourceschange', ({ removed }) => {
    if (removed.includes(xrSource)) xrSource = null;
    if (removed.includes(requestedSource)) requestedSource = null;
  });
  drawVRPanel();
  document.querySelector('#vrLabel').textContent = '退出 VR';
  document.querySelector('#sceneHint').lastElementChild.textContent = '握住手柄，像端着直立的奶缸，按一下扳机校准';
  updateStatus();
});
renderer.xr.addEventListener('sessionend', () => {
  state.vr = false;
  xrSource = null;
  requestedSource = null;
  workstation.position.set(0, 0, 0);
  workstation.rotation.y = 0;
  hudPanel.visible = false;
  positionDesktopCamera();
  resize();
  state.aim.set(0, surfaceY, 0);
  state.aimValid = true;
  setPouring(false);
  document.querySelector('#vrLabel').textContent = '进入 VR';
  document.querySelector('#sceneHint').lastElementChild.textContent = '移动光标选择落点，按住鼠标开始注奶';
  updateStatus();
});

document.querySelector('#vrButton').addEventListener('click', async () => {
  if (renderer.xr.isPresenting) { await renderer.xr.getSession()?.end(); return; }
  if (!navigator.xr?.isSessionSupported) { say('当前浏览器没有提供 WebXR，请用 PICO 浏览器打开 HTTPS 网页'); return; }
  try {
    const supported = await navigator.xr.isSessionSupported('immersive-vr');
    if (!supported) { say('未检测到沉浸式 VR 支持，请在 PICO 浏览器和头显模式中打开'); return; }
    const session = await navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['local-floor'] });
    await renderer.xr.setSession(session);
  } catch (error) {
    const name = error instanceof Error ? error.name : 'XR error';
    say(name === 'NotAllowedError' ? 'WebXR 请求未获准，请在头显中允许进入 VR' : '无法启动 WebXR，请确认网页通过 HTTPS 打开');
  }
});

let lastUIAt = 0;
function animate(now, frame) {
  const frameDt = Math.min(clock.getDelta(), 0.05);
  const replaying = !state.vr && updateReplay(frameDt);
  if (state.vr) {
    updateXRPour(frame);
    setPouring(activeFlow > 0.05);
  } else {
    setPouring(replaying || mouseDown || pourButton.matches(':active'));
    updateDesktopPour();
  }
  const enteringCup = frameDt > 0 && applyPour(frameDt, replaying);
  if (!enteringCup && performance.now() - state.lastPourAt < 1800) {
    fluid.step(frameDt, false, 0, 0, 0, 0);
  }
  updateStream();
  updateRing();
  if (now - lastUIAt > 110) {
    lastUIAt = now;
    if (state.vr) drawVRPanel();
    updateStatus();
    updateTimer();
  }
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(animate);

if (navigator.xr?.isSessionSupported) {
  navigator.xr.isSessionSupported('immersive-vr').then((supported) => {
    document.querySelector('#vrButton').setAttribute('aria-label', supported ? '进入 PICO VR' : 'WebXR 当前不可用');
    if (!supported) document.querySelector('#vrButton').title = '请在支持 WebXR 的 PICO 浏览器中通过 HTTPS 打开';
  }).catch(() => {});
}
