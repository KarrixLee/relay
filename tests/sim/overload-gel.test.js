import test from 'node:test';
import assert from 'node:assert/strict';
import { level } from '../../src/level4.js';
import { controls } from './rig.js';

for (const [coat, side] of [['speed', -1], ['bounce', 1]]) {
  test(`Overload: shoot through the ${coat} grate and route the stream while crossing it`, () => {
    const [x,,z] = level.pourers.find(p => p.kind === coat).position;
    const basin = level.hosts.find(h => h.id === 'gel.'+coat);
    const grate = level.solids.find(s => s.id === 'grate.'+coat);
    assert.deepEqual(basin.center, [x,-.55,z]);
    assert.equal(grate.surface, 'grate');
    assert.equal(grate.max[1], 0);

    const spawn = {...level.spawn, position:[side*10.4,0,z]};
    const c = controls({...level, spawn});
    const painted = () => c.events.filter(e => e.kind === 'paint' && e.coat === coat);
    c.tick({}, 120);
    assert.ok(painted().length > 0);
    assert.ok(painted().every(e => e.sourceId === basin.solid));

    const outlet = level.hosts.find(h => h.id === (side < 0 ? 'feed' : 'feedEast'));
    assert.equal(c.aim(basin.center, {fireSlot:0}).slots[0]?.hostId, basin.id);
    assert.equal(c.aim(outlet.center, {fireSlot:1}).slots[1]?.hostId, outlet.id);

    // A linked opening drains the stream, but feet still cross at deck height.
    c.watch(s => {
      assert.ok(s.player.grounded);
      assert.ok(Math.abs(s.player.position[1] - .9) < .001);
    });
    c.walk(x,z);
    const s = c.tick({}, 120);
    assert.ok(Math.hypot(s.player.position[0]-x, s.player.position[2]-z) < .1);
    assert.ok(s.slots.every(Boolean));
    assert.ok(!painted().some(e => e.sourceId === grate.id));
    assert.ok(painted().some(e => e.position[0]*side > 10 && e.position[1] === 0 &&
      Math.abs(e.position[2]-outlet.center[2]) < .5), 'gel lands beyond the linked wall on the arena deck');
  });

  for (const thrown of [false,true]) {
    const action = thrown ? 'blocks a cube launched through the linked wall' : 'supports a dropped cube';
    test(`Overload: the ${coat} grate ${action}`, () => {
      const basin = level.hosts.find(h => h.id === 'gel.'+coat);
      const wall = level.hosts.find(h => h.id === (side < 0 ? 'feed' : 'feedEast'));
      const [x,,z] = basin.center;
      const spawn = {...level.spawn, position:[side*11,0,wall.center[2]]};
      const position = thrown ? [side*11,.3,wall.center[2]-1.4] : [x,2.6,z];
      const c = controls({...level, spawn, cell:{...level.cell, stocked:false, position}});
      assert.equal(c.aim(basin.center,{fireSlot:0}).slots[0]?.hostId,basin.id);
      assert.equal(c.aim(wall.center,{fireSlot:1}).slots[1]?.hostId,wall.id);
      if (thrown) {
        assert.ok(c.aim(position,{usePressed:true}).held);
        c.face(side*Math.PI/2,0);
        c.tick({},60);
        assert.ok(c.tick({usePressed:true}).events.some(e => e.kind === 'drop'));
      }
      const s = c.tick({},180);
      assert.ok(!c.events.some(e => e.kind === 'transfer' && e.sourceId === 'cell'));
      assert.ok(s.cell.grounded);
      assert.ok(Math.abs(s.cell.position[1]-.3) < .01);
      if (thrown) {
        assert.ok(c.events.some(e => e.kind === 'cellImpact' && e.position[1] > 1 &&
          Math.abs(e.position[0]-wall.center[0]) < .4), 'cube strikes the wall at portal height');
      } else {
        assert.ok(Math.hypot(s.cell.position[0]-x, s.cell.position[2]-z) < .05);
      }
    });
  }
}
