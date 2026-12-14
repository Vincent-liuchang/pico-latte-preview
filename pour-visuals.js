import * as THREE from './vendor/three.module.js';

const UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const TWO_PI = 2 * Math.PI;

const profile = [
  { y: 0.0035, radius: 0.024 },
  { y: 0.022, radius: 0.0265 },
  { y: 0.0625, radius: 0.027 },
];

export class PitcherSurface {
  constructor(group) {
    this.up = new THREE.Vector3(0, 1, 0);
    this.targetUp = new THREE.Vector3();
    this.inverse = new THREE.Quaternion();
    this.aAxis = new THREE.Vector3();
    this.bAxis = new THREE.Vector3();
    this.center = new THREE.Vector3();
    this.rings = [];
    const sides = 40;
    for (const { y, radius } of profile) {
      this.rings.push(Array.from({ length: sides }, (_, i) => {
        const angle = i * TWO_PI / sides;
        return new THREE.Vector3(radius * Math.cos(angle), y, radius * Math.sin(angle));
      }));
    }
    this.samples = [];
    for (let level = 0; level < 14; level++) {
      const y = THREE.MathUtils.lerp(profile[0].y, profile[2].y, (level + 0.5) / 14);
      const section = y < profile[1].y ? 0 : 1;
      const start = profile[section];
      const end = profile[section + 1];
      const radius = THREE.MathUtils.lerp(start.radius, end.radius, (y - start.y) / (end.y - start.y));
      for (let ring = 0; ring < 4; ring++) {
        const r = radius * Math.sqrt((ring + 0.5) / 4);
        for (let i = 0; i < 12; i++) {
          const angle = (i + 0.5 * (level % 2)) * TWO_PI / 12;
          this.samples.push({ x: r * Math.cos(angle), y, z: r * Math.sin(angle), weight: radius ** 2 });
        }
      }
    }
    this.sampleColumn = new Float32Array(this.samples.length);
    this.sampleTotal = this.samples.reduce((sum, point) => sum + point.weight, 0);
    const geometry = new THREE.BufferGeometry();
    // At most two crossings per side panel, plus the horizontal rim and floor crossings.
    this.positions = new THREE.BufferAttribute(new Float32Array(3 * (sides * 6 + 2)), 3);
    this.positions.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.positions);
    geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(sides * 18), 1));
    this.surface = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({
      color: '#f4e6cc', roughness: 0.30, clearcoat: 0.46, side: THREE.DoubleSide,
    }));
    this.surface.frustumCulled = false;
    group.add(this.surface);
    this.volume = -1;
    this.surfacePlane = 0;
    this.drawClock = 0;
  }

  update(dt, orientation, milkMl) {
    this.drawClock += dt;
    this.inverse.copy(orientation).invert();
    this.targetUp.copy(UP).applyQuaternion(this.inverse);
    this.up.lerp(this.targetUp, 1 - Math.exp(-21 * dt)).normalize();
    this.surface.visible = milkMl > 0.2;
    if (!this.surface.visible) return;
    if (this.drawClock < 1 / 34 && this.volume >= 0) return;
    this.drawClock = 0;
    this.volume = milkMl;

    let low = Infinity;
    let high = -Infinity;
    const n = this.up;
    for (let i = 0; i < this.samples.length; i++) {
      const point = this.samples[i];
      const projection = n.x * point.x + n.y * point.y + n.z * point.z;
      this.sampleColumn[i] = projection;
      low = Math.min(low, projection - 0.004);
      high = Math.max(high, projection + 0.004);
    }
    const target = THREE.MathUtils.clamp(milkMl / 150, 0, 1) * this.sampleTotal;
    for (let step = 0; step < 12; step++) {
      const level = (low + high) / 2;
      let volume = 0;
      for (let i = 0; i < this.samples.length; i++) {
        const fraction = THREE.MathUtils.clamp(0.5 + (level - this.sampleColumn[i]) / 0.008, 0, 1);
        volume += this.samples[i].weight * fraction;
      }
      if (volume > target) high = level;
      else low = level;
    }
    this.surfacePlane = (low + high) / 2;
    this.draw();
  }

  headAt(spout) {
    return this.surfacePlane - this.up.dot(spout);
  }

  draw() {
    const points = [];
    const level = this.surfacePlane;
    const n = this.up;
    const sides = this.rings[0].length;
    const intersect = (a, b) => {
      const da = n.dot(a) - level;
      const db = n.dot(b) - level;
      if ((da < 0) === (db < 0)) return;
      points.push(a.clone().lerp(b, da / (da - db)));
    };
    for (let side = 0; side < sides; side++) {
      for (let rung = 0; rung < this.rings.length; rung++) {
        const ring = this.rings[rung];
        intersect(ring[side], ring[(side + 1) % sides]);
        if (rung > 0) intersect(this.rings[rung - 1][side], ring[side]);
      }
    }
    const geometry = this.surface.geometry;
    if (points.length < 3) {
      geometry.setDrawRange(0, 0);
      return;
    }
    this.aAxis.crossVectors(n, Math.abs(n.x) < 0.85 ? X_AXIS : Z_AXIS).normalize();
    this.bAxis.crossVectors(n, this.aAxis);
    this.center.set(0, 0, 0);
    for (const point of points) this.center.add(point);
    this.center.divideScalar(points.length);
    const ax = this.center.dot(this.aAxis);
    const bz = this.center.dot(this.bAxis);
    for (const point of points) {
      point.angle = Math.atan2(point.dot(this.bAxis) - bz, point.dot(this.aAxis) - ax);
    }
    points.sort((a, b) => a.angle - b.angle);
    this.positions.setXYZ(0, this.center.x, this.center.y, this.center.z);
    const triangles = geometry.index.array;
    for (let i = 0; i < points.length; i++) {
      const point = points[i];
      this.positions.setXYZ(i + 1, point.x, point.y, point.z);
      triangles[3 * i] = 0;
      triangles[3 * i + 1] = i + 1;
      triangles[3 * i + 2] = (i + 1) % points.length + 1;
    }
    geometry.setDrawRange(0, points.length * 3);
    this.positions.needsUpdate = true;
    geometry.index.needsUpdate = true;
    const normals = geometry.getAttribute('normal') || new THREE.BufferAttribute(new Float32Array(this.positions.array.length), 3);
    for (let i = 0; i <= points.length; i++) normals.setXYZ(i, n.x, n.y, n.z);
    normals.needsUpdate = true;
    if (!geometry.hasAttribute('normal')) geometry.setAttribute('normal', normals);
  }
}

const SIDES = 7;
const MAX_RINGS = 56;
const GRAVITY = 9.81;
export class MilkJet {
  constructor(scene) {
    this.packets = [];
    this.tangent = new THREE.Vector3();
    this.side = new THREE.Vector3();
    this.radial = new THREE.Vector3();
    this.tail = new THREE.Vector3();
    this.geometry = new THREE.BufferGeometry();
    this.positions = new THREE.BufferAttribute(new Float32Array(SIDES * MAX_RINGS * 3), 3);
    this.normals = new THREE.BufferAttribute(new Float32Array(SIDES * MAX_RINGS * 3), 3);
    this.positions.setUsage(THREE.DynamicDrawUsage);
    this.normals.setUsage(THREE.DynamicDrawUsage);
    this.indices = new THREE.BufferAttribute(new Uint16Array((MAX_RINGS - 1) * SIDES * 6), 1);
    this.indices.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.positions);
    this.geometry.setAttribute('normal', this.normals);
    this.geometry.setIndex(this.indices);
    this.mesh = new THREE.Mesh(this.geometry, new THREE.MeshStandardMaterial({
      color: '#f8e8cd', roughness: 0.30, side: THREE.DoubleSide,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  reset() {
    this.packets.length = 0;
    this.mesh.visible = false;
  }

  emit({ position, velocity, impact, volume, rate, duration }) {
    this.packets.push({ position: position.clone(), velocity: velocity.clone(),
      point: position.clone(), impact, volume, rate, duration, age: 0 });
    if (this.packets.length > MAX_RINGS - 2) this.packets.shift();
  }

  advance(dt, onImpact) {
    let survivors = 0;
    for (const packet of this.packets) {
      packet.age += dt;
      if (packet.age >= packet.duration) {
        if (packet.impact) onImpact(packet);
      } else {
        packet.point.copy(packet.position).addScaledVector(packet.velocity, packet.age);
        packet.point.y -= 0.5 * GRAVITY * packet.age ** 2;
        this.packets[survivors++] = packet;
      }
    }
    this.packets.length = survivors;
  }

  draw(nozzle, velocity, sourceRate) {
    const points = this.packets;
    const isFlowing = sourceRate > 0.03;
    const oldest = points[0];
    const tailTime = oldest ? Math.min(oldest.duration, oldest.age + 0.020) : 0;
    const hasTail = Boolean(oldest && tailTime > oldest.age);
    if (hasTail) {
      this.tail.copy(oldest.position).addScaledVector(oldest.velocity, tailTime);
      this.tail.y -= 0.5 * GRAVITY * tailTime ** 2;
    }
    const count = points.length + Number(isFlowing) + Number(hasTail);
    if (count < 2) {
      this.mesh.visible = false;
      return;
    }

    let emittedIndices = 0;
    let previous = null;
    let previousAge = 0;
    for (let row = 0; row < count; row++) {
      const isTail = row === 0 && hasTail;
      const packet = isTail ? oldest : points[row - Number(hasTail)];
      const point = isTail ? this.tail : packet?.point || nozzle;
      const speed = this.tangent.copy(packet ? packet.velocity : velocity);
      if (packet) speed.y -= GRAVITY * (isTail ? tailTime : packet.age);
      const speedAtRing = Math.max(0.20, speed.length());
      this.tangent.normalize();
      if (this.tangent.lengthSq() === 0) this.tangent.set(0, -1, 0);
      this.side.crossVectors(this.tangent, Math.abs(this.tangent.x) < 0.8 ? X_AXIS : Z_AXIS).normalize();
      this.radial.crossVectors(this.tangent, this.side);
      const width = Math.sqrt((packet ? packet.rate : sourceRate) * 1e-6 / (Math.PI * speedAtRing));
      const radius = THREE.MathUtils.clamp(width, 0.00055, 0.0035);
      for (let i = 0; i < SIDES; i++) {
        const angle = i * TWO_PI / SIDES;
        const a = this.side;
        const b = this.radial;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const index = row * SIDES + i;
        const nx = a.x * cos + b.x * sin;
        const ny = a.y * cos + b.y * sin;
        const nz = a.z * cos + b.z * sin;
        this.positions.setXYZ(index, point.x + radius * nx, point.y + radius * ny, point.z + radius * nz);
        this.normals.setXYZ(index, nx, ny, nz);
      }
      const age = isTail ? tailTime : packet?.age || 0;
      const separation = previous ? point.distanceToSquared(previous) : 0;
      if (separation > 1e-10 && separation < 0.005 && Math.abs(age - previousAge) < 0.067) {
        const first = (row - 1) * SIDES;
        for (let i = 0; i < SIDES; i++) {
          const a = first + i;
          const b = first + (i + 1) % SIDES;
          this.indices.array.set([a, b, a + SIDES, b, b + SIDES, a + SIDES], emittedIndices);
          emittedIndices += 6;
        }
      }
      previous = point;
      previousAge = age;
    }
    this.geometry.setDrawRange(0, emittedIndices);
    this.positions.needsUpdate = this.normals.needsUpdate = this.indices.needsUpdate = true;
    this.mesh.visible = emittedIndices > 0;
  }
}
