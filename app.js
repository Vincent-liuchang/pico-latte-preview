import * as THREE from './vendor/three.module.js';
import { CupSurface } from './cup-surface.js?v=0.4';
import { MilkJet, PitcherSurface } from './pour-visuals.js';

import { TABLE as tableSize, CUP_BASE as cupBaseRadius, CUP_FLOOR as cupFloor,
  CUP_OPENING as cupOpeningRadius, PARKED_PITCHER, SPOUT as spout, makeTable, makeCup, makePitcherBody,
} from './workbench.js?v=0.5';
import { PitcherCollision, firstSolidAlongJet } from './collision.js?v=0.5';
import { HandPour, isController } from './hand-pour.js?v=0.6';

const vrButton = document.querySelector('#vrButton');
const vrLabel = document.querySelector('#vrLabel');
const secureXR = window.isSecureContext;
const hostedVR = 'https://vincent-liuchang.github.io/pico-latte-preview/?v=0.6.1';
if (!secureXR) {
  vrLabel.textContent = '打开 HTTPS 版';
  vrButton.setAttribute('aria-label', '打开支持沉浸式 VR 的 HTTPS 试玩页');
  document.querySelector('#xrIntro').textContent =
    '局域网 HTTP 页面可用于普通预览。要在头显里进入沉浸式 VR，请点「打开 HTTPS 版」。';
  vrButton.addEventListener('click', () => window.location.assign(hostedVR));
}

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
renderer.xr.setReferenceSpaceType('local');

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

workstation.add(makeTable());
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(40, 40),
  new THREE.MeshStandardMaterial({ color: '#24241f', roughness: 0.93 }),
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

const cup = makeCup();
workstation.add(cup);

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

const surfaceResolution = 160;
const surfaceCanvas = document.createElement('canvas');
surfaceCanvas.width = surfaceCanvas.height = surfaceResolution;
const surfaceTexture = new THREE.CanvasTexture(surfaceCanvas);
surfaceTexture.colorSpace = THREE.SRGBColorSpace;
surfaceTexture.generateMipmaps = false;
surfaceTexture.minFilter = THREE.LinearFilter;
const fluid = new CupSurface(surfaceCanvas, () => { surfaceTexture.needsUpdate = true; });
const coffeeDisk = new THREE.Mesh(
  new THREE.CircleGeometry(1, 72),
  new THREE.MeshPhysicalMaterial({ map: surfaceTexture, roughness: 0.32, clearcoat: 0.56, clearcoatRoughness: 0.24 }),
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
const jugBody = makePitcherBody();
jug.add(jugBody);
const spoutOffset = spout.clone().add(jugBody.position);
const pitcherMilk = new PitcherSurface(jugBody);
const feedGeometry = new THREE.BufferGeometry();
feedGeometry.setAttribute('position', new THREE.Float32BufferAttribute([
  -0.0045, 0.0651, -0.0260, 0.0045, 0.0651, -0.0260,
  -0.0022, 0.0646, -0.0350, 0.0022, 0.0646, -0.0350,
  -0.0017, 0.0650, -0.0430, 0.0017, 0.0650, -0.0430,
], 3));
feedGeometry.setIndex([0, 2, 1, 1, 2, 3, 2, 4, 3, 3, 4, 5]);
feedGeometry.computeVertexNormals();
const milkLip = new THREE.Mesh(feedGeometry, new THREE.MeshStandardMaterial({
  color: '#f3e4c7', roughness: 0.42, side: THREE.DoubleSide,
}));
milkLip.visible = false;
jugBody.add(milkLip);
scene.add(jug);
const jet = new MilkJet(scene);
const pitcherCollision = new PitcherCollision();
const handPour = new HandPour(scene);
const desiredPosition = new THREE.Vector3();
const desiredRotation = new THREE.Quaternion();
const inverseTableRotation = new THREE.Quaternion();
const localPose = new THREE.Vector3();
const localRotation = new THREE.Quaternion();
const parkedRotation = new THREE.Quaternion();
const desktopAim = new THREE.Vector3();
let desktopAimValid = true;
const localJetOrigin = new THREE.Vector3();
const localJetVelocity = new THREE.Vector3();

const mugShadow = new THREE.Mesh(
  new THREE.CircleGeometry(0.052, 40),
  new THREE.MeshBasicMaterial({ color: '#171511', transparent: true, opacity: 0.25 }),
);
mugShadow.rotation.x = -Math.PI / 2;
mugShadow.position.set(0.007, tableSize.height + 0.0001, 0.007);
mugShadow.scale.set(1.13, 0.85, 1);
workstation.add(mugShadow);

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
const clock = new THREE.Clock();
const gravity = 9.81;
let jetSeconds = 0;
let xrSource = null;
let requestedSource = null;
let pendingAlignment = false;
let hasFloorReference = false;
let xrLaunching = false;
let hasController = false;
let returnStage = 0;
const returnTarget = new THREE.Vector3();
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
  const usingHands = Boolean(handPour.source || !hasController);
  if (handPour.source || xrSource) {
    g.fillText(usingHands ? '保持捏合，转动手腕倒奶' : '前倾出奶，扶正停流', 27, 105);
    g.fillText(`高度 ${activeHeight.toFixed(1)} cm    流量 ${activeFlow.toFixed(1)} ml/s`, 27, 149);
  } else if (usingHands) {
    g.fillText('看向奶缸，拇指与食指捏合拿起', 27, 105);
    g.fillText('移动手掌，向前倾腕倒奶', 27, 149);
  } else {
    g.fillText('握住手柄，像端着直立的奶缸', 27, 105);
    g.fillText('按一下扳机校准握姿', 27, 149);
  }
  g.fillStyle = '#b3b4a7';
  g.font = '22px sans-serif';
  const note = pitcherCollision.blocked ? '奶缸碰到物体 · 试试抬高或沿边移动'
    : state.milkMl <= 0.01 ? '奶缸已空，重新打开网页可再练一杯'
    : usingHands ? '扶正停流 · 松开手指放回奶缸'
    : '竖直握稳并按一下扳机，可重新校准';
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
  document.querySelector('#statusText').textContent = state.vr ? 'VR 已连接' : state.pouring ? '正在注奶' : '模拟就绪';
  document.querySelector('#pourLabel').textContent = state.pouring ? '正在注奶' : '按住注奶';
  document.querySelector('#pourButton').classList.toggle('active', state.pouring);
  document.querySelector('#milkAmount').firstChild.textContent = `${Math.max(0, state.milkMl).toFixed(0)} `;
  document.querySelector('.recipe-meter span').style.width = `${Math.max(0, state.milkMl / fullPitcherMl * 100)}%`;
}

function setPouring(value) {
  const next = Boolean(value) && state.milkMl > 0.01;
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
    desktopAim.copy(aimPoint);
    workstation.worldToLocal(desktopAim);
    desktopAim.y = surfaceY;
    desktopAimValid = Math.hypot(desktopAim.x, desktopAim.z) < surfaceRadius;
  } else desktopAimValid = false;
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
  jet.reset();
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
  jet.reset();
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

function placePitcher(onDesktop = false) {
  inverseTableRotation.copy(workstation.quaternion).invert();
  workstation.worldToLocal(localPose.copy(desiredPosition));
  localRotation.copy(inverseTableRotation).multiply(desiredRotation);
  if (onDesktop && pitcherCollision.intersects(localPose, localRotation)) {
    // The desktop cursor can request an unreachable point inside the ceramic.
    // Find the lowest clear pose directly above that point, in meters.
    const minimum = localPose.y;
    let low = minimum;
    let high = minimum + 0.090;
    localPose.y = high;
    if (!pitcherCollision.intersects(localPose, localRotation)) {
      for (let i = 0; i < 8; i++) {
        localPose.y = (low + high) / 2;
        if (pitcherCollision.intersects(localPose, localRotation)) low = localPose.y;
        else high = localPose.y;
      }
      localPose.y = high + 0.00025;
    } else {
      localPose.y = minimum;
    }
  }
  pitcherCollision.solve(localPose, localRotation, PARKED_PITCHER, parkedRotation);
  workstation.localToWorld(jug.position.copy(pitcherCollision.position));
  jug.quaternion.copy(workstation.quaternion).multiply(pitcherCollision.rotation);
  tipWorld.copy(spoutOffset).applyQuaternion(jug.quaternion).add(jug.position);
  activeHeight = Math.max(0, (tipWorld.y - surfaceY - workstation.position.y) * 100);
}

function tracePour() {
  state.aimValid = false;
  if (activeFlow <= 0.03) {
    jetSeconds = 0;
    return;
  }
  const surfaceTime = flightTime(surfaceY + workstation.position.y);
  let canReachCoffee = false;
  if (surfaceTime > 0) {
    jetPoint(surfaceTime, state.aim);
    workstation.worldToLocal(state.aim);
    canReachCoffee = Math.hypot(state.aim.x, state.aim.z) < surfaceRadius;
  }
  const stop = canReachCoffee ? surfaceTime : flightTime(workstation.position.y);
  workstation.worldToLocal(localJetOrigin.copy(tipWorld));
  localJetVelocity.copy(jetVelocity).applyQuaternion(inverseTableRotation);
  const contact = firstSolidAlongJet(localJetOrigin, localJetVelocity, stop);
  state.aimValid = canReachCoffee && contact === null;
  jetSeconds = contact === null ? stop : Math.max(0.001, contact);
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
  // Match a seated tabletop when the browser can only provide a viewer-level origin.
  const floorY = hasFloorReference ? 0 : position.y - 1.22;
  workstation.position.set(position.x + forward.x * 0.56, floorY, position.z + forward.z * 0.56);
  floor.position.y = floorY;
  pendingAlignment = false;
}

function parkPitcher(dt) {
  jug.visible = true;
  returnTarget.copy(PARKED_PITCHER);
  const current = pitcherCollision.position;
  const clearHeight = tableSize.height + 0.152;
  // Lift before moving between the cup and the parked pose.
  if (returnStage === 1) {
    returnTarget.set(current.x, Math.max(current.y, clearHeight), current.z);
    if (current.y >= clearHeight - 0.004) returnStage = 2;
  } else if (returnStage === 2) {
    returnTarget.y = Math.max(current.y, clearHeight);
    if (Math.hypot(current.x - PARKED_PITCHER.x, current.z - PARKED_PITCHER.z) < 0.004) returnStage = 3;
  } else if (returnStage === 3 && current.distanceToSquared(PARKED_PITCHER) < 0.000025) {
    returnStage = 0;
  }
  if (pitcherCollision.initialized) {
    const distance = returnTarget.distanceTo(current);
    if (distance > 0.8 * dt && distance > 0) {
      returnTarget.lerp(current, 1 - 0.8 * dt / distance);
    }
  }
  workstation.localToWorld(desiredPosition.copy(returnTarget));
  desiredRotation.copy(workstation.quaternion);
  placePitcher();
  pitcherMilk.update(dt, jug.quaternion, state.milkMl);
}

function updateXRPour(frame, dt) {
  const session = renderer.xr.getSession();
  const space = renderer.xr.getReferenceSpace();
  activeFlow = 0;
  activeHeight = 0;
  state.aimValid = false;
  if (!frame || !space || session.visibilityState !== 'visible') {
    handPour.hideHands();
    return;
  }
  if (pendingAlignment) alignWorkstation(frame, space);
  if (pendingAlignment) return;

  hasController = Array.from(session.inputSources).some(isController);
  handPour.updateHands(frame, space, session.inputSources);
  if (handPour.source) {
    if (!handPour.updateGrab(frame, space, jug, desiredPosition, desiredRotation)) return;
  } else {
    const source = requestedSource || xrSource;
    const pose = source?.gripSpace && frame.getPose(source.gripSpace, space);
    if (!pose || pose.emulatedPosition) {
      if (!xrSource) parkPitcher(dt);
      return;
    }
    const { position, orientation } = pose.transform;
    gripRotation.set(orientation.x, orientation.y, orientation.z, orientation.w);
    if (requestedSource) {
      xrSource = requestedSource;
      requestedSource = null;
      gripOffset.copy(gripRotation).invert().multiply(workstation.quaternion);
    }
    desiredPosition.set(position.x, position.y, position.z);
    desiredRotation.copy(gripRotation).multiply(gripOffset);
  }
  jug.visible = true;
  placePitcher();
  forward.set(0, 0, -1).applyQuaternion(jug.quaternion);
  pitcherMilk.update(dt, jug.quaternion, state.milkMl);
  const pitch = Math.asin(THREE.MathUtils.clamp(-forward.y, -1, 1));
  const tilt = THREE.MathUtils.smoothstep(pitch, 0.07, 0.43);
  const head = pitcherMilk.headAt(spout);
  if (state.milkMl <= 0.01 || tipWorld.y <= tableSize.height + workstation.position.y) return;
  activeFlow = 9 * tilt * THREE.MathUtils.smoothstep(head, -0.001, 0.023);
  jetVelocity.copy(forward).multiplyScalar(0.16 + 0.035 * activeFlow);
  tracePour();
}

const desktopEuler = new THREE.Euler(0, Math.PI, 0, 'YXZ');
function updateDesktopPour(dt) {
  jug.visible = true;
  activeFlow = state.pouring && desktopAimValid ? state.flow : 0;
  const empty = 1 - state.milkMl / initialMilkMl;
  const closeToSurface = 1 - THREE.MathUtils.smoothstep(state.height, 0.5, 7);
  const tilt = activeFlow > 0 ? Math.min(1.52, 0.70 + empty * 0.52 + 0.51 * closeToSurface) : 0;
  desktopEuler.x = -tilt;
  desiredRotation.setFromEuler(desktopEuler);
  const limit = 0.070;
  tipWorld.set(
    THREE.MathUtils.clamp(desktopAim.x, -limit, limit),
    surfaceY + state.height / 100,
    THREE.MathUtils.clamp(desktopAim.z, -limit, limit),
  );
  jetVelocity.set(0, -0.22 - activeFlow * 0.024, activeFlow > 0 ? 0.13 : 0);
  const requestedFlight = flightTime(surfaceY);
  tipWorld.addScaledVector(aimPoint.set(jetVelocity.x, 0, jetVelocity.z), -requestedFlight);
  desiredPosition.copy(tipWorld).sub(aimPoint.copy(spoutOffset).applyQuaternion(desiredRotation));
  placePitcher(true);
  pitcherMilk.update(dt, jug.quaternion, state.milkMl);
  tracePour();
}

function updateRing() {
  ring.visible = desktopAimValid && !state.vr && activeFlow <= 0.03;
  ring.position.set(desktopAim.x, surfaceY + 0.0005, desktopAim.z);
  ring.material.opacity = 0.52;
}

function advanceMilk(dt, replaying) {
  let incoming = 0;
  let meanX = 0;
  let meanZ = 0;
  let meanHeight = 0;
  let meanSpeed = 0;
  let meanVX = 0;
  let meanVZ = 0;
  jet.advance(dt, ({ impact, volume }) => {
    const amount = Math.min(capacityMl - state.cupMl - incoming, volume);
    if (amount <= 0) return;
    incoming += amount;
    meanX += amount * impact.x;
    meanZ += amount * impact.z;
    meanHeight += amount * impact.height;
    meanSpeed += amount * impact.speed;
    meanVX += amount * impact.streamX;
    meanVZ += amount * impact.streamZ;
  });

  if (activeFlow > 0.03 && jetSeconds > 0 && state.milkMl > 0.01) {
    const volume = Math.min(state.milkMl, activeFlow * dt);
    const yaw = workstation.rotation.y;
    const impact = state.aimValid ? {
      x: state.aim.x, z: state.aim.z, height: activeHeight,
      speed: gravity * jetSeconds - jetVelocity.y,
      streamX: Math.cos(yaw) * jetVelocity.x - Math.sin(yaw) * jetVelocity.z,
      streamZ: Math.sin(yaw) * jetVelocity.x + Math.cos(yaw) * jetVelocity.z,
    } : null;
    jet.emit({
      position: tipWorld, velocity: jetVelocity, impact, volume, rate: volume / dt, duration: jetSeconds,
    });
    state.milkMl -= volume;
    if (!replaying) state.elapsed += dt;
    if (state.milkMl <= 0.01) say('奶缸已空');
  }

  if (incoming > 0) {
    const x = meanX / incoming;
    const z = meanZ / incoming;
    const rate = incoming / dt;
    const height = meanHeight / incoming;
    fluid.step(dt, {
      x: x / surfaceRadius, z: z / surfaceRadius, rate, height,
      speed: meanSpeed / incoming, streamX: meanVX / incoming, streamZ: meanVZ / incoming,
    });
    if (!replaying) state.recording.push({ x, z, flow: rate, height, dt });
    state.cupMl += incoming;
    updateLiquidLevel();
    state.lastPourAt = performance.now();
  } else if (performance.now() - state.lastPourAt < 1700) {
    fluid.step(dt, null);
  }
}

function updateReplay(dt) {
  if (!state.replay) return false;
  const current = state.replay.samples[state.replay.index];
  if (!current) { state.replay = null; say('回放完成'); return false; }
  desktopAim.set(current.x, surfaceY, current.z);
  desktopAimValid = true;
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
  jet.reset();
  pitcherCollision.reset();
  handPour.reset();
  returnStage = 0;
  hasController = false;
  mouseDown = false;
  pendingAlignment = true;
  hudPanel.visible = true;
  const releasePinch = inputSource => {
    if (handPour.source !== inputSource) return;
    handPour.release(inputSource);
    returnStage = 1;
  };
  session.addEventListener('selectstart', event => {
    if (pendingAlignment) return;
    if (handPour.grab(event, renderer.xr.getReferenceSpace(), jug)) {
      requestedSource = xrSource = null;
      returnStage = 0;
    }
  });
  session.addEventListener('select', ({ inputSource }) => {
    if (isController(inputSource) && !handPour.source) requestedSource = inputSource;
  });
  session.addEventListener('selectend', ({ inputSource }) => releasePinch(inputSource));
  session.addEventListener('inputsourceschange', ({ removed }) => {
    for (const inputSource of removed) releasePinch(inputSource);
    if (removed.includes(xrSource)) {
      xrSource = null;
      returnStage = 1;
    }
    if (removed.includes(requestedSource)) requestedSource = null;
  });
  session.addEventListener('visibilitychange', () => {
    if (session.visibilityState !== 'visible' && handPour.source) releasePinch(handPour.source);
  });
  drawVRPanel();
  document.querySelector('#vrLabel').textContent = '退出 VR';
  document.querySelector('#sceneHint').lastElementChild.textContent = 'Vision Pro：看向奶缸并捏合 · PICO：按扳机校准';
  updateStatus();
});
renderer.xr.addEventListener('sessionend', () => {
  state.vr = false;
  jet.reset();
  pitcherCollision.reset();
  handPour.reset();
  returnStage = 0;
  hasFloorReference = false;
  xrSource = null;
  requestedSource = null;
  workstation.position.set(0, 0, 0);
  workstation.rotation.y = 0;
  floor.position.y = 0;
  hudPanel.visible = false;
  positionDesktopCamera();
  resize();
  desktopAim.set(0, surfaceY, 0);
  desktopAimValid = true;
  setPouring(false);
  document.querySelector('#vrLabel').textContent = '进入 VR';
  document.querySelector('#sceneHint').lastElementChild.textContent = '移动光标选择落点，按住鼠标开始注奶';
  updateStatus();
});

async function enterVR() {
  if (renderer.xr.isPresenting) { await renderer.xr.getSession()?.end(); return; }
  if (xrLaunching) return;
  if (!navigator.xr?.requestSession) { say('请在 Vision Pro 的 Safari 或 PICO 浏览器中打开此 HTTPS 页面'); return; }
  let session;
  xrLaunching = true;
  try {
    session = await navigator.xr.requestSession('immersive-vr', {
      optionalFeatures: ['local-floor', 'hand-tracking'],
    });
    hasFloorReference = Boolean(await session.requestReferenceSpace('local-floor').catch(() => null));
    renderer.xr.setReferenceSpaceType(hasFloorReference ? 'local-floor' : 'local');
    await renderer.xr.setSession(session);
  } catch (error) {
    await session?.end().catch(() => {});
    const name = error instanceof Error ? error.name : '';
    const message = name === 'NotAllowedError' || name === 'SecurityError'
      ? '浏览器未允许沉浸式 VR，请在头显中授权后重试'
      : name === 'NotSupportedError' ? '此浏览器无法启动 WebXR 沉浸式 VR'
        : '沉浸式 VR 初始化失败，请刷新后重试';
    say(message);
  } finally {
    xrLaunching = false;
  }
}
if (secureXR) vrButton.addEventListener('click', enterVR);

let lastUIAt = 0;
function animate(now, frame) {
  const frameDt = Math.min(clock.getDelta(), 0.05);
  const replaying = !state.vr && updateReplay(frameDt);
  if (state.vr) {
    updateXRPour(frame, frameDt);
    setPouring(activeFlow > 0.05);
  } else {
    setPouring(replaying || mouseDown || pourButton.matches(':active'));
    updateDesktopPour(frameDt);
  }
  if (frameDt > 0) advanceMilk(frameDt, replaying);
  milkLip.visible = jug.visible && activeFlow > 0.18;
  jet.draw(tipWorld, jetVelocity, jetSeconds > 0 ? activeFlow : 0);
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

if (secureXR && navigator.xr?.isSessionSupported) {
  navigator.xr.isSessionSupported('immersive-vr').then((supported) => {
    vrButton.setAttribute('aria-label', supported ? '进入沉浸式 VR' : 'WebXR 当前不可用');
    if (!supported) vrButton.title = '请在 Vision Pro 的 Safari 或 PICO 浏览器中打开';
  }).catch(() => {});
}
