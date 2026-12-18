import { Vector3 } from 'three';
import { additive, createRibbons, glowTexture } from './common.js';

// All branching discharges and hot fragments share one draw, even during a double blackout.
export function createPillarFaults(supplies) {
  const map = glowTexture();
  const material = additive(map, {vertexColors: true});
  const bolts = createRibbons(192 * supplies.length, material);
  bolts.mesh.name = 'button.faults';
  bolts.mesh.renderOrder = 5;
  const eye = new Vector3(), a = new Vector3(), b = new Vector3(), fork = new Vector3();
  const style = bolts.style;
  function flash(width, power) {
    // Broad, translucent violet falloff around a fine periwinkle filament.
    style.width = width * 7;
    style.r = .095 * power; style.g = .037 * power; style.b = .34 * power;
    bolts.segment(a, b, eye);
    style.width = width;
    style.r = .49 * power; style.g = .64 * power; style.b = .99 * power;
    bolts.segment(a, b, eye);
    a.copy(b);
  }
  function discharge([x, y, z], seconds, index) {
    // Phase-locked waves carry the charge down each arc without frame-to-frame jumps.
    const t = 5 - seconds;
    const fade = Math.min(seconds * 3, 1);
    const power = fade * fade * (3 - 2 * fade) * (.84 + .35 * Math.exp(-t * 6));
    for (let k = 0; k < 3; k++) {
      const phase = 4.3 * k + index * 1.7;
      const angle = k * Math.PI * 2 / 3 + t * .56 + .22 * Math.sin(phase + t * 2);
      const u = Math.cos(angle), v = Math.sin(angle);
      const bulge = .25 + .06 * Math.sin(phase + t * 3);
      a.set(x + u * .12, y, z + v * .12);
      for (let j = 1; j <= 18; j++) {
        const h = j / 18;
        const bow = Math.sin(Math.PI * h);
        const wave = phase + h * 9 - t * 6;
        const ripple = Math.sin(j * 2.36 - t * 11 + phase);
        const r = .15 + .18*h + bow * (bulge + .04*Math.cos(wave) + .019*ripple);
        const s = bow * (.105*Math.sin(wave) + .02*Math.cos(j * 1.74 + t * 9));
        b.set(x + r*u - s*v, y*(1-h) + .018 + bow*(.1 + .014*ripple), z + r*v + s*u);
        flash(.033 - .012*h, power * (.86 + .24*Math.cos(wave)));
        if (j === 7) fork.copy(a);
      }
      a.copy(fork);
      for (let j = 1; j <= 6; j++) {
        const r = .035*j + .018*Math.sin(phase + j * 2 + t * 7);
        const s = .03*j*Math.sin(phase + t * 2.5 + j * .28);
        b.set(fork.x + u*r - v*s, fork.y - .048*j, fork.z + v*r + u*s);
        flash(.021, power * (1 - j / 7));
      }
    }
    // Small embers curl up from the rim and fade at both ends of their flight.
    for (let j = 0; j < 22; j++) {
      const h = (t * (.72 + .12*(j % 5)) + j * .37) % 1;
      const theta = j * 2.4 + h * .8;
      const u = Math.cos(theta), v = Math.sin(theta), r = .13 + h * (.27 + j % 5 * .085);
      const vy = .34 + (j % 7) * .13;
      a.set(x + u*r, y + h*(vy - 1.1*h), z + v*r);
      b.set(a.x + (u-v*r)*.016, a.y + .018*(vy - 2.2*h), a.z + (v+u*r)*.016);
      flash(.029, power * Math.sin(Math.PI * h));
    }
  }
  return {
    mesh: bolts.mesh,
    update(snapshot) {
      bolts.begin();
      if (snapshot.eye) eye.fromArray(snapshot.eye.position);
      for (let i = 0; i < supplies.length; i++) {
        const seconds = snapshot.dispenser?.disabled?.[i];
        if (seconds > 0) discharge(supplies[i].button.position, seconds, i);
      }
      bolts.end();
    },
    dispose() { bolts.dispose(); material.dispose(); map.dispose(); },
  };
}
