import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Two slack service looms in the ceiling bays. End points land on the roof
// beams. Even the lowest sag clears the portal hosts, signs and lift travel.
export function createAtmosphere(chamber, low) {
  const group = new T.Group();
  group.name = 'overhead.service';
  chamber.root.add(group);
  const looms = [];
  const cable = (a, b, sag, radius, shift) => {
    const points = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const v = new T.Vector3(...a).lerp(new T.Vector3(...b), t);
      v.y -= sag * (Math.cosh(1) - Math.cosh(t * 2 - 1)) / (Math.cosh(1) - 1);
      v.z += shift * Math.sin(t * Math.PI);
      points.push(v);
    }
    looms.push(new T.TubeGeometry(new T.CatmullRomCurve3(points), 32, radius, 6, false));
  };
  for (const [a,b,sag] of [
    [[-7.6,8.56,-2.92], [-2.9,8.56,-6.33], 2.3],
    [[-3,8.56,-6.33], [3.85,8.56,-9.75], 1.55],
    [[7.6,8.56,3.92], [5.3,8.56,0.5], 2.4],
  ]) {
    cable(a,b,sag,.032,.09);
    cable(a,b,sag*.76,.022,-.04);
    cable(a,b,sag*1.06,.014,.19);
  }
  const wires = new T.Mesh(mergeGeometries(looms),chamber.materials.seam);
  for(const g of looms) g.dispose();
  wires.castShadow = true;
  group.add(wires);
  if (low) return () => {};
  // A single draw for fine airborne dust. Motion follows gameplay time.
  let seed = 914;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const positions = new Float32Array(780 * 3);
  for(let i=0;i<positions.length;i+=3){
    positions[i]=random()*14-7;
    positions[i+1]=random()*7+.55;
    positions[i+2]=random()*17-9;
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position',new T.BufferAttribute(positions,3));
  const dust = new T.Points(geometry,new T.PointsMaterial({
    size:.018, color:0xffebc6, transparent:true, opacity:.26,
    depthWrite:false, blending:T.AdditiveBlending,
  }));
  group.add(dust);
  let time=0;
  return dt=>{
    time+=dt;
    dust.position.set(.23*Math.sin(time*.27),.16*Math.sin(time*.32),.4*Math.sin(time*.14));
    dust.rotation.y=.03*Math.sin(time*.21);
  };
}
