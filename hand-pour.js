import * as THREE from './vendor/three.module.js';

const WRIST = 'wrist';
const THUMB = 'thumb-tip';
const INDEX = 'index-finger-tip';
const INDEX_BASE = 'index-finger-phalanx-proximal';
const MIDDLE_BASE = 'middle-finger-phalanx-proximal';
const PINKY_BASE = 'pinky-finger-phalanx-proximal';
const CHAINS = [
  [WRIST, 'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', THUMB],
  ...['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'].map(finger => [
    WRIST, `${finger}-metacarpal`, `${finger}-phalanx-proximal`,
    `${finger}-phalanx-intermediate`, `${finger}-phalanx-distal`, `${finger}-tip`,
  ]),
];
const JOINTS = [...new Set(CHAINS.flat())];
const BONES = CHAINS.flatMap(chain => chain.slice(1).map((end, i) => [chain[i], end]));
const UP = new THREE.Vector3(0, 1, 0);

function readTransform(frame, space, sourceSpace, allowEmulated = false) {
  if (!space || !sourceSpace) return null;
  const pose = frame.getPose(sourceSpace, space);
  return pose && (allowEmulated || !pose.emulatedPosition) ? pose.transform : null;
}

class HandView {
  constructor(scene) {
    this.joints = new Map(JOINTS.map(key => [key, { position: new THREE.Vector3(), radius: 0, valid: false }]));
    const paint = new THREE.MeshStandardMaterial({ color: '#d2b89a', roughness: 0.73 });
    this.dots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), paint, JOINTS.length);
    this.bones = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 7), paint, BONES.length);
    this.dots.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bones.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (const mesh of [this.dots, this.bones]) {
      mesh.frustumCulled = false;
      mesh.visible = false;
      scene.add(mesh);
    }
    this.temp = new THREE.Object3D();
    this.axis = new THREE.Vector3();
    this.source = null;
  }

  hide() {
    this.source = null;
    this.dots.visible = this.bones.visible = false;
  }

  update(frame, space, source) {
    if (!source || typeof frame.getJointPose !== 'function') {
      this.hide();
      return;
    }
    this.source = source;
    const temp = this.temp;
    let dotCount = 0;
    for (const [name, joint] of this.joints) {
      const jointSpace = source.hand.get(name);
      const pose = jointSpace ? frame.getJointPose(jointSpace, space) : null;
      joint.valid = Boolean(pose && !pose.emulatedPosition);
      if (!joint.valid) continue;
      const p = pose.transform.position;
      joint.position.set(p.x, p.y, p.z);
      joint.radius = THREE.MathUtils.clamp(pose.radius || 0.005, 0.0027, 0.014);
      temp.position.copy(joint.position);
      temp.quaternion.identity();
      temp.scale.setScalar(joint.radius);
      temp.updateMatrix();
      this.dots.setMatrixAt(dotCount++, temp.matrix);
    }
    let boneCount = 0;
    for (const [startKey, endKey] of BONES) {
      const a = this.joints.get(startKey);
      const b = this.joints.get(endKey);
      if (!a.valid || !b.valid) continue;
      const length = this.axis.copy(b.position).sub(a.position).length();
      if (length < 0.0002) continue;
      temp.position.copy(a.position).lerp(b.position, 0.5);
      temp.quaternion.setFromUnitVectors(UP, this.axis.multiplyScalar(1 / length));
      const width = Math.min(a.radius, b.radius);
      temp.scale.set(width, length, width);
      temp.updateMatrix();
      this.bones.setMatrixAt(boneCount++, temp.matrix);
    }
    this.dots.count = dotCount;
    this.bones.count = boneCount;
    this.dots.instanceMatrix.needsUpdate = this.bones.instanceMatrix.needsUpdate = true;
    this.dots.visible = dotCount > 0;
    this.bones.visible = boneCount > 0;
  }

  joint(name) {
    const info = this.joints.get(name);
    return info.valid ? info.position : null;
  }
}

export function isController(source) {
  return Boolean(source.gripSpace && !source.hand && source.targetRayMode === 'tracked-pointer');
}

export class HandPour {
  constructor(scene) {
    this.views = [new HandView(scene), new HandView(scene)];
    this.position = new THREE.Vector3();
    this.rotation = new THREE.Quaternion();
    this.positionOffset = new THREE.Vector3();
    this.rotationOffset = new THREE.Quaternion();
    this.pinchPosition = new THREE.Vector3();
    this.rayRotation = new THREE.Quaternion();
    this.ray = new THREE.Ray();
    this.bounds = new THREE.Sphere(new THREE.Vector3(), 0.061);
    this.across = new THREE.Vector3();
    this.along = new THREE.Vector3();
    this.normal = new THREE.Vector3();
    this.matrix = new THREE.Matrix4();
    this.reset();
  }

  reset() {
    this.release();
    this.hideHands();
  }

  hideHands() {
    for (const view of this.views) view.hide();
  }

  release(source = this.source) {
    if (source !== this.source) return;
    this.source = null;
    this.handSource = null;
    this.method = null;
    this.calibrated = false;
  }

  setRay(transform) {
    const { position: p, orientation: q } = transform;
    this.rayRotation.set(q.x, q.y, q.z, q.w);
    this.ray.origin.set(p.x, p.y, p.z);
    this.ray.direction.set(0, 0, -1).applyQuaternion(this.rayRotation);
  }

  grab(event, space, pitcher) {
    const { inputSource: source, frame } = event;
    if (this.source || (!source.hand && source.targetRayMode !== 'transient-pointer')) return false;

    const grip = readTransform(frame, space, source.gripSpace);
    const target = readTransform(frame, space, source.targetRaySpace, true);
    this.bounds.center.copy(pitcher.position).add(
      this.across.set(0, 0, -0.038).applyQuaternion(pitcher.quaternion),
    );
    let selected = false;
    if (target) {
      this.setRay(target);
      selected = this.ray.intersectsSphere(this.bounds);
    }
    if (!selected && grip) {
      const { x, y, z } = grip.position;
      selected = this.pinchPosition.set(x, y, z).distanceToSquared(pitcher.position) < 0.0081;
    }
    if (!selected) return false;

    this.source = source;
    this.handSource = source.hand ? source : null;
    this.rayDistance = target ? THREE.MathUtils.clamp(this.ray.origin.distanceTo(pitcher.position), 0.22, 1.4) : 0.6;
    return true;
  }

  trackedHandPose(view) {
    const thumb = view.joint(THUMB);
    const index = view.joint(INDEX);
    const indexBase = view.joint(INDEX_BASE);
    const middleBase = view.joint(MIDDLE_BASE);
    const pinkyBase = view.joint(PINKY_BASE);
    const wrist = view.joint(WRIST);
    if (!thumb || !index || !indexBase || !middleBase || !pinkyBase || !wrist) return false;

    this.position.copy(thumb).lerp(index, 0.5);
    this.across.copy(indexBase).sub(pinkyBase);
    this.along.copy(middleBase).sub(wrist);
    this.normal.crossVectors(this.along, this.across);
    if (this.normal.lengthSq() < 1e-8) return false;
    this.across.normalize();
    this.normal.normalize();
    this.along.crossVectors(this.across, this.normal).normalize();
    this.matrix.makeBasis(this.across, this.normal, this.along);
    this.rotation.setFromRotationMatrix(this.matrix);
    return true;
  }

  nearestHand(grip) {
    let nearest = null;
    let best = 0.13 ** 2;
    if (grip) {
      const { x, y, z } = grip.position;
      this.pinchPosition.set(x, y, z);
    }
    for (const view of this.views) {
      const thumb = view.joint(THUMB);
      const index = view.joint(INDEX);
      if (!view.source || !thumb || !index || thumb.distanceToSquared(index) > 0.045 ** 2) continue;
      if (this.source.handedness !== 'none' && this.source.handedness !== view.source.handedness) continue;
      const distance = grip ? this.across.copy(thumb).lerp(index, 0.5).distanceToSquared(this.pinchPosition) : 0;
      if (distance >= best) continue;
      best = distance;
      nearest = view;
    }
    return nearest;
  }

  updateHands(frame, space, sources) {
    let index = 0;
    for (const source of sources) {
      if (!source.hand || index >= this.views.length) continue;
      this.views[index++].update(frame, space, source);
    }
    while (index < this.views.length) this.views[index++].hide();
  }

  updateGrab(frame, space, pitcher, outPosition, outRotation) {
    const source = this.source;
    if (!source) return false;
    const grip = readTransform(frame, space, source.gripSpace);
    const view = this.handSource ? this.views.find(hand => hand.source === this.handSource)
      : !this.calibrated ? this.nearestHand(grip) : null;

    if ((!this.calibrated || this.method === 'joints') && view && this.trackedHandPose(view)) {
      this.method = 'joints';
      this.handSource = view.source;
    } else if (this.method === 'joints') {
      // Do not change coordinate frames or pour when a tracked hand is occluded.
      return false;
    } else if (grip && (!this.calibrated || this.method === 'grip')) {
      const { position: p, orientation: q } = grip;
      this.position.set(p.x, p.y, p.z);
      this.rotation.set(q.x, q.y, q.z, q.w);
      this.method = 'grip';
    } else if (!this.calibrated || this.method === 'ray') {
      const target = readTransform(frame, space, source.targetRaySpace, true);
      if (!target) return false;
      this.setRay(target);
      this.ray.at(this.rayDistance, this.position);
      this.rotation.copy(this.rayRotation);
      this.method = 'ray';
    } else {
      return false;
    }

    if (!this.calibrated) {
      this.calibrated = true;
      this.positionOffset.copy(pitcher.position).sub(this.position);
      this.rotationOffset.copy(this.rotation).invert().multiply(pitcher.quaternion);
    }
    outPosition.copy(this.position).add(this.positionOffset);
    outRotation.copy(this.rotation).multiply(this.rotationOffset);
    return true;
  }
}
