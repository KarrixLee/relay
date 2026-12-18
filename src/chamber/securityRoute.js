import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './labKit.js';

// Painted bay numbers and destinations share a single transparent sign atlas.
// Coordinates are surveyed from the wall face, clear of panels and their openings.
const marks = [
  ['hall', [11.954, 1.55, 32.6], -Math.PI / 2, 6.5, '03', 'SECURITY', 'SENTRY HALL', '#ff6739'],
  ['hall', [9.5, 2.6, 24.06], 0, 3.8, '↑', 'CELL BAY', 'ION GATE', '#72eeff'],
  ['hall', [-9.95, 2.25, 33.7], Math.PI / 2, 5, '03', 'LOCKDOWN', 'DECK CONTROL', '#ff6739'],
  ['lab', [-3.95, 1.52, 9.25], Math.PI / 2, 2, '↑', 'SHIELD', 'KEEP CELL UP', '#ffb541'],
  ['gauntlet', [-4.55, .25, -14.5], -Math.PI / 2, 3.4, '↑', 'BLUE GEL', 'JUMP WITH CELL', '#51caff'],
  ['gauntlet', [-6.5, .65, -21.95], 0, 3.25, '←', 'ATRIUM', 'POWER RELAY', '#93eef6'],
  ['ledge', [-24, 5.62, -37.94], 0, 5, '01', 'CHARGE', 'BEAM RECEIVER', '#ffb541'],
  ['ledge', [-32.94, 8.6, -34.5], Math.PI / 2, 4.35, '02', 'RESTORE', 'CELL PLATFORM', '#ffb541'],
  ['ledge', [-14.5, 7.1, -37.94], 0, 4.1, '03', 'EXIT', 'TRANSFER LIFT', '#6af1dc'],
  ['atrium', [-20, 3.45, -8.06], Math.PI, 4.2, '→', 'REDIRECT', 'BEAM LINK', '#ffb541'],
];

export function markRoute(zones) {
  if (typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 256 * marks.length;
  const ctx = canvas.getContext('2d'), random = rng(351);
  const groups = new Map();
  marks.forEach(([zone, pos, yaw, width, num, name, sub, color], i) => {
    ctx.save();
    ctx.translate(0, 256 * i);
    ctx.fillStyle = color;
    ctx.fillRect(8, 16, 10, 219);
    ctx.font = '900 222px Arial';
    ctx.fillText(num, 32, 207, 242);
    ctx.font = 'bold 38px Arial';
    ctx.fillText(sub, 298, 194, 460);
    ctx.fillStyle = '#e5e7dc';
    ctx.font = '900 82px Arial';
    ctx.fillText(name, 295, 130, 463);
    ctx.fillRect(298, 34, 460, 6);
    for (let k = 0; k < 2000; k++) ctx.clearRect(random()*768, random()*256, random()*6, 1+random()*2);
    ctx.restore();
    const g = new THREE.PlaneGeometry(width, width / 3).rotateY(yaw).translate(...pos);
    const uv = g.attributes.uv;
    for(let k=0;k<uv.count;k++) uv.setY(k,1-(i+1-uv.getY(k))/marks.length);
    if (!groups.has(zone)) groups.set(zone, []);
    groups.get(zone).push(g);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({map:tex, transparent:true, depthWrite:false, roughness:1,
    emissiveMap:tex, emissive:0xffffff, emissiveIntensity:.24, opacity:.9});
  for (const [zone, parts] of groups) {
    const m = new THREE.Mesh(mergeGeometries(parts), mat);
    parts.forEach(g=>g.dispose());
    m.name = 'route.'+zone;
    zones.get(zone).add(m);
  }
  return tex;
}
