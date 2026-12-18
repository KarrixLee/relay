import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const SERVICE_MODELS = {
  arm: 'assets/relay/imports/arm.glb',
  panel: 'assets/relay/imports/panel.glb',
};

const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);

// The two service manipulators are mounted above the trench. All motion stays
// outside the playable volume. The original model's bones drive the machinery.
export function createService(chamber, level, { loadModel } = {}) {
  const { coated, seam, trim } = chamber.materials;
  const root = new THREE.Group();
  root.name = 'service';
  chamber.root.add(root);
  const owned = new Set();
  const own = x => (owned.add(x), x);
  const wall = level.solids.find(s => s.id === 'wall.west');
  const wallMount = new THREE.Group();
  wallMount.position.set(wall.max[0] + 0.045, 5.5, -1);
  wallMount.rotation.z = -Math.PI / 2; // local +Y points into the chamber
  root.add(wallMount);

  const box = (w,h,d,x,y,z) => new THREE.BoxGeometry(w,h,d).translate(x,y,z);
  function batch(name, material, pieces) {
    const geometry = own(mergeGeometries(pieces));
    pieces.forEach(g => g.dispose());
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'service.' + name;
    mesh.castShadow = mesh.receiveShadow = true;
    wallMount.add(mesh);
  }
  batch('recess', seam, [box(2.2,0.035,5.8,0,0,0)]);
  const frame = [];
  for (const s of [-1,1]) {
    frame.push(box(0.07,0.14,5.8,s*1.075,0.045,0));
    frame.push(box(2.1,0.14,0.07,0,0.045,s*2.865));
    for (const z of [-2.65,-0.95,0.95,2.65]) {
      frame.push(new THREE.CylinderGeometry(0.055,0.055,0.025,8).translate(s*1.075,0.13,z));
    }
  }
  // Broken retaining bars expose a dark channel between the two machines.
  frame.push(box(2.05,0.06,0.085,0,0.035,-0.03));
  batch('retainers', trim, frame);

  const signalMat = own(new THREE.MeshStandardMaterial({
    color: 0xff9e28, emissive: 0xff5a0a, emissiveIntensity: 1.5, roughness: 0.4,
  }));
  const lamps = [];
  for (const z of [-1.45,1.35]) {
    const lamp = new THREE.Mesh(own(new THREE.BoxGeometry(0.12,0.045,0.24)),signalMat);
    lamp.position.set(0.99,0.15,z);
    wallMount.add(lamp);
    lamps.push(lamp);
  }

  // The imported panels have an open lattice behind the face. A thin internal
  // backing closes its sightline while leaving the frame and hinges exposed.
  const backingGeo = own(new THREE.BoxGeometry(0.60,0.018,0.60));
  function backedPanel(source) {
    const panel = clone(source);
    // The GLB uses an atlas. Use the chamber metal for the new rectangular
    // face so it does not display the atlas as a single image.
    const backing = new THREE.Mesh(backingGeo,trim);
    backing.name = 'service.panelBacking';
    backing.position.set(0,-0.04,0);
    backing.castShadow = backing.receiveShadow = true;
    panel.add(backing);
    return panel;
  }

  const rigs = [];
  let time = 0, disposed = false;
  const originals = [];
  const scratch = new THREE.Vector3(), q = new THREE.Quaternion();
  const delta = new THREE.Matrix4(), localQ = new THREE.Quaternion();
  const axisQ = new THREE.Quaternion(), invQ = new THREE.Quaternion();
  const rotation = new THREE.Quaternion();
  const offset = new THREE.Vector3();
  const sparkGeo = own(new THREE.IcosahedronGeometry(1,0));
  const sparkMat = own(new THREE.MeshBasicMaterial({color: 0xffb34d, toneMapped: false}));
  const sparks = new THREE.InstancedMesh(sparkGeo,sparkMat,24);
  sparks.name = 'service.sparks';
  sparks.frustumCulled = false;
  sparks.visible = false;
  root.add(sparks);
  const dummy = new THREE.Object3D();

  function install(armSource, panelSource) {
    // The two moving covers are the only panel faces. The mounting bed
    // remains exposed between them.
    for (let i=0;i<2;i++) {
      const assembly = new THREE.Group();
      assembly.name = 'service.rig' + i;
      assembly.position.set(-6.65,5.5,i ? 0.35 : -2.4);
      assembly.rotation.z = -Math.PI/2;
      root.add(assembly);
      const arm = clone(armSource);
      arm.name = 'service.arm';
      arm.traverse(o => {
        if (!o.isMesh) return;
        // The source platform and glass are replaced by the moving cover.
        // Keep the linkage mesh and its skin bones.
        if (o.name === 'Object_11' || o.name === 'Object_12') o.visible = false;
        o.castShadow = o.receiveShadow = true;
        o.frustumCulled = false;
      });
      assembly.add(arm);
      const base = arm.getObjectByName('arm_192_baseZ_06');
      const tip = arm.getObjectByName('arm_192_tip_011');
      if (!base || !tip) throw new Error('Service arm is missing its articulation bones');
      assembly.updateWorldMatrix(true,true);
      const baseRest = base.matrixWorld.clone().invert();
      const baseQ = base.quaternion.clone();
      const baseWorldQ = base.getWorldQuaternion(new THREE.Quaternion());
      // Local axis corresponding to the manipulator's mounting X axis.
      const worldAxis = X.clone().applyQuaternion(assembly.getWorldQuaternion(new THREE.Quaternion()));
      const axis = worldAxis.applyQuaternion(baseWorldQ.clone().invert()).normalize();
      const restWorldQ = baseWorldQ.clone().invert();
      const pistons = ['arm_192_pistonA_tip_05','arm_192_pistonB_tip_01','arm_192_pistonC_tip_02']
        .map(name => arm.getObjectByName(name)).filter(Boolean)
        .map(bone => ({
          bone,
          point: bone.getWorldPosition(new THREE.Vector3()),
          rotation: bone.getWorldQuaternion(new THREE.Quaternion()),
        }));
      const hinge = new THREE.Group();
      hinge.name = 'service.hinge';
      assembly.add(hinge);
      const panel = backedPanel(panelSource);
      panel.name = 'service.movingPanel';
      panel.position.set(0,0,0.82);
      panel.scale.setScalar(2.6);
      hinge.add(panel);
      rigs.push({ assembly, base, tip, baseRest, baseQ, restWorldQ, axis, pistons, hinge });
    }
    pose(0);
  }

  function pose(t) {
    for (let i=0;i<rigs.length;i++) {
      const r = rigs[i], phase = (t + i*2.15) % 5.8;
      const strain = THREE.MathUtils.smoothstep(phase,0.15,1.45);
      const release = THREE.MathUtils.smoothstep(phase,1.55,1.8);
      const decay = Math.max(0,phase-1.8);
      const angle = 0.21 * (strain-release) + 0.105*Math.sin(decay*26)*Math.exp(-decay*5);
      r.base.quaternion.copy(r.baseQ).multiply(axisQ.setFromAxisAngle(r.axis,angle));
      r.assembly.updateWorldMatrix(true,true);
      delta.multiplyMatrices(r.base.matrixWorld,r.baseRest);
      delta.decompose(scratch,rotation,offset);
      // Piston tips are sibling bones. Follow the moving linkage in world space.
      for (const p of r.pistons) {
        scratch.copy(p.point).applyMatrix4(delta);
        p.bone.position.copy(p.bone.parent.worldToLocal(scratch));
        p.bone.parent.getWorldQuaternion(invQ).invert();
        p.bone.quaternion.copy(invQ).multiply(rotation).multiply(p.rotation);
      }
      r.assembly.updateWorldMatrix(true,true);
      r.tip.getWorldPosition(scratch);
      r.assembly.worldToLocal(scratch);
      r.assembly.getWorldQuaternion(invQ).invert();
      localQ.copy(invQ).multiply(rotation).multiply(invQ.clone().invert());
      // The hatch catches on its retainer, then springs back on its hinge.
      r.hinge.position.copy(scratch).add(offset.set(0,0.45,-0.82).applyQuaternion(localQ));
      r.hinge.quaternion.copy(localQ).multiply(q.setFromAxisAngle(Z,0.025*(strain-release)))
        .multiply(q.setFromAxisAngle(X,-(i ? 0.12 : 0.22)-0.15*(strain-release)-0.04*Math.sin(decay*26)*Math.exp(-decay*5)));
    }
    const flick = Math.floor(t*20);
    signalMat.emissiveIntensity = 1.3 + 0.35 * Math.sin(flick*2.3);
    // Short, deterministic showers from the jammed latch. One instanced draw.
    const burst = (t % 5.8) - 1.6;
    sparks.visible = rigs.length > 0 && burst >= 0 && burst < 0.35;
    if (sparks.visible) {
      rigs[0].hinge.getWorldPosition(scratch);
      root.worldToLocal(scratch);
      for (let j=0;j<24;j++) {
        const age = burst-j*0.004;
        const a = j*2.39996, v = 0.8+(j%5)*0.23;
        dummy.position.copy(scratch);
        if(age>0) dummy.position.add(offset.set(0.35*Math.cos(a)*age,-2.6*age*age+Math.sin(a)*age,v*age));
        dummy.scale.setScalar(age>0 ? 0.014*(1-age/0.35) : 0);
        dummy.scale.y *= 2.5;
        dummy.updateMatrix();
        sparks.setMatrixAt(j,dummy.matrix);
      }
      sparks.instanceMatrix.needsUpdate = true;
    }
  }

  const loader = loadModel ?? (typeof document !== 'undefined' ? url => new GLTFLoader().loadAsync(url) : null);
  const ready = loader ? Promise.all([loader(SERVICE_MODELS.arm),loader(SERVICE_MODELS.panel)]).then(([a,p]) => {
    const arm = a.scene ?? a, panel = p.scene ?? p;
    originals.push(arm,panel);
    if (!disposed) install(arm,panel);
  }) : Promise.resolve();
  return {
    ready,
    update(snapshot,dt) {
      if (!(dt>0) || disposed) return;
      time = (time+dt)%5.8;
      pose(time);
    },
    dispose() {
      disposed = true;
      root.removeFromParent();
      const resources = new Set(owned);
      for (const model of originals) model.traverse(o => {
        if(o.geometry) resources.add(o.geometry);
        if(o.material) for(const m of Array.isArray(o.material) ? o.material : [o.material]) {
          resources.add(m);
          for(const value of Object.values(m)) if(value?.isTexture) resources.add(value);
        }
      });
      for(const resource of resources) resource.dispose();
      owned.clear();
    },
  };
}
