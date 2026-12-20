import { inside, confine } from './boundary.js';
// Metres, Three.js axes (east, height, south). Bearing 0 looks north.
export const clamp = (a, l, h) => Math.min(h, Math.max(l, a));
const wrap = (a) => (((a % 360) + 540) % 360) - 180;

const rad = Math.PI / 180;
export const START_POSE = [-239.279, 294.647, 874.31, -1.4, -33.645];
export const MAX_ALTITUDE = 1200;
export const SPEEDS = [4, 12, 32];

// Blender's Z-up positions map to [east, altitude, south].
export function poseOf({ position: [x, north, altitude], yaw, pitch }) {
  return [x, altitude, -north, yaw, pitch];
}

// Named recommendations have independently composed wide and tall views.
// FOV is vertical. Scale the tangent of the half-angle (the image plane)
// so that tablets and ultrawide displays do not crop the top of the subject.
export function viewPose(item, width, height) {
  return poseOf(width < height && item.portrait?.position ? item.portrait : item);
}
export function viewFov(item, width, height) {
  const aspect = width / height;
  const portrait = aspect < 1;
  if (item.id === 'sky' || item.id === 'banyan') return item.fov;
  if (!portrait && item.fixedLandscape) return item.fov;
  const lens = portrait ? item.portrait?.fov ?? 82 : item.fov;
  const scale = portrait ? clamp((390 / 844) / aspect, 0.66, 1.12) : clamp(1.60 / aspect, 0.92, 1.42);
  return clamp((2 / rad) * Math.atan(Math.tan((lens * rad) / 2) * scale), 30, 88);
}
export const flightKeys = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'KeyQ',
  'KeyE',
  'KeyR',
  'KeyF',
  'KeyC',
  'Space',
  'ShiftLeft',
  'ShiftRight',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
]);
export class Drone {
  constructor(floor) {
    this.light = 3;
    this.fov = 56;
    this.floor = floor;
    this.gear = 1;
    this.keys = new Set();
    this.reset();
  }
  get speed() {
    return SPEEDS[this.pressed('ShiftLeft', 'ShiftRight') ? 2 : this.gear];
  }
  get pose() {
    return [this.x, this.y, this.z, wrap(this.yaw), this.pitch];
  }
  pressed(...codes) {
    return codes.some((code) => this.keys.has(code)) ? 1 : 0;
  }
  clear() {
    this.keys.clear();
    this.lift = this.turn = this.forward = this.strafe = 0;
    this.vx = this.vz = this.vy = this.rate = 0;

    this.targetPitch = this.pitch;
    this.targetYaw = this.yaw;
    this.last = 0;
  }
  reset(pose = START_POSE) {
    this.clear();

    if (pose.length !== 5 || !pose.every(Number.isFinite)) pose = START_POSE;
    [this.x, this.z] = confine(pose[0], pose[2]);
    this.y = clamp(pose[1], this.floor(this.x, this.z, pose[1]), MAX_ALTITUDE);
    this.yaw = wrap(pose[3]);
    this.pitch = clamp(pose[4], -89, 82);
    this.targetYaw = this.yaw;
    this.targetPitch = this.pitch;
  }
  aim(dx, dy) {
    this.targetYaw += dx;
    this.targetPitch = clamp(this.targetPitch + dy, -89, 82);
  }
  tick(now) {
    // Avoid discontinuities after switching tabs or when shader compilation stalls.
    const dt = this.last ? clamp((now - this.last) / 1000, 0.001, 0.1) : 1 / 60;
    this.last = now;
    const { x, y, z } = this;
    this.atBoundary = false;
    const keyTurn = this.pressed('ArrowRight') - this.pressed('ArrowLeft');
    // Fine control near the stick centre, 15°/s at half travel and 42°/s at full travel.
    const stickYawRate = this.turn * (18 + 24 * Math.abs(this.turn));
    const v = this.pressed('ArrowUp') - this.pressed('ArrowDown');
    this.targetYaw += (keyTurn * 78 + stickYawRate) * dt;
    this.targetPitch = clamp(this.targetPitch + v * dt * 62, -89, 82);
    const aim = 1 - Math.exp(-dt * 20);
    this.yaw += (this.targetYaw - this.yaw) * aim;
    this.pitch += (this.targetPitch - this.pitch) * aim;
    const f = this.forward + this.pressed('KeyW') - this.pressed('KeyS');
    const r = this.strafe + this.pressed('KeyD') - this.pressed('KeyA');
    const u =
      this.lift +
      this.pressed('KeyE', 'Space', 'PageUp', 'KeyR') -
      this.pressed('KeyQ', 'KeyF', 'PageDown', 'KeyC');
    // Limit the combined input, including simultaneous lift on the other stick.
    const lift = clamp(u, -1, 1) * 0.7;
    const k = this.speed / Math.max(1, Math.hypot(f, r, lift));
    const a = Math.sin(this.yaw * rad),
      b = Math.cos(this.yaw * rad);
    const smooth = 1 - Math.exp(-dt * 8);
    this.vx += ((a * f + b * r) * k - this.vx) * smooth;
    this.vz += ((a * r - b * f) * k - this.vz) * smooth;
    this.vy += (lift * k - this.vy) * smooth;
    // Substeps let a fast camera move along a wall rather than crossing it.
    const steps = Math.ceil(Math.max(1, (Math.hypot(this.vx, this.vz) * dt) / 0.7));
    for (let i = 0; i < steps; i++) {
      let nx = this.x + (this.vx * dt) / steps;
      let nz = this.z + (this.vz * dt) / steps;
      if (!inside(nx, nz)) {
        this.atBoundary = true;
        [nx, nz] = confine(nx, nz);
      }
      const ny = clamp(
        this.y + (this.vy * dt) / steps,
        this.floor(this.x, this.z, this.y),
        this.floor.ceiling?.(this.x, this.z, this.y) ?? MAX_ALTITUDE,
      );
      if (this.floor(nx, nz, ny) <= ny + 1.1) {
        this.x = nx;
        this.z = nz;
      } else {
        if (inside(nx, this.z) && this.floor(nx, this.z, ny) <= ny + 1.1) this.x = nx;
        if (inside(this.x, nz) && this.floor(this.x, nz, ny) <= ny + 1.1) this.z = nz;
      }
      this.y = Math.max(ny, this.floor(this.x, this.z, ny));
    }
    this.rate = Math.hypot(x - this.x, y - this.y, z - this.z) / dt;
    const active = !!(
      this.keys.size ||
      this.strafe ||
      this.lift ||
      this.turn ||
      this.forward ||
      Math.abs(this.targetYaw - this.yaw) + Math.abs(this.targetPitch - this.pitch) > 0.01 ||
      Math.hypot(this.vx, this.vy, this.vz) > 0.035
    );
    // A later lighting or UI change must not move a hovering camera.
    if (!active) this.clear();
    return active;
  }
}
