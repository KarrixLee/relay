// Material and light review: the six bookmarks tiled 3×2 in one frame.
// Not shipped. Bundle ad hoc: esbuild src/chamber/review.js --bundle --outfile=<scratch>/main.js
// URL flags: ?idle (unpowered, door shut), ?view=<bookmark> (one view full frame), ?lowq (no shadows).
import * as THREE from 'three';
import { createChamber } from './index.js';
import { level } from '../level.js';

const q = new URLSearchParams(location.search);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = !q.has('lowq');
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// tone mapping belongs to the lead/views pass; this is only for review captures
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.style.margin = '0';
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x101214);
const chamber = createChamber(scene, level, { renderer });
const powered = !q.has('idle');
const padDepth = powered ? 0.04 : 0;
chamber.update({
  powered,
  doorFraction: powered ? 1 : 0,
  padDepth,
  cell: { position: powered ? [level.pad.position[0], level.pad.position[1] - padDepth + level.cell.size / 2, level.pad.position[2]] : level.cell.position, quaternion: [0, 0.2588, 0, 0.9659] },
});

const names = q.get('view') ? [q.get('view')] : Object.keys(chamber.bookmarks);
const cams = names.map((n) => {
  const b = chamber.bookmarks[n];
  const c = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 200);
  c.position.fromArray(b.position);
  c.lookAt(...b.target);
  return c;
});

function frame() {
  const W = innerWidth, H = innerHeight;
  const cols = cams.length > 1 ? 3 : 1, rows = Math.ceil(cams.length / cols);
  const w = Math.floor(W / cols), h = Math.floor(H / rows);
  renderer.setScissorTest(true);
  cams.forEach((c, i) => {
    const x = (i % cols) * w, y = H - (Math.floor(i / cols) + 1) * h;
    c.aspect = w / h;
    c.updateProjectionMatrix();
    renderer.setViewport(x, y, w, h);
    renderer.setScissor(x, y, w, h);
    renderer.render(scene, c);
  });
  requestAnimationFrame(frame);
}
frame();
console.log('review views:', names.join(', '));
