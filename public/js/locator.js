import { campusOutline, outline } from './boundary.js';
import { projection } from './grid.js?v=42.1';

// Draw the basemap once. Position and field of view update during flight.
export function locator(button, refresh) {
  const canvas = button.querySelector('canvas');
  const background = document.createElement('canvas');
  const size = (background.width = background.height = canvas.width = canvas.height = 540);
  const ctx = canvas.getContext('2d');
  const map = background.getContext('2d');
  // Crop the taller map to a square. Use identical metres per pixel for
  // the image, boundaries and camera, with no letterboxing or stretching.
  const extent = Math.min(projection.width, projection.height);
  const scale = size / extent;
  const west = projection.west + (projection.width - extent) / 2;
  const north = projection.north + (projection.height - extent) / 2;
  const px = (x) => (x - west) * scale,
    pz = (z) => (z - north) * scale;
  const image = new Image();
  function ring(points) {
    const path = new Path2D();
    points.forEach(([x, z], i) => path[i ? 'lineTo' : 'moveTo'](px(x), pz(z)));
    path.closePath();
    return path;
  }
  const flight = ring(outline);
  const campus = ring(campusOutline);
  function base() {
    map.clearRect(0, 0, size, size);
    if (image.naturalWidth) {
      map.globalAlpha = 0.83;
      map.drawImage(
        image,
        px(projection.west),
        pz(projection.north),
        projection.width * scale,
        projection.height * scale,
      );
      map.globalAlpha = 1;
    }
    const shade = new Path2D(flight);
    shade.rect(0, 0, size, size);
    map.fillStyle = 'rgba(7,29,33,.48)';
    map.fill(shade, 'evenodd');
    map.strokeStyle = '#fcf8e6cc';
    map.lineWidth = 2.5;
    map.stroke(campus);
    map.strokeStyle = '#ffae56';
    map.lineWidth = 4;
    map.setLineDash([11, 7]);
    map.stroke(flight);
    map.setLineDash([]);
  }
  let key;
  base();
  image.onload = () => {
    base();
    key = null;
    refresh();
  };
  image.src = './assets/locator.png?v=42.1';
  const pointer = new Path2D('M0 -28L20 19L0 11L-20 19Z');
  return (rig) => {
    const next = [rig.x, rig.z, rig.yaw, rig.fov, innerWidth, innerHeight, button.ariaExpanded].join(
      '/',
    );
    if (next === key) return;
    key = next;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(background, 0, 0);
    ctx.save();
    ctx.translate(px(rig.x), pz(rig.z));
    ctx.rotate((rig.yaw * Math.PI) / 180);
    const fov = Math.atan((Math.tan((rig.fov * Math.PI) / 360) * innerWidth) / innerHeight);
    const radius = 144;
    const cone = ctx.createRadialGradient(0, 0, 12, 0, 0, radius);
    cone.addColorStop(0, '#ffffffed');
    cone.addColorStop(1, '#f3ffff0d');
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, radius, -Math.PI / 2 - fov, -Math.PI / 2 + fov);
    ctx.closePath();
    ctx.fillStyle = cone;
    ctx.fill();
    const k = button.ariaExpanded === 'true' ? 0.82 : innerWidth < 650 ? 1.44 : 1.12;
    ctx.scale(k, k);
    ctx.lineJoin = 'round';
    ctx.shadowColor = '#132726';
    ctx.shadowBlur = 10;
    ctx.lineWidth = 9;
    ctx.strokeStyle = '#1833299e';
    ctx.stroke(pointer);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 5;
    ctx.stroke(pointer);
    ctx.fillStyle = '#ff7036';
    ctx.fill(pointer);
    ctx.restore();
  };
}
