import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { confine, inside } from '../public/js/boundary.js';
import { Drone, MAX_ALTITUDE, SPEEDS, START_POSE, viewFov, viewPose } from '../public/js/drone.js';

const views = JSON.parse(readFileSync(new URL('../public/assets/views.json', import.meta.url)));
const limits = [4, 12, 32];

function move(drone, fps = 60, seconds = 2) {
  for (let frame = 0; frame < seconds * fps; frame++) drone.tick(drone.last + 1000 / fps);
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 0.01, `Expected ${expected}, got ${actual}`);
}

test('launch at the panorama in normal gear', () => {
  const drone = new Drone(() => 0);
  assert.deepEqual(SPEEDS, limits);
  assert.equal(drone.gear, 1);
  assert.equal(drone.speed, 12);
  assert.deepEqual(viewPose(views.find(v => v.id === 'sky'), 1440, 900), START_POSE);
  drone.pose.forEach((value, i) => near(value, START_POSE[i]));
});

for (const fps of [30, 60, 120]) {
  test(`left stick turns gently without slowing keyboard steering or lift at ${fps} fps`, () => {
    for (const direction of [-1, 1]) {
      for (const [turn, rate] of [[0.25, 6], [0.5, 15], [1, 42]]) {
        const d = new Drone(() => 0);
        d.turn = direction * turn;
        move(d, fps, 1);
        const yaw = d.yaw;
        move(d, fps, 1);
        near(d.yaw - yaw, direction * rate);
        near(d.rate, 0);
        d.turn = 0;
        move(d, fps, 1);
        const stopped = d.yaw;
        move(d, fps, 1);
        near(d.yaw, stopped);
      }
      const d = new Drone(() => 0);
      d.keys.add(direction > 0 ? 'ArrowRight' : 'ArrowLeft');
      d.lift = 1;
      move(d, fps, 1);
      const yaw = d.yaw;
      move(d, fps, 1);
      near(d.yaw - yaw, direction * 78);
      near(d.vy, 8.4);
    }
  });

  test(`combined motion and braking at ${fps} fps`, () => {
    for (const [gear, limit] of limits.entries()) {
      for (const input of [['KeyW'], ['KeyW', 'KeyD'], ['KeyW', 'KeyD', 'KeyE'], ['stick']]) {
        const d = new Drone(() => 0);
        d.reset([-200, 250, 300, 0, 0]);
        d.gear = gear;
        if (input[0] === 'stick') d.forward = d.lift = 1;
        else input.forEach(key => d.keys.add(key));
        move(d, fps);
        near(d.rate, limit);
        const [x, y, z] = d.pose;
        move(d, fps, 1);
        near(Math.hypot(d.x - x, d.y - y, d.z - z), limit);
        d.keys.clear();
        d.forward = d.lift = 0;
        move(d, fps);
        near(d.rate, 0);
      }
    }
  });
}

test('partial stick input and boost return to the selected gear', () => {
  const d = new Drone(() => 0);
  d.forward = 0.5;
  move(d);
  near(d.rate, 6);
  d.gear = 0;
  d.forward = 1;
  d.keys.add('ShiftLeft');
  move(d);
  near(d.rate, 32);
  d.keys.delete('ShiftLeft');
  move(d);
  near(d.rate, 4);
});

test('sideways flight keeps the heading and reset drops all residual motion', () => {
  const d = new Drone(() => 0);
  d.reset([0, 90, 0, 0, 0]);
  d.keys.add('KeyD');
  move(d);
  assert.ok(d.x > 0);
  near(d.z, 0);
  near(d.yaw, 0);
  d.turn = d.lift = 1;
  d.aim(40, 25);
  d.reset([NaN, 0, 0, 0, 0]);
  move(d);
  d.pose.forEach((value, i) => near(value, START_POSE[i]));
  assert.equal(d.rate, 0);
});

test('a shared pose and subsequent flight stay inside the flight area', () => {
  const d = new Drone(() => 22);
  assert.equal(inside(0, 1e6), false);
  assert.throws(() => confine(NaN, 0), RangeError);
  d.reset([0, -10, 1e6, 180, -95]);
  assert.ok(inside(d.x, d.z));
  assert.equal(d.y, 22);
  assert.equal(d.pitch, -89);
  d.keys.add('KeyW');
  move(d);
  assert.ok(d.atBoundary && inside(d.x, d.z));
  d.reset([0, MAX_ALTITUDE + 1, 0, 370, 90]);
  assert.deepEqual(d.pose, [0, MAX_ALTITUDE, 0, 10, 82]);
});

test('all desktop and mobile viewpoints are valid before boundary correction', () => {
  assert.equal(views.length, 40);
  for (const view of views) {
    for (const [w, h] of [[1440, 900], [390, 844], [320, 720], [2520, 1080]]) {
      const pose = viewPose(view, w, h);
      const fov = viewFov(view, w, h);
      assert.ok(pose.every(Number.isFinite) && inside(pose[0], pose[2]), view.id);
      assert.ok(pose[1] <= MAX_ALTITUDE && pose[4] >= -89 && pose[4] <= 82, view.id);
      assert.ok(fov >= 30 && fov <= 88, view.id);
    }
  }
});

test('portrait camera uses Blender elevation as Y and north as negative Z', () => {
  const gate = views.find(v => v.id === 'main-gate');
  const { position: [x, north, height], pitch, yaw, fov } = gate.portrait;
  assert.deepEqual(viewPose(gate, 390, 844), [x, height, -north, yaw, pitch]);
  near(viewFov(gate, 390, 844), fov);
  assert.notDeepEqual(viewPose(gate, 1440, 900), viewPose(gate, 390, 844));
});
