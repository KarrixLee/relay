import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSettings, saveSettings, applySetting, needsReload, DEFAULTS } from '../src/settings.js';

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('settings load defaults, survive a save, and ignore junk', () => {
  const store = memory();
  assert.deepEqual(loadSettings(store), DEFAULTS);
  const s = loadSettings(store);
  applySetting(s, 'sensitivity', 1.7);
  saveSettings(s, store);
  assert.equal(loadSettings(store).sensitivity, 1.7);
  store.setItem('relay.settings', '{"fov":"wide","shadows":false,"bogus":1');
  assert.deepEqual(loadSettings(store), DEFAULTS, 'corrupt JSON falls back');
  store.setItem('relay.settings', '{"fov":"wide","shadows":false}');
  const t = loadSettings(store);
  assert.equal(t.fov, DEFAULTS.fov, 'wrong type ignored');
  assert.equal(t.shadows, false);
});

test('a preset sets its options; touching one makes it custom; effects detail needs a reload', () => {
  const s = { ...DEFAULTS };
  const changed = applySetting(s, 'preset', 'low');
  assert.equal(s.shadows, false);
  assert.ok(needsReload(changed), 'low preset switches effects detail');
  assert.equal(needsReload(applySetting(s, 'scale', 1.2)), false);
  assert.equal(s.preset, 'custom');
  assert.deepEqual(applySetting(s, 'scale', 1.2), [], 'no change, nothing reported');
});
