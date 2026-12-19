import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

test('the playable bundle carries the voice engine',async()=>{
  const {metafile}=await build({entryPoints:['relay.js'],bundle:true,write:false,metafile:true,minify:true});
  assert.ok(Object.keys(metafile.inputs).includes('src/audio/voice.js'));
});
