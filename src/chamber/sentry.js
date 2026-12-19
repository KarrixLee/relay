import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { boxUV } from './index.js';
import { ROBOT } from '../sim/security.js';

// Chamber 3's security robots, drawn from the sim's per-robot view (snapshot.robots: body pose,
// head yaw/pitch, lock, held, knocked). A paired-wheel interceptor: floating ceramic
// shoulder shells part to vent the coil stack as it acquires a target. The concentric
// amber camera turns red while tracking, goes dark on a wreck, and thrashes when held.
// Body space is the sim's: origin at the body centre, floor at y -0.62, front -z.

const AMBER = new THREE.Color(1.0, 0.55, 0.12), RED = new THREE.Color(1.0, 0.08, 0.04), DEAD = new THREE.Color(0.02, 0.02, 0.02);
const BOLT = new THREE.Color(0.75, 0.85, 1.0);
const LOD_FAR = 18, SPOT = 160;
const HB = ROBOT.half[1], AXLE = -HB + 0.2, WHEEL_R = 0.2, NECK = 0.3; // axle height, head pivot (body space)
const SLIT = [0, ROBOT.sensor[1] - NECK, -0.185]; // in head space: the sim's sensor
const COIL_X = 0.246, COIL_Y = 0.085;

const flat = (g) => { const f = g.index ? g.toNonIndexed() : g; if (f !== g) g.dispose(); for (const k of Object.keys(f.attributes)) if (!['position', 'normal'].includes(k)) f.deleteAttribute(k); return f; };
const merge = (list, tile) => { const g = mergeGeometries(list.map(flat)); list.length = 0; return tile ? boxUV(g, tile) : g; };
const rbox = (w, h, d, r, x, y, z, seg = 2) => new RoundedBoxGeometry(w, h, d, seg, r).translate(x, y, z);
const bx = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const cylX = (r, len, x, y, z, seg = 24) => new THREE.CylinderGeometry(r, r, len, seg).rotateZ(Math.PI / 2).translate(x, y, z);
const cylZ = (r, len, x, y, z, seg = 16) => new THREE.CylinderGeometry(r, r, len, seg).rotateX(Math.PI / 2).translate(x, y, z);

// ---- geometry, built once, shared by every robot: { part: { material role: geometry } } ----
function buildParts() {
  const B = { hull: [], dark: [], rubber: [], paint: [], copper: [] };
  // gyro drum on the axle, its copper band, the fork plates up to the hull
  B.dark.push(cylX(0.15, 0.3, 0, AXLE, 0, 28), cylX(0.07, 0.34, 0, AXLE, 0, 16));
  B.copper.push(new THREE.TorusGeometry(0.152, 0.012, 6, 32).rotateY(Math.PI / 2).translate(0.06, AXLE, 0), new THREE.TorusGeometry(0.152, 0.012, 6, 32).rotateY(Math.PI / 2).translate(-0.06, AXLE, 0));
  for (const s of [-1, 1]) B.dark.push(rbox(0.035, 0.34, 0.2, 0.012, s * 0.175, AXLE + 0.15, 0));
  // Central generator with a copper heat exchanger and two swept cheek plates.
  B.dark.push(rbox(.34,.48,.325,.105,0,-.026,0), cylX(.082,.495,.0,.065,.025));
  B.rubber.push(rbox(.17,.34,.388,.065,0,-.04,.004));
  for (let k=0; k<7; k++) {
    const y = -.143 + .036*k;
    B.copper.push(bx(.129,.017,.055,0,y,-.168));
    B.dark.push(bx(.125,.023,.036,0,y,.19));
  }
  for (const side of [-1,1]) {
    B.paint.push(bx(.014,.24,.034,.072*side,-.04,-.179));
    B.hull.push(rbox(.123,.35,.33,.06,0,0,0).rotateZ(-side*.28).translate(.158*side,-.108,0));
    B.dark.push(cylX(.069,.12,.201*side,-.181,-.013));
    B.copper.push(cylX(.043,.123,.201*side,-.181,-.013));
    B.rubber.push(cylX(.026,.127,.201*side,-.181,-.013));
    B.copper.push(new THREE.TorusGeometry(.101,.011,6,16,Math.PI).rotateY(Math.PI/2).translate(.085*side,.079,.113));
  }
  B.dark.push(new THREE.CylinderGeometry(.095,.139,.14,28).translate(0,.196,0));
  B.paint.push(new THREE.CylinderGeometry(.112,.119,.02,28).translate(0,.206,0));
  // Shared shoulder in pivot space, mirrored on the opposite flank.
  const shield = [
    rbox(.19,.355,.464,.092,0,0,0,3).rotateX(-.27).rotateZ(-.19).translate(.017,-.056,0),
    rbox(.151,.12,.399,.055,0,0,0).rotateX(-.27).translate(.049,-.187,.04),
  ];
  // The inset hub, fasteners and three rows of cooling slots travel with each shell.
  const hardware = [cylX(.069,.039,.103,-.047,.004), cylX(.041,.045,.106,-.047,.004)];
  for (let k=0;k<3;k++) hardware.push(bx(.033,.014,.089,.096,-.01-.029*k,.122-.008*k));
  for (const z of [-.128,.128]) hardware.push(cylX(.012,.024,.1,.017,z,10));

  // wheels (wheel space: the axle at the origin, spin about x): tyre with lugs, dished rim, hub
  const W = { rubber: [], dark: [], paint: [] };
  for (const s of [-1, 1]) {
    const x = s * 0.255;
    W.rubber.push(cylX(WHEEL_R - 0.01, 0.085, x, 0, 0, 36));
    for (let i = 0; i < 22; i++) { const a = (i / 22) * Math.PI * 2; W.rubber.push(new THREE.BoxGeometry(0.09, 0.026, 0.045).translate(0, WHEEL_R - 0.008, 0).rotateX(a).translate(x, 0, 0)); }
    W.paint.push(new THREE.TorusGeometry(.127,.011,6,24).rotateY(Math.PI/2).translate(x+s*.048,0,0));
    W.dark.push(cylX(0.13, 0.092, x, 0, 0, 24), cylX(0.055, 0.1, x, 0, 0, 16));
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; W.dark.push(cylX(0.012, 0.1, x + s * 0.004, Math.cos(a) * 0.085, Math.sin(a) * 0.085, 8)); }
  }

  // head (head space: the turret pivot at the origin; pitch about x through the slit)
  const H = { hull: [], glass: [], copper: [], dark: [], lamp: [] };
  // The optical pod pivots around the sensor, tucked into a broad nacelle.
  const y = SLIT[1], ring = (r,w,z) => new THREE.TorusGeometry(r,w,6,36).translate(0,y,z);
  H.dark.push(rbox(.5,.292,.357,.14,0,y,0,4), cylZ(.151,.105,0,y,-.154,36));
  H.hull.push(rbox(.49,.144,.35,.072,0,y+.08,.004,3),
    rbox(.365,.094,.26,.045,0,y-.104,.013,3),
    new THREE.SphereGeometry(1,32,14).scale(.221,.17,.194).translate(0,y+.008,.031));
  H.glass.push(cylZ(.128,.043,0,y,-.199,36), ring(.151,.009,-.195));
  H.copper.push(ring(.136,.009,-.207),ring(.088,.006,-.221));
  H.lamp.push(ring(.116,.005,-.223), ring(.067,.009,-.226), cylZ(.048,.018,0,y,-.223,36));
  for (let k=0;k<12;k++) {
    const a=k*Math.PI/6;
    H.lamp.push(bx(.005,.012,.006,0,.101,0).rotateZ(a).translate(0,y,-.223));
  }
  H.paint = [bx(.049,.013,.102,0,y+.177,.024)];
  for (const side of [-1,1]) {
    const x=side*COIL_X;
    H.hull.push(rbox(.09,.236,.302,.045,x,y+.014,-.004,3));
    H.dark.push(cylX(.085,.038,x+side*.035,y,.019),cylZ(.05,.176,x,COIL_Y,-.118));
    H.copper.push(cylX(.046,.044,x+side*.036,y,.019));
    H.dark.push(cylX(.029,.048,x+side*.036,y,.019));
    for (let k=0;k<3;k++) H.copper.push(new THREE.TorusGeometry(.046,.006,6,18).translate(x,COIL_Y,-.158-.019*k));
    H.lamp.push(cylZ(.025,.011,x,COIL_Y,-.207));
    H.paint.push(bx(.028,.022,.125,x,y+.129,-.014));
  }
  const P = [rbox(.49,.49,.36,.139,0,-.02,0),rbox(.54,.31,.36,.148,0,NECK+y,0),cylX(WHEEL_R,.6,0,AXLE,0)];

  return {
    body: Object.fromEntries(Object.entries(B).map(([k, l]) => [k, merge(l, k === 'hull' ? 0.6 : 0)])),
    wheels: Object.fromEntries(Object.entries(W).map(([k, l]) => [k, merge(l)])),
    head: Object.fromEntries(Object.entries(H).map(([k, l]) => [k, merge(l, k === 'hull' ? 0.6 : 0)])),
    shield: merge(shield, .6), hardware: merge(hardware), proxy: merge(P, 0.6),
  };
}

// A forward-only optical bloom. The outer focus ring closes on the iris as the
// simulation charges a shot. Its depth test keeps it hidden behind cover.
const IRIS_VERT = /* glsl */ `
varying vec2 vP;
void main() {
  vP = uv * 2.0 - 1.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const IRIS_FRAG = /* glsl */ `
varying vec2 vP;
uniform vec3 uColor;
uniform float uLock;
void main() {
  float r = length(vP);
  float beam = exp(-abs(vP.y) * 40.0 - abs(vP.x) * 2.5);
  float glow = exp(-r * 6.0);
  float ring = exp(-abs(r - mix(0.55, 0.11, uLock)) * 54.0);
  float a = (beam * 0.56 + glow) * (0.48 + uLock) + ring * uLock * 0.72;
  gl_FragColor = vec4((uColor * a + vec3(0.85) * exp(-r * 24.0)) * (1.0 - smoothstep(0.74, 1.0, r)), 1.0);
}`;

const CONE = 10;
const CONE_VERT = /* glsl */ `
varying float vAlong;
varying vec3 vN, vV;
void main() {
  vAlong = -position.z / ${CONE.toFixed(1)};
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const CONE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity, uSweep;
varying float vAlong;
varying vec3 vN, vV;
void main() {
  float fade = pow(1.0 - clamp(vAlong, 0.0, 1.0), 2.0) * smoothstep(0.0, 0.06, vAlong);
  float rim = 0.35 + 0.65 * (1.0 - abs(dot(normalize(vN), normalize(vV)))); // brighter at the cone's edges
  float sweep = exp(-abs(fract(vAlong * 2.0 - uSweep) - 0.5) * 23.0);
  gl_FragColor = vec4(uColor * uOpacity * fade * rim * (1.0 + sweep * 1.5), 1.0);
}`;

const yawOf = (q) => { const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q); return Math.atan2(-f.x, -f.z); };

/**
 * createSentries(level, { materials, low, calm, spots }) → { root, ready, nodes, update(robots, dt, camera), zap(event), dispose() }
 * spots: false leaves out each robot's spotlight (chamber 4: no extra lights); its cone and iris stay.
 * A dormant robot (robots[i].dormant) is hidden; set `n.wake` true to show it anyway (in its duct).
 * nodes: per robot { id, group, def } (lockdown.js files each group under the zone it is in).
 */
export function createSentries(level, { materials: mats, low = false, calm = false, spots = true } = {}) {
  const root = new THREE.Group();
  root.name = 'sentries';
  const owned = [];
  const own = (x) => { owned.push(x); return x; };
  const M = {
    hull: own(new THREE.MeshStandardMaterial({ name:'robot.hull', color:0xfff9e9, roughness:.29, metalness:.13, emissive:0x191a1a })),
    dark: own(new THREE.MeshStandardMaterial({ name: 'robot.dark', color: 0x1a1d20, roughness: 0.55, metalness: 0.6 })),
    rubber: own(new THREE.MeshStandardMaterial({ name: 'robot.rubber', color: 0x101112, roughness: 0.92, metalness: 0 })),
    paint: own(new THREE.MeshStandardMaterial({ name: 'robot.hazard', color: 0xd9961a, roughness: 0.58, metalness: 0.15 })),
    copper: own(new THREE.MeshStandardMaterial({ name: 'robot.coil', color: 0xb06a3a, roughness: 0.32, metalness: 1 })),
    glass: own(new THREE.MeshStandardMaterial({ name: 'robot.visor', color: 0x05080b, roughness: 0.08, metalness: 0.3 })),
  };
  const G = buildParts();
  for (const part of [G.body, G.wheels, G.head]) owned.push(...Object.values(part));
  owned.push(G.proxy, G.shield, G.hardware);
  const irisGeo = own(new THREE.PlaneGeometry(1.1, 1.1).rotateY(Math.PI));
  const coneGeos = new Map();
  const coneGeo = (fov) => {
    if (!coneGeos.has(fov)) coneGeos.set(fov, own(new THREE.ConeGeometry(Math.tan(fov) * CONE, CONE, 40, 1, true).rotateX(Math.PI / 2).translate(0, 0, -CONE / 2)));
    return coneGeos.get(fov);
  };
  const mesh = (g, m, shadow = true) => Object.assign(new THREE.Mesh(g, m), { castShadow: shadow, receiveShadow: shadow });

  const nodes = level.robots.map((def, i) => {
    const group = new THREE.Group();
    group.name = `robot.${def.id}`;
    const lod = new THREE.LOD();
    const near = new THREE.Group(), sway = new THREE.Group(), wheels = new THREE.Group(), yaw = new THREE.Group(), pitch = new THREE.Group();
    wheels.position.y = AXLE;
    for (const [k, g] of Object.entries(G.wheels)) wheels.add(mesh(g, M[k]));
    sway.position.y = AXLE; // the body sways about the axle as it balances
    const body = new THREE.Group();
    body.position.y = -AXLE;
    const hull = M.hull.clone(); // per robot: it scorches once down
    owned.push(hull);
    for (const [k, g] of Object.entries(G.body)) body.add(mesh(g, k === 'hull' ? hull : M[k]));
    const shields = [-1,1].map(side => {
      const shell = new THREE.Group();
      shell.position.set(side*.183,.105,0);
      shell.scale.x = side;
      shell.add(mesh(G.shield,hull),mesh(G.hardware,M.dark));
      body.add(shell);
      return shell;
    });
    yaw.position.y = NECK;
    pitch.position.set(0, SLIT[1], 0);
    const head = new THREE.Group();
    head.position.y = -SLIT[1];
    const lampMat = own(new THREE.MeshBasicMaterial({ name: `robot.lamp.${def.id}`, color: AMBER.clone().multiplyScalar(2), toneMapped: false }));
    for (const [k, g] of Object.entries(G.head)) head.add(mesh(g, k === 'hull' ? hull : k === 'lamp' ? lampMat : M[k], k !== 'lamp'));
    pitch.add(head);
    yaw.add(pitch);
    body.add(yaw);
    sway.add(body);
    near.add(wheels, sway);
    const far = new THREE.Group();
    far.add(mesh(G.proxy, hull));
    const farLamp = new THREE.Mesh(G.head.lamp, lampMat);
    farLamp.position.y = NECK;
    far.add(farLamp);
    lod.addLevel(near, 0);
    lod.addLevel(far, Math.max(LOD_FAR, def.range + 2));
    group.add(lod);
    // sight cone and a pool of its light (no sight line: the slit, the cone and its light on you are
    // the telegraph); only for a robot that starts alive
    let iris = null, cone = null, coneMat = null, spot = null;
    if (!def.down) {
      coneMat = own(new THREE.ShaderMaterial({ name: `robot.cone.${def.id}`, uniforms: { uColor: { value: AMBER.clone() }, uOpacity: { value: 0.05 }, uSweep: { value: 0 } },
        vertexShader: CONE_VERT, fragmentShader: CONE_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
      iris = mesh(irisGeo, own(new THREE.ShaderMaterial({ name: `robot.iris.${def.id}`,
        uniforms: { uColor: coneMat.uniforms.uColor, uLock: { value: 0 } },
        vertexShader: IRIS_VERT, fragmentShader: IRIS_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })), false);
      iris.position.z = -0.244;
      iris.renderOrder = 5;
      pitch.add(iris);
      cone = new THREE.Mesh(coneGeo(def.fov), coneMat);
      cone.position.z = SLIT[2];
      cone.renderOrder = 4;
      pitch.add(cone);
      // fixed at load; only colour and intensity change
      if (spots) {
        spot = new THREE.SpotLight(AMBER, 0, def.range + 2, def.fov * 1.1, 0.5, 2);
        spot.name = `robot.spot.${def.id}`;
        spot.position.set(0, 0, SLIT[2] - 0.05);
        spot.target.position.set(0, 0, -6);
        pitch.add(spot, spot.target);
      }
    }
    root.add(group);
    return { id: def.id, def, group, shields, flare: 0, lod, wheels, sway, yaw, pitch, lampMat, hull, iris, cone, coneMat, spot,
      spin: 0, downFor: def.down ? 99 : -1, seed: i * 1.7 + 0.3, scorched: false, panic: 0 };
  });

  // ---- bolts: a jagged camera-facing ribbon from the coil tips to the target, ~0.16 s each ----
  const SEG = 12;
  const bolts = nodes.map(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEG + 1) * 2 * 3), 3));
    const idx = [];
    for (let i = 0; i < SEG; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx);
    const m = new THREE.MeshBasicMaterial({ name: 'robot.bolt', color: BOLT, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const b = new THREE.Mesh(g, m);
    b.frustumCulled = false; // visible (spent) until the first update, so the load-time compile covers it
    b.name = 'robot.bolt';
    root.add(b);
    owned.push(g, m);
    return { mesh: b, from: new THREE.Vector3(), to: new THREE.Vector3(), life: 0, seed: 1 };
  });
  // sparks off the latest wreck: a few points, re-seeded every so often (none in calm mode)
  const sparkGeo = new THREE.BufferGeometry();
  const SPARKS = 24;
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
  const sparkMat = new THREE.PointsMaterial({ name: 'robot.sparks', color: new THREE.Color(1.6, 1.1, 0.5), size: 0.035, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const sparks = new THREE.Points(sparkGeo, sparkMat);
  sparks.frustumCulled = false;
  sparks.name = 'robot.sparks';
  root.add(sparks);
  owned.push(sparkGeo, sparkMat);
  const sparkVel = new Float32Array(SPARKS * 3);
  let sparkT = 99, sparkFrom = null, t = 0;

  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), side = new THREE.Vector3();
  const LIFE = 0.16;
  function drawBolt(b, camera) {
    const p = b.mesh.geometry.attributes.position, k = b.life / LIFE;
    const dir = tmp.subVectors(b.to, b.from), len = dir.length();
    dir.normalize();
    side.subVectors(camera ? camera.position : b.from, b.from).cross(dir).normalize();
    const up = tmp2.crossVectors(dir, side).normalize();
    let s = b.seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
    const w = 0.03 * (0.5 + k);
    for (let i = 0; i <= SEG; i++) {
      const f = i / SEG, jag = i === 0 || i === SEG ? 0 : 0.2 * Math.sin(f * Math.PI);
      const x = b.from.x + dir.x * len * f + (side.x * rnd() + up.x * rnd()) * jag;
      const y = b.from.y + dir.y * len * f + (side.y * rnd() + up.y * rnd()) * jag;
      const z = b.from.z + dir.z * len * f + (side.z * rnd() + up.z * rnd()) * jag;
      p.setXYZ(i * 2, x + side.x * w, y + side.y * w, z + side.z * w);
      p.setXYZ(i * 2 + 1, x - side.x * w, y - side.y * w, z - side.z * w);
    }
    p.needsUpdate = true;
    b.mesh.material.opacity = 0.9 * k;
  }

  const col = new THREE.Color();
  return {
    root, ready: Promise.resolve(), nodes,
    // a sim 'zap' event: from between the coil tips to the target
    zap(e) {
      const i = nodes.findIndex((n) => n.id === e.sourceId);
      if (i < 0) return;
      const b = bolts[i], n = nodes[i];
      n.pitch.updateWorldMatrix(true, false);
      b.from.set(0, COIL_Y - SLIT[1], -0.23).applyMatrix4(n.pitch.matrixWorld);
      b.to.fromArray(e.to);
      b.life = LIFE;
      b.seed = 1 + ((e.tick ?? 0) * 7919) % 100000;
      b.mesh.visible = true;
    },
    update(robots, dt, camera) {
      t += dt;
      for (const n of nodes) {
        const r = robots?.find((x) => x.id === n.id);
        if (!r) continue;
        n.group.visible = !r.dormant || !!n.wake;
        if (!n.group.visible) continue;
        if (r.position) n.group.position.fromArray(r.position);
        if (r.quaternion) n.group.quaternion.fromArray(r.quaternion);
        const body = yawOf(n.group.quaternion);
        if (!r.alive) {
          if (n.downFor < 0) n.downFor = 0;
          n.downFor += dt;
        }
        const live = r.alive && !r.held, wild = calm ? 0.25 : 1;
        // Opening the shoulders exposes the hot stack without diverting the aiming axis.
        n.flare = THREE.MathUtils.damp(n.flare, live ? (r.lock ?? 0) : 0, 9, dt);
        for (const shell of n.shields) {
          shell.rotation.z = shell.scale.x * (.045 + wild * (.54*n.flare + (live ? .027*Math.sin(t*2+n.seed) : 0)));
        }
        // wheels: balancing nudges when live; racing when held; spinning down on a wreck
        const want = r.held ? 14 * wild : !r.alive ? 9 * Math.exp(-n.downFor / 2.5) : 0.6 * Math.sin(t * 1.3 + n.seed);
        n.spin += (want - n.spin) * Math.min(1, dt * 3);
        n.wheels.rotation.x += n.spin * dt;
        // the body balances on its axle: a slow sway fore and aft (none when calm, or held, or down)
        n.sway.rotation.x = live && !calm ? 0.025 * Math.sin(t * 1.3 + n.seed) : 0;
        n.panic = r.held ? Math.min(1, n.panic + dt * 4) : Math.max(0, n.panic - dt * 2);
        if (r.alive) {
          if (n.scorched) {
            n.scorched = false;
            n.downFor = -1;
            n.hull.color.copy(M.hull.color);
          }
          // head: where the sim aims it, relative to the body; thrashing while held
          const thrash = n.panic * wild * (0.45 * Math.sin(t * 7.3 + n.seed) + 0.2 * Math.sin(t * 13.1));
          n.yaw.rotation.y = (r.held ? 0 : Math.atan2(Math.sin(r.yaw - body), Math.cos(r.yaw - body))) + thrash;
          n.pitch.rotation.x = r.held ? 0.25 * n.panic * Math.sin(t * 5.1 + n.seed) * wild : r.pitch;
          // slit: amber scanning, warming to red through the lock; a panicked amber/red pulse
          // when held (2.5 a second at most, steady when calm)
          const lock = r.held ? 0 : r.lock;
          const pulse = r.held && !calm ? 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 2.5) : 0;
          col.copy(AMBER).lerp(RED, Math.min(1, lock * 1.15 + pulse * 0.8)).multiplyScalar(lock > 0 ? 2.2 + lock * 1.2 : 1.6 + 0.3 * Math.sin(t * 1.7));
          n.lampMat.color.copy(col);
          if (n.cone) {
            const armed = r.active !== false && !r.held;
            n.coneMat.uniforms.uColor.value.copy(AMBER).lerp(RED, Math.min(1, lock * 1.15));
            n.iris.visible = true;
            n.iris.material.uniforms.uLock.value = lock;
            n.coneMat.uniforms.uSweep.value = t * (calm ? 0.14 : 0.68) + n.seed;
            n.coneMat.uniforms.uOpacity.value = 0.08 + 0.12 * lock;
            n.cone.visible = armed;
            if (n.spot) {
              n.spot.color.copy(n.coneMat.uniforms.uColor.value);
              n.spot.intensity = armed ? SPOT * (lock > 0 ? 1.4 : 1) : SPOT * 0.3;
            }
          }
        } else {
          // dead: slit out, head lolls, a weak twitch now and then for a while
          const twitch = !calm && n.downFor < 30 && Math.sin(t * 0.9 + n.seed * 5) > 0.97 ? Math.sin(t * 37) * 0.12 : 0;
          n.yaw.rotation.y = 0.35 + twitch;
          n.pitch.rotation.x = -0.35 + twitch * 0.5;
          n.lampMat.color.copy(DEAD);
          if (n.cone) { n.iris.visible = false; n.cone.visible = false; if (n.spot) n.spot.intensity = 0; }
          if (!n.scorched) { n.scorched = true; n.hull.color.multiplyScalar(0.6); }
          if (!calm && n.downFor < 20 && (!sparkFrom || sparkFrom.downFor > n.downFor)) sparkFrom = n;
        }
      }
      for (const b of bolts) {
        if (!b.mesh.visible) continue;
        b.life -= dt;
        if (b.life <= 0) { b.mesh.visible = false; continue; }
        drawBolt(b, camera);
      }
      // sparks: a little burst off the latest wreck every ~1.6 s for its first 20 s
      sparkT += dt;
      if (sparkFrom && sparkFrom.downFor > 20) sparkFrom = null;
      sparkMat.opacity = 0;
      if (sparkFrom && !low) {
        const p = sparkGeo.attributes.position;
        if (sparkT > 1.6) {
          sparkT = 0;
          sparkFrom.yaw.updateWorldMatrix(true, false);
          const o = tmp.setFromMatrixPosition(sparkFrom.yaw.matrixWorld);
          for (let i = 0; i < SPARKS; i++) {
            p.setXYZ(i, o.x, o.y, o.z);
            sparkVel[i * 3] = (Math.random() - 0.5) * 1.6; sparkVel[i * 3 + 1] = Math.random() * 1.2; sparkVel[i * 3 + 2] = (Math.random() - 0.5) * 1.6;
          }
        }
        for (let i = 0; i < SPARKS; i++) {
          sparkVel[i * 3 + 1] -= 9.8 * dt;
          p.setXYZ(i, p.getX(i) + sparkVel[i * 3] * dt, p.getY(i) + sparkVel[i * 3 + 1] * dt, p.getZ(i) + sparkVel[i * 3 + 2] * dt);
        }
        p.needsUpdate = true;
        sparkMat.opacity = Math.max(0, 1 - sparkT / 0.6);
      }
      sparks.visible = sparkMat.opacity > 0; // no draw while there is nothing to see
    },
    dispose() {
      root.removeFromParent();
      for (const x of owned) x.dispose?.();
    },
  };
}
