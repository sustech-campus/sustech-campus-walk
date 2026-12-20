// Budget by actual framebuffer area. A large tablet and a high-DPR phone
// should not allocate a desktop-sized MSAA buffer just because CSS allows it.
export function qualityProfile(renderer = '') {
  const software = /swiftshader|llvmpipe|software rasterizer/i.test(renderer);
  const constrained =
    software ||
    navigator.connection?.saveData ||
    navigator.deviceMemory <= 3 ||
    navigator.hardwareConcurrency <= 3;
  const compact =
    !!constrained ||
    matchMedia('(pointer:coarse)').matches ||
    (navigator.maxTouchPoints > 0 && Math.min(screen.height, screen.width) <= 900);
  const laptop =
    !compact &&
    (navigator.deviceMemory <= 4 ||
      navigator.hardwareConcurrency <= 4 ||
      /Intel.*(?:UHD|HD Graphics)/i.test(renderer));
  const levels = constrained
    ? [0.36, 0.5, 0.65]
    : compact
      ? [0.41, 0.57, 0.73, 0.88]
      : [0.46, 0.62, 0.8, 1];
  let level = software ? 0 : levels.length - 1,
    still = 0,
    previous = 0,
    sum = 0,
    count = 0,
    lastChange = 0;
  const target = compact ? 1000 / 30 : 1000 / 50;
  const profile = {
    compact,
    laptop,
    software,
    constrained: !!constrained,
    // Inspect a location at full resolution without forgetting the sustained
    // flight speed of this device. Save-data clients keep the lower budget.
    get canRefine() {
      return !constrained && level + still < levels.length - 1;
    },
    refineStill() {
      if (this.canRefine) still++;
    },
    get value() {
      return levels[level + still];
    },
    ratio(w, h) {
      const max = software
        ? 180000
        : constrained
          ? 720000
          : compact
            ? 1500000
            : laptop
              ? 1400000
              : 3750000;
      // Slight supersampling protects thin railings and louvers on 1x desktops.
      const native = devicePixelRatio || 1;
      const preferred = laptop
        ? native
        : compact
          ? Math.min(native, 2)
          : Math.min(1.65, Math.max(1.12, native));
      const initial = Math.min(
        preferred,
        Math.sqrt(max / (w * h)),
        (compact ? 1792 : 2880) / Math.max(w, h),
      );
      return initial * (0.54 + (0.46 * levels[level + still]) / levels[levels.length - 1]);
    },
    // Sample sustained movement, never a pause or a single upload. Require a
    // longer recovery window so crossing a cell boundary cannot cause pumping.
    sample(time, moving) {
      if (moving && still) {
        still = 0;
        previous = time;
        count = sum = 0;
        return true;
      }
      const dt = previous ? time - previous : 0;
      previous = moving ? time : 0;
      if (!moving || dt <= 0 || dt > 1000 || time - lastChange < 1300) {
        count = 0;
        sum = 0;
        return false;
      }
      sum += Math.min(dt, 100);
      ++count;
      const down =
        level > 0 &&
        (count >= 20 || (count >= 6 && sum / count > 90)) &&
        sum / count > target * 1.18;
      const up = level < levels.length - 1 && count >= 85 && sum / count < target * 0.9;
      if (down || up || count >= 90) {
        sum = 0;
        count = 0;
      }
      if (!down && !up) return false;
      level += down ? -1 : 1;
      lastChange = time;
      return true;
    },
  };
  return profile;
}
