import * as THREE from './vendor/three.module.js';
import {
  TABLE, LEG_WIDTH, LEG_POSITIONS, CUP_PROFILE, CUP_RIM, CUP_HANDLE_POINTS, CUP_HANDLE_RADIUS,
  makePitcherProbes, pitcherEnvelopeDistance,
} from './workbench.js?v=0.5';

const LEG_HEIGHT = TABLE.height - TABLE.thickness;
const SKIN = 0.00045;
const PITCHER_REACH = 0.116;
const SWEEP_STEP = 0.0019;
const MAX_SWEEP_STEPS = 34;
const GRAVITY = 9.81;
const approach = THREE.MathUtils.clamp;

function roundedBoxSdf(x, y, z, hx, hy, hz, bevel) {
  const qx = Math.abs(x) - hx + bevel;
  const qy = Math.abs(y) - hy + bevel;
  const qz = Math.abs(z) - hz + bevel;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0))
    + Math.min(Math.max(qx, qy, qz), 0) - bevel;
}

const profileEdges = CUP_PROFILE.slice(1).map(([r, y], i) => {
  const [ar, ay] = CUP_PROFILE[i];
  const dr = r - ar;
  const dy = y - ay;
  return { ar, ay, r, y, dr, dy, inverseLength: 1 / (dr * dr + dy * dy) };
});
// The axis is only a boundary of the 2D slice, not of the 3D ceramic.
function cupBodyDistance(radius, y) {
  let inside = false;
  let nearest = Infinity;
  for (const edge of profileEdges) {
    const { ar, ay, r, y: ey, dr, dy, inverseLength } = edge;
    const t = approach(((radius - ar) * dr + (y - ay) * dy) * inverseLength, 0, 1);
    const xDiff = radius - ar - t * dr;
    const yDiff = y - ay - t * dy;
    nearest = Math.min(nearest, xDiff * xDiff + yDiff * yDiff);
    if ((ay > y) !== (ey > y) && radius < ar + dr * (y - ay) / dy) inside = !inside;
  }
  return Math.sqrt(nearest) * (inside ? -1 : 1);
}

const handleSegments = CUP_HANDLE_POINTS.slice(1).map((end, i) => {
  const start = CUP_HANDLE_POINTS[i];
  const delta = end.clone().sub(start);
  return { start, delta, scale: 1 / delta.lengthSq() };
});

function cupHandleDistance(x, y, z) {
  let nearest = Infinity;
  for (const { start, delta, scale } of handleSegments) {
    const rx = x - start.x;
    const ry = y - start.y;
    const rz = z - start.z;
    const t = approach((rx * delta.x + ry * delta.y + rz * delta.z) * scale, 0, 1);
    nearest = Math.min(nearest, (rx - delta.x * t) ** 2 + (ry - delta.y * t) ** 2 + (rz - delta.z * t) ** 2);
  }
  return Math.sqrt(nearest) - CUP_HANDLE_RADIUS;
}

export function solidDistance(x, y, z, includeCup = true) {
  let distance = Math.min(y, roundedBoxSdf(x, y - TABLE.height + TABLE.thickness / 2, z - TABLE.z,
    TABLE.width / 2, TABLE.thickness / 2, TABLE.depth / 2, TABLE.bevel));
  // Bounds skip the detailed lathe and capsule calculations outside the cup.
  const cupY = y - TABLE.height;
  if (includeCup) {
    const lowerBound = Math.hypot(Math.max(-0.045 - x, x - 0.073, 0),
      Math.max(-cupY, cupY - CUP_RIM, 0), Math.max(Math.abs(z) - 0.045, 0));
    if (lowerBound > 0.012) {
      distance = Math.min(distance, lowerBound);
    } else {
      const radius = Math.hypot(x, z);
      distance = Math.min(distance, cupBodyDistance(radius, cupY));
      if (x > 0.021 && Math.abs(z) < 0.022) distance = Math.min(distance, cupHandleDistance(x, cupY, z));
    }
  }
  if (y < TABLE.height && y > -0.025) {
    for (const [lx, lz] of LEG_POSITIONS) {
      if (Math.abs(x - lx) > 0.065 || Math.abs(z - lz) > 0.065) continue;
      distance = Math.min(distance, roundedBoxSdf(x - lx, y - LEG_HEIGHT / 2, z - lz,
        LEG_WIDTH / 2, LEG_HEIGHT / 2, LEG_WIDTH / 2, 0.002));
    }
  }
  return distance;
}

const cupRimSamples = CUP_PROFILE.filter(([radius, y]) => radius > 0.035 && y >= 0.047)
  .flatMap(([radius, y]) => Array.from({ length: 36 }, (_, index) => {
    const angle = index * Math.PI / 18;
    return new THREE.Vector3(radius * Math.cos(angle), TABLE.height + y, radius * Math.sin(angle));
  }));

function surfaceNormal(point, out) {
  const { x, y, z } = point;
  const epsilon = 0.00055;
  out.set(
    solidDistance(x + epsilon, y, z) - solidDistance(x - epsilon, y, z),
    solidDistance(x, y + epsilon, z) - solidDistance(x, y - epsilon, z),
    solidDistance(x, y, z + epsilon) - solidDistance(x, y, z - epsilon),
  ).normalize();
}

export class PitcherCollision {
  constructor() {
    this.probes = makePitcherProbes();
    this.position = new THREE.Vector3();
    this.rotation = new THREE.Quaternion();
    this.initialized = false;
    this.point = new THREE.Vector3();
    this.contactNormal = new THREE.Vector3();
    this.inverse = new THREE.Quaternion();
    this.from = new THREE.Vector3();
    this.fromRotation = new THREE.Quaternion();
    this.trial = new THREE.Vector3();
    this.trialRotation = new THREE.Quaternion();
    this.slide = new THREE.Vector3();
    this.straightTarget = new THREE.Vector3();
    this.slideRotation = new THREE.Quaternion();
    this.blocked = false;
  }

  reset() {
    this.initialized = false;
    this.blocked = false;
  }

  intersects(position, rotation, reportNormal = false) {
    const nearCup = Math.abs(position.x) < PITCHER_REACH + 0.075
      && Math.abs(position.z) < PITCHER_REACH + 0.046
      && position.y >= TABLE.height - PITCHER_REACH
      && position.y < TABLE.height + CUP_RIM + PITCHER_REACH;
    if (!nearCup && position.y > TABLE.height + PITCHER_REACH) return false;
    for (const { point, radius } of this.probes) {
      this.point.copy(point).applyQuaternion(rotation).add(position);
      const { x, y, z } = this.point;
      if (solidDistance(x, y, z, nearCup) >= radius + SKIN) continue;
      if (reportNormal) surfaceNormal(this.point, this.contactNormal);
      return true;
    }
    // Check the thin ceramic rim in the other direction as well, so a rim
    // wedge cannot slip between two moving pitcher surface samples.
    if (nearCup) {
      this.inverse.copy(rotation).invert();
      for (const point of cupRimSamples) {
        this.point.copy(point).sub(position).applyQuaternion(this.inverse);
        if (pitcherEnvelopeDistance(this.point) >= -0.0006) continue;
        if (reportNormal) surfaceNormal(point, this.contactNormal);
        return true;
      }
    }
    return false;
  }

  sweep(target, targetRotation) {
    this.from.copy(this.position);
    this.fromRotation.copy(this.rotation);
    const length = this.position.distanceTo(target) + PITCHER_REACH * this.rotation.angleTo(targetRotation);
    const total = Math.max(1, Math.ceil(length / SWEEP_STEP));
    const count = Math.min(total, MAX_SWEEP_STEPS);
    for (let i = 1; i <= count; i++) {
      const fraction = i / total;
      this.trial.copy(this.from).lerp(target, fraction);
      this.trialRotation.copy(this.fromRotation).slerp(targetRotation, fraction);
      if (this.intersects(this.trial, this.trialRotation, true)) {
        // Refine the first contact, then keep the last non-penetrating pose.
        let low = (i - 1) / total;
        let high = fraction;
        for (let k = 0; k < 4; k++) {
          const middle = (low + high) / 2;
          this.trial.copy(this.from).lerp(target, middle);
          this.trialRotation.copy(this.fromRotation).slerp(targetRotation, middle);
          if (this.intersects(this.trial, this.trialRotation)) high = middle;
          else low = middle;
        }
        this.position.copy(this.from).lerp(target, low);
        this.rotation.copy(this.fromRotation).slerp(targetRotation, low);
        return true;
      }
      this.position.copy(this.trial);
      this.rotation.copy(this.trialRotation);
    }
    return false;
  }

  solve(target, rotation, safePosition, safeRotation) {
    this.blocked = false;
    if (!this.initialized) {
      this.initialized = true;
      this.position.copy(safePosition);
      this.rotation.copy(safeRotation);
    }
    if (!this.sweep(target, rotation)) return;

    this.blocked = true;
    // Keep the tangential component, with a small separation from the
    // contact so a second nearby surface can constrain the slide.
    for (let contact = 0; contact < 2; contact++) {
      this.slide.copy(target).sub(this.position);
      const push = Math.min(0, this.slide.dot(this.contactNormal));
      this.slide.addScaledVector(this.contactNormal, -push);
      if (this.slide.lengthSq() < 0.0000005) break;
      this.straightTarget.copy(this.position).add(this.slide).addScaledVector(this.contactNormal, 0.0014);
      this.slideRotation.copy(this.rotation);
      if (!this.sweep(this.straightTarget, this.slideRotation)) break;
    }
  }
}

export function firstSolidAlongJet(origin, velocity, stopTime, radius = 0.0007) {
  let t = 0;
  let previous = 0;
  for (let n = 0; n < 160; n++) {
    const y = origin.y + velocity.y * t - 0.5 * GRAVITY * t * t;
    const x = origin.x + velocity.x * t;
    const z = origin.z + velocity.z * t;
    const clear = solidDistance(x, y, z) - radius;
    if (clear <= 0) {
      let low = previous;
      let high = t;
      for (let k = 0; k < 5; k++) {
        const time = (low + high) / 2;
        const height = origin.y + velocity.y * time - 0.5 * GRAVITY * time * time;
        if (solidDistance(origin.x + velocity.x * time, height, origin.z + velocity.z * time) > radius) low = time;
        else high = time;
      }
      return high;
    }
    if (t >= stopTime) return null;
    const speed = Math.hypot(velocity.x, velocity.y - GRAVITY * t, velocity.z);
    previous = t;
    t = Math.min(stopTime, t + approach(0.72 * clear / (speed + 0.20), 0.00025, 0.022));
  }
  return t;
}
