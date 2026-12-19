import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { creditBlocks } from '../src/credits.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('the credits name Valve, every Portal 2 model and its source, ElevenLabs and three.js', () => {
  const text = read('game/CREDITS.md');
  for (const m of JSON.parse(read('docs/model-sources.json'))) for (const part of [m.title, m.source, m.author.split(' (')[0]]) assert.ok(text.includes(part), part);
  for (const part of ['Valve Corporation', 'AI-generated with ElevenLabs', read('node_modules/three/LICENSE').split('\n')[2]]) assert.ok(text.includes(part), part);
});

test('the panel shows all of it and nothing opens a tab', () => {
  const blocks = creditBlocks(read('game/CREDITS.md'));
  assert.equal(blocks[0][0], 'h2');
  assert.ok(blocks.filter(([t]) => t === 'li').length >= 30);
  assert.match(blocks.find(([t]) => t === 'pre')[1], /Permission is hereby granted/);
  assert.ok(!/_blank|window\.open/.test(read('game/index.html') + read('src/credits.js') + read('relay.js')));
});
