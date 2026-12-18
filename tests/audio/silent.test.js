import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

test('the playable bundle has no audio engine or media playback',async()=>{
  const {metafile,outputFiles}=await build({
    entryPoints:['relay.js'],bundle:true,write:false,metafile:true,minify:true,
  });
  assert.deepEqual(Object.keys(metafile.inputs).filter(path=>path.startsWith('src/audio/')),[]);
  const audio=outputFiles[0].text.match(/\b(?:AudioContext|webkitAudioContext|new Audio|speechSynthesis)\b/);
  assert.equal(audio?.[0],undefined);
});
