import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Keep actual mesh buffers and skeletons. Node has no browser image decoder.
export function loadRig(path) {
  const bytes = readFileSync(new URL('../../game/' + path, import.meta.url));
  const end = 20 + bytes.readUInt32LE(12);
  const data = JSON.parse(bytes.subarray(20, end));
  data.materials = data.materials.map(({name}) => ({name}));
  delete data.images;
  delete data.textures;
  bytes.fill(32, 20, end);
  const chunk = Buffer.from(JSON.stringify(data));
  assert.ok(chunk.length <= end - 20);
  chunk.copy(bytes, 20);
  return new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
}
