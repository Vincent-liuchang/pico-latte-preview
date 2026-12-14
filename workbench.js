import * as THREE from './vendor/three.module.js';

export const TABLE = { width: 1.20, depth: 0.60, height: 0.75, thickness: 0.028, z: -0.14, bevel: 0.004 };
export const LEG_WIDTH = 0.048;
export const LEG_POSITIONS = [-0.54, 0.54].flatMap(x => [-0.245, 0.245].map(z => [x, z + TABLE.z]));
export const CUP_FLOOR = 0.006;
export const CUP_RIM = 0.060;
export const CUP_OPENING = 0.041;
export const CUP_BASE = 0.028;
export const CUP_PROFILE = [
  [0, 0], [0.027, 0], [0.030, 0.001], [0.0325, 0.004],
  [0.0352, 0.012], [0.0383, 0.023], [0.0410, 0.036], [0.0434, 0.049],
  [0.0447, 0.056], [0.045, 0.058], [0.0444, 0.0594], [0.0430, CUP_RIM],
  [0.0419, 0.0595], [CUP_OPENING, 0.058], [0.0385, 0.048], [0.036, 0.038],
  [0.0325, 0.024], [0.0295, 0.012], [CUP_BASE, CUP_FLOOR], [0, CUP_FLOOR],
];
const PITCHER_OUTSIDE = [
  [0.024, 0], [0.026, 0.001], [0.0280, 0.004], [0.0294, 0.011],
  [0.030, 0.023], [0.0297, 0.039], [0.0292, 0.054], [0.0285, 0.0635], [0.0285, 0.065],
];
const PITCHER_PROFILE = [
  [0, 0], ...PITCHER_OUTSIDE, [0.0276, 0.065], [0.0272, 0.064],
  [0.0275, 0.059], [0.0286, 0.023], [0.0260, 0.006], [0.024, 0.0035], [0, 0.0035],
];
export const JUG_BODY_ORIGIN = new THREE.Vector3(0, -0.035, -0.044);
export const SPOUT = new THREE.Vector3(0, 0.065, -0.043);
export const PARKED_PITCHER = new THREE.Vector3(0.124, TABLE.height + 0.037, 0.015);
export const CUP_HANDLE_RADIUS = 0.0041;
export const JUG_HANDLE_RADIUS = 0.0028;

function curve(points) {
  return new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point)));
}

const cupHandle = curve([
  [0.0405, 0.0465, 0], [0.055, 0.050, 0], [0.065, 0.046, 0],
  [0.068, 0.035, 0], [0.063, 0.024, 0], [0.052, 0.0175, 0], [0.0355, 0.019, 0],
]);
const jugHandle = curve([
  [0, 0.051, 0.028], [0, 0.053, 0.044], [0, 0.049, 0.053],
  [0, 0.038, 0.057], [0, 0.024, 0.050], [0, 0.018, 0.040], [0, 0.021, 0.029],
]);
export const CUP_HANDLE_POINTS = cupHandle.getSpacedPoints(20);
export const JUG_HANDLE_POINTS = jugHandle.getSpacedPoints(20);

function lathe(profile, segments) {
  return new THREE.LatheGeometry(profile.map(([radius, height]) => new THREE.Vector2(radius, height)), segments);
}

function spoutExtension(y, facing) {
  const taper = THREE.MathUtils.smoothstep(y, 0.048, 0.065);
  return 0.0145 * taper * Math.max(0, facing) ** 25;
}

function handleMesh(path, radius, material) {
  return new THREE.Mesh(new THREE.TubeGeometry(path, 30, radius, 10, false), material);
}

export function makeCup() {
  const group = new THREE.Group();
  const glaze = new THREE.MeshPhysicalMaterial({
    color: '#e9e0ce', roughness: 0.23, clearcoat: 0.52, clearcoatRoughness: 0.2,
  });
  group.add(new THREE.Mesh(lathe(CUP_PROFILE, 88), glaze));
  group.add(handleMesh(cupHandle, CUP_HANDLE_RADIUS, glaze));
  group.position.y = TABLE.height;
  return group;
}

export function makePitcherBody() {
  const group = new THREE.Group();
  group.position.copy(JUG_BODY_ORIGIN);
  const steel = new THREE.MeshPhysicalMaterial({
    color: '#a8b1af', metalness: 0.62, roughness: 0.24, clearcoat: 0.36, clearcoatRoughness: 0.28,
  });
  const geometry = lathe(PITCHER_PROFILE, 88);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const radius = Math.hypot(x, z);
    if (radius < 0.001) continue;
    const stretch = 1 + spoutExtension(y, -z / radius) / radius;
    position.setXYZ(i, x * stretch, y, z * stretch);
  }
  geometry.computeVertexNormals();
  group.add(new THREE.Mesh(geometry, steel));
  group.add(handleMesh(jugHandle, JUG_HANDLE_RADIUS, steel));
  return group;
}

// Dense samples cover the rotating silhouette, open lip, bottom and handle.
export function makePitcherProbes() {
  const points = [];
  for (let band = 0; band < PITCHER_OUTSIDE.length; band++) {
    const [radius, height] = PITCHER_OUTSIDE[band];
    const next = PITCHER_OUTSIDE[band + 1];
    const span = next ? Math.max(1, Math.ceil((next[1] - height) / 0.008)) : 1;
    for (let step = 0; step < span; step++) {
      const y = next ? THREE.MathUtils.lerp(height, next[1], step / span) : height;
      const r = next ? THREE.MathUtils.lerp(radius, next[0], step / span) : radius;
      for (let side = 0; side < 28; side++) {
        const phi = side * Math.PI * 2 / 28;
        const x = Math.sin(phi);
        const z = -Math.cos(phi);
        const localRadius = r + spoutExtension(y, -z);
        points.push([x * localRadius, y, z * localRadius, 0.00105]);
      }
    }
  }
  points.push([0, 0, 0, 0.00105]);
  for (const point of JUG_HANDLE_POINTS) points.push([point.x, point.y, point.z, JUG_HANDLE_RADIUS]);
  return points.map(([x, y, z, radius]) => ({
    point: new THREE.Vector3(x, y, z).add(JUG_BODY_ORIGIN), radius,
  }));
}

export function pitcherEnvelopeDistance(point) {
  const y = point.y - JUG_BODY_ORIGIN.y;
  const x = point.x - JUG_BODY_ORIGIN.x;
  const z = point.z - JUG_BODY_ORIGIN.z;
  const radius = Math.hypot(x, z);
  let outsideRadius = PITCHER_OUTSIDE[0][0];
  for (let i = 1; i < PITCHER_OUTSIDE.length; i++) {
    const [endR, endY] = PITCHER_OUTSIDE[i];
    const [startR, startY] = PITCHER_OUTSIDE[i - 1];
    outsideRadius = THREE.MathUtils.lerp(startR, endR, THREE.MathUtils.clamp((y - startY) / (endY - startY), 0, 1));
    if (y <= endY) break;
  }
  const extension = radius > 0.001 ? spoutExtension(y, -z / radius) : 0;
  return Math.max(-y, y - SPOUT.y, radius - outsideRadius - extension);
}

function bevelBox(width, height, depth, round) {
  const geometry = new THREE.BoxGeometry(width, height, depth, 10, 6, 10);
  const pos = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const bevelPoint = new THREE.Vector3();
  const normal = new THREE.Vector3();
  // The box is sampled more densely near edges than over its broad faces.
  function redistribute(value, half, segments) {
    if (Math.abs(value) > half - 1e-6) return value;
    const t = Math.abs(value) / half;
    const interior = 1 - 4 / segments;
    const lip = 1 - 2 / segments;
    const coordinate = t <= interior
      ? THREE.MathUtils.lerp(0, half - 2 * round, t / interior)
      : THREE.MathUtils.lerp(half - 2 * round, half - 0.24 * round, (t - interior) / (lip - interior));
    return Math.sign(value) * coordinate;
  }
  for (let i = 0; i < pos.count; i++) {
    const x = redistribute(pos.getX(i), width / 2, 10);
    const y = redistribute(pos.getY(i), height / 2, 6);
    const z = redistribute(pos.getZ(i), depth / 2, 10);
    bevelPoint.set(
      THREE.MathUtils.clamp(x, round - width / 2, width / 2 - round),
      THREE.MathUtils.clamp(y, round - height / 2, height / 2 - round),
      THREE.MathUtils.clamp(z, round - depth / 2, depth / 2 - round),
    );
    normal.set(x, y, z).sub(bevelPoint).normalize();
    bevelPoint.addScaledVector(normal, round);
    pos.setXYZ(i, bevelPoint.x, bevelPoint.y, bevelPoint.z);
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
  return geometry;
}

function makeWood() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext('2d', { alpha: false });
  const pixels = context.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const wave = y * 0.26 + Math.sin(x * 0.026 + y * 0.017) * 2.0 + Math.sin(x * 0.051) * 0.36;
      const grain = Math.sin(wave) * 6 + Math.cos(wave * 4.9) * 2 + Math.sin(y * 0.033 + x * 0.006) * 7;
      const i = 4 * (y * 256 + x);
      pixels.data[i] = 103 + grain;
      pixels.data[i + 1] = 79 + grain * 0.73;
      pixels.data[i + 2] = 56 + grain * 0.59;
      pixels.data[i + 3] = 255;
    }
  }
  context.putImageData(pixels, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map, roughness: 0.69, color: '#d8c7aa' });
}

export function makeTable() {
  const group = new THREE.Group();
  const wood = makeWood();
  const top = new THREE.Mesh(bevelBox(TABLE.width, TABLE.thickness, TABLE.depth, TABLE.bevel), wood);
  top.position.set(0, TABLE.height - TABLE.thickness / 2, TABLE.z);
  group.add(top);
  const legHeight = TABLE.height - TABLE.thickness;
  const legs = bevelBox(LEG_WIDTH, legHeight, LEG_WIDTH, 0.002);
  const frame = new THREE.MeshStandardMaterial({ color: '#514334', roughness: 0.68 });
  for (const [x, z] of LEG_POSITIONS) {
    const leg = new THREE.Mesh(legs, frame);
    leg.position.set(x, legHeight / 2, z);
    group.add(leg);
  }
  return group;
}
