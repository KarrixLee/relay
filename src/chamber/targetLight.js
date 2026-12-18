import * as THREE from 'three';

// One projected wash follows the next unlinked surface. The soft falloff
// extends past the plate, but depth testing keeps nearer cover opaque.
export function createTargetLight(root, hosts, calm) {
  const byId = new Map(hosts.map(h => [h.id, h]));
  const time = {value: 0};
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false, clipping: true,
    uniforms: { cycle: time, still: {value: calm ? 1 : 0} },
    vertexShader: `
      #include <clipping_planes_pars_vertex>
      varying vec2 vP;
      void main(){
        vP = (uv - .5) * 3.0;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * mvPosition;
        #include <clipping_planes_vertex>
      }`,
    fragmentShader: `
      #include <clipping_planes_pars_fragment>
      varying vec2 vP;
      uniform float cycle, still;
      void main(){
        #include <clipping_planes_fragment>
        vec2 p = vP * vec2(1., 1.13);
        float r = dot(p,p);
        float pulse = .5 + .5*cos(cycle * 6.2831853);
        float pool = exp2(-1.8*r);
        float wave = p.y + .14*p.x + .24*p.x*p.x - mix(-1.75,1.75,cycle);
        float wash = exp2(-9.*wave*wave) * (1.-still);
        float glint = exp2(-120.*wave*wave) * (1.-still);
        vec2 spill = max(abs(vP) - .96, 0.);
        float soft = exp2(-38.*dot(spill,spill));
        float energy = pool*(.44+.32*pulse) + wash*.44 + glint*.29;
        vec3 c = mix(vec3(.02,.77,1.),vec3(.80,1.,1.), smoothstep(.4,1.12,energy));
        // Let the concrete and impact cracks show through at throwing distance.
        float gain = mix(.60, 1., smoothstep(3., 9., 1. / gl_FragCoord.w));
        gl_FragColor = vec4(c, gain * soft * min(.82,.28 + .43*energy + .16*pulse));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), material);
  mesh.name = 'overload.targetLight';
  root.add(mesh);
  const normal = new THREE.Vector3();
  let last;
  return {
    update(state, live, feed, dt) {
      const outlet = state.boss.outlet;
      const slots = state.slots;
      const id = !live ? null :
        (slots?.[0]?.hostId !== outlet && slots?.[1]?.hostId !== outlet) ? outlet :
        (slots?.[0]?.hostId !== feed && slots?.[1]?.hostId !== feed) ? feed : null;
      const host = byId.get(id);
      mesh.visible = !!host;
      if (host && id !== last) {
        mesh.position.fromArray(host.center).addScaledVector(normal.fromArray(host.normal), .003);
        mesh.rotation.y = Math.atan2(host.normal[0], host.normal[2]);
        mesh.scale.set(host.width * 1.5, host.height * 1.5, 1);
        time.value = 0;
      }
      time.value = calm ? .12 : (time.value + dt * .58) % 1;
      last = id;
    },
    dispose() { mesh.geometry.dispose(); material.dispose(); },
  };
}
