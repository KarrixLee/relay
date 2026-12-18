import * as THREE from 'three';

// Opening semi-axes in portal-local metres (docs/physics.md). Geometry is baked to this size,
// so `vLocal` in every shader is metres on the wall plane; group scale animates the opening.
export const AXES = [1.0, 1.4];
const glslAxes = `const vec2 AXES = vec2(${AXES[0].toFixed(2)}, ${AXES[1].toFixed(2)});`;

const noise = /* glsl */`
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
               mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  // Noise around the rim without a seam at ±pi: sample on a circle of radius f.
  float rimNoise(float a, float f, vec2 offset) {
    return vnoise(vec2(cos(a), sin(a)) * f + offset);
  }
  // Signed distance to the ellipse edge in metres (+ outside), first-order accurate near it.
  float ellipseDistance(vec2 p, out float g) {
    g = length(p / AXES);
    float grad = length(p / (AXES * AXES)) / max(g, 1e-4);
    return (g - 1.0) / max(grad, 1e-4);
  }
`;

const localVertex = /* glsl */`
  varying vec2 vLocal;
  varying vec4 vClip;
  void main() {
    vLocal = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vClip = gl_Position;
  }
`;

// The live face. Sharp centre; blur, refraction, energy and a touch of chromatic split only
// in the outer band. Every offset is chosen in wall metres and mapped to the screen through
// the per-pixel Jacobian, so it stays perspective-correct at grazing angles.
export function createFaceMaterial(texture, color, low) {
  return new THREE.ShaderMaterial({
    name: 'portal.face',
    defines: { TAPS: low ? 3 : 5 },
    uniforms: {
      image: { value: texture },
      texel: { value: new THREE.Vector2(1, 1) },
      sampleRect: { value: new THREE.Vector4(1,1,0,0) },
      tint: { value: new THREE.Color(color) },
      linked: { value: 0 },
      time: { value: 0 },
      surge: { value: 0 },
    },
    vertexShader: localVertex,
    fragmentShader: /* glsl */`
      ${glslAxes}
      uniform sampler2D image;
      uniform vec2 texel;
      uniform vec4 sampleRect;
      uniform vec3 tint;
      uniform float linked, time, surge;
      varying vec2 vLocal;
      varying vec4 vClip;
      ${noise}
      vec3 tap(vec2 uv, float lod) {
        vec2 screenUV = clamp(uv, 0.5 * texel, 1.0 - 0.5 * texel);
        return textureLod(image, screenUV * sampleRect.xy + sampleRect.zw, lod).rgb;
      }
      vec4 weigh(vec3 c) {
        float w = 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)));
        return vec4(c * w, w);
      }
      void main() {
        float g;
        ellipseDistance(vLocal, g);
        vec2 q = vLocal / AXES;
        float a = atan(q.y, q.x);
        float band = smoothstep(0.84, 1.0, g); // outer ~16 %
        float n1 = band > 0.0 ? rimNoise(a - time * 0.35, 7.0 + g * 5.0, vec2(time * 0.4, 0.0)) : 0.0;
        float n2 = band > 0.0 ? rimNoise(a + time * 0.5, 11.0 + g * 9.0, vec2(3.7, time * 0.6)) : 0.0;
        vec2 screen = vClip.xy / vClip.w * 0.5 + 0.5;
        vec3 closed = vec3(0.009, 0.015, 0.022) + tint * (0.035 + 0.12 * smoothstep(0.72, 1.0, g) + 0.05 * band * n1);
        vec3 view = closed;
        if (linked > 0.0) {
          // wall metres -> screen uv, affine per pixel
          vec2 lx = dFdx(vLocal), ly = dFdy(vLocal);
          vec2 sx = dFdx(screen), sy = dFdy(screen);
          // Inside the band all five taps coincide at LOD zero. Evaluate
          // derivatives before branching so the edge stays well-defined.
          if (band == 0.0) {
            view = mix(closed, tap(screen, 0.0), linked);
          } else {
            float det = lx.x * ly.y - lx.y * ly.x;
            mat2 toScreen = abs(det) > 1e-14
              ? mat2(sx, sy) * (mat2(ly.y, -lx.y, -ly.x, lx.x) / det)
              : mat2(0.0);
            vec2 radial = normalize(vLocal / (AXES * AXES) + 1e-6);
            vec2 tangent = vec2(-radial.y, radial.x);
            float b2 = band * band;
            vec2 bend = (radial * (n1 - 0.5) + tangent * (n2 - 0.5)) * b2 * (0.014 + 0.015 * surge);
            // Formation heat haze: a ripple running out through the edge band while the ring moves.
            bend += radial * sin(g * 60.0 - time * 34.0) * surge * b2 * 0.008;
            vec2 base = screen + clamp(toScreen * bend, -0.02, 0.02);
            // Blur: the target is mipmapped, so a few taps at a raised LOD give a smooth
            // falloff without the ghost copies a sparse kernel leaves at close range.
            float blur = b2 * 0.03; // metres at the very edge
            vec2 rOff = clamp(toScreen * (radial * blur), -0.02, 0.02);
            vec2 tOff = clamp(toScreen * (tangent * blur), -0.02, 0.02);
            float lod = clamp(log2(1.0 + length(rOff / texel) * 0.6), 0.0, 4.0);
            float lodEdge = max(lod - 1.0, 0.0);
            // Luma-weighted average: HDR highlights (light panels) must not smear into the rim.
            vec3 outer = tap(base + 0.5 * rOff, lodEdge), inner = tap(base - 0.5 * rOff, lodEdge);
            vec4 acc = weigh(tap(base, lod)) + weigh(outer) + weigh(inner);
            #if TAPS > 3
              acc += weigh(tap(base + 0.5 * tOff, lodEdge)) + weigh(tap(base - 0.5 * tOff, lodEdge));
            #endif
            vec3 sum = acc.rgb / acc.a;
            float chroma = smoothstep(0.93, 1.0, g) * 0.55;
            sum.r = mix(sum.r, outer.r, chroma);
            sum.b = mix(sum.b, inner.b, chroma);
            view = mix(closed, sum, linked);
          }
        }
        float energy = band * band * band * (0.1 + 0.8 * n1 * n2) + surge * 0.5 * band;
        gl_FragColor = vec4(view + tint * energy, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// Near cap: with the eye within a few centimetres of the opening, the camera's near plane
// slices the face and would expose the wall behind it. This full-screen quad sits on the
// near plane and shows the live view wherever the eye ray meets the opening closer than
// ~1.5x near; elsewhere it discards and the face draws as usual.
export function createCapMaterial(texture) {
  return new THREE.ShaderMaterial({
    name: 'portal.cap',
    uniforms: {
      image: { value: texture },
      texel: { value: new THREE.Vector2(1, 1) },
      inverseViewProjection: { value: new THREE.Matrix4() },
      center: { value: new THREE.Vector3() },
      right: { value: new THREE.Vector3(1, 0, 0) },
      up: { value: new THREE.Vector3(0, 1, 0) },
      normal: { value: new THREE.Vector3(0, 0, 1) },
      open: { value: 1 },
      reach: { value: 0.04 },
    },
    vertexShader: /* glsl */`
      varying vec2 vNdc;
      void main() {
        vNdc = position.xy;
        gl_Position = vec4(position.xy, -0.999999, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      ${glslAxes}
      uniform sampler2D image;
      uniform vec2 texel;
      uniform mat4 inverseViewProjection;
      uniform vec3 center, right, up, normal;
      uniform float open, reach;
      varying vec2 vNdc;
      void main() {
        vec4 far = inverseViewProjection * vec4(vNdc, 1.0, 1.0);
        vec3 dir = normalize(far.xyz / far.w - cameraPosition);
        float facing = dot(dir, normal);
        if (facing >= 0.0) discard;
        float t = dot(center - cameraPosition, normal) / facing;
        if (t <= 0.0 || t > reach) discard;
        vec3 hit = cameraPosition + dir * t - center;
        if (length(vec2(dot(hit, right), dot(hit, up)) / (AXES * open)) > 1.0) discard;
        vec2 uv = clamp(vNdc * 0.5 + 0.5, 0.5 * texel, 1.0 - 0.5 * texel);
        gl_FragColor = vec4(textureLod(image, uv, 0.0).rgb, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// Rim: the opening's edge as a hot energy ring (thin core, layered bloom-like falloff, radial
// motion blur while it moves, chromatic fringe outside), circulating noise bands, a tick ring,
// filament arcs (high quality), the replacement shock ring, the formation wall wash and the
// collapse fill. Additive, on the wall. The mesh is never scaled: `open` places the edge, so
// glow widths stay in wall metres while the opening grows from a point.
export function createRimMaterial(color, low, seed) {
  return new THREE.ShaderMaterial({
    name: 'portal.rim',
    defines: low ? {} : { HIGH: 1 },
    uniforms: {
      tint: { value: new THREE.Color(color) },
      time: { value: 0 },
      seed: { value: seed },
      intensity: { value: 1 },
      open: { value: 1 }, // edge scale (0..~1.07)
      speed: { value: 0 }, // d(open)/dt, per second; negative while collapsing
      surge: { value: 0 },
      flash: { value: 0 },
      wash: { value: 0 },
      burst: { value: 1 }, // shock ring progress, 1 = done
      shock: { value: 0 }, // shock ring distance past the edge, metres
      shockSpeed: { value: 0 }, // metres per second
      fill: { value: 0 },
    },
    vertexShader: localVertex,
    fragmentShader: /* glsl */`
      ${glslAxes}
      #define TAU 6.28318531
      uniform vec3 tint;
      uniform float time, seed, intensity, open, speed, surge, flash, wash, burst, shock, shockSpeed, fill;
      varying vec2 vLocal;
      varying vec4 vClip;
      ${noise}
      float line(float d, float center, float halfWidth, float aa) {
        return 1.0 - smoothstep(halfWidth, halfWidth + aa, abs(d - center));
      }
      // Core and near glow of a ring at signed distance x (+ = direction of travel), with the
      // band [-smear, 0] behind the leading edge smeared (energy-conserving) like a shutter.
      vec2 ringCore(float x, float smear, float aa) {
        float d0 = x >= 0.0 ? x : max(-x - smear, 0.0);
        float behind = x < 0.0 ? clamp(-x / max(smear, 1e-4), 0.0, 1.0) : 0.0;
        float fade = pow(1.0 - behind, 1.5); // the trail thins to nothing at the band's end
        float w = 0.0032 + aa;
        // Energy-conserving: a smeared ring spreads the same light over a wider band.
        float restCore = w / (w + 0.6 * smear), restNear = 0.024 / (0.024 + smear);
        return vec2(exp(-d0 * d0 / (w * w)) * restCore, exp(-d0 / 0.012) * restNear) * fade;
      }
      // Full ring colour: thin hot core, layered falloff, chromatic fringe on the outer side.
      vec3 energyRing(float x, float v, float aa, vec3 hot, float shimmer, float energy) {
        float smear = min(abs(v) * 0.028, 0.16); // ~1.7 frames of shutter at 60 Hz
        float s = v >= 0.0 ? 1.0 : -1.0;
        float ahead = x * s;
        vec2 g = ringCore(ahead, smear, aa);
        float d0 = ahead >= 0.0 ? ahead : max(-ahead - smear, 0.0);
        // The wide bloom belongs to moving or freshly charged rings; at rest it stays modest.
        float wide = (0.16 * exp(-d0 / 0.04) + 0.06 * exp(-d0 / 0.11)) * (0.05 / (0.05 + smear)) * mix(0.3, 1.0, energy);
        #ifdef HIGH
          float fringe = 0.0035 + smear * 0.15; // red reaches further out, blue sits inside
          vec2 gr = ringCore((x - fringe) * s, smear, aa);
          vec2 gb = ringCore((x + fringe) * s, smear, aa);
          vec3 core = hot * vec3(gr.x, g.x, gb.x);
          vec3 near = tint * vec3(gr.y, g.y, gb.y);
        #else
          vec3 core = hot * g.x;
          vec3 near = tint * g.y;
        #endif
        return core * 1.1 + (near * 0.35 + tint * wide) * shimmer;
      }
      void main() {
        float o = max(open, 1e-3);
        vec2 q = vLocal / (AXES * o);
        float gq;
        float d = ellipseDistance(vLocal / o, gq) * o; // metres from the current edge, + outside
        // Early out: nothing reaches past this distance (the mesh spans ~0.7 m past the edge).
        float reach = 0.3 + min(abs(speed) * 0.04, 0.16) + 0.5 * wash + (burst < 1.0 ? shock + 0.2 : 0.0);
        if (d > reach || (d < -0.14 && fill < 0.01)) discard;
        float aa = max(fwidth(d), 1e-5);
        float a = atan(q.y, q.x);
        float outside = step(0.0, d);
        float moving = clamp(abs(speed) * 0.15 + (burst < 1.0 ? 1.0 - burst : 0.0), 0.0, 1.0);
        vec3 hot = mix(tint, vec3(1.0), 0.6);

        // Heat-haze stand-in: the glow ripples and the ring wobbles while energy is moving.
        float shimmer = 1.0;
        float wobble = 0.0;
        #ifdef HIGH
          float hz = rimNoise(a + seed, 22.0, vec2(d * 70.0 - time * 26.0, seed * 7.0));
          shimmer = 1.0 + moving * 0.9 * (hz - 0.5);
          wobble = moving * (rimNoise(a - time * 2.0, 9.0, vec2(time * 5.0, seed)) - 0.5) * 0.008;
        #endif

        // Edge ring; its speed in metres follows the local radius of the ellipse.
        float edgeSpeed = speed * length(vLocal) / max(gq, 1e-3) / o;
        float energy = clamp(moving + flash + surge, 0.0, 1.0);
        vec3 col = energyRing(d - 0.002 + wobble, edgeSpeed, aa, hot, shimmer, energy) * (1.0 + 1.3 * flash);

        float f1 = rimNoise(a - time * 1.1 - seed, 6.0 + d * 30.0, vec2(seed * 3.0, 0.0));
        float f2 = rimNoise(a + time * 0.7 + seed, 13.0 + d * 55.0, vec2(5.1, seed));
        float bands = smoothstep(0.42, 0.95, 0.62 * f1 + 0.5 * f2) * exp(-pow((d - 0.014) / 0.024, 2.0));
        float halo = outside * exp(-d / 0.05) * 0.18 + (1.0 - outside) * exp(d / 0.014) * 0.16;
        float ticks = line(d, -0.028, 0.0025, aa) * step(0.8, fract(a * 72.0 / TAU + time * 0.035));
        float inner = fill * (1.0 - outside) * (0.25 + 0.75 * exp(d / 0.12));
        // Formation wash: a soft bloom on the wall that settles; a little spills over the face.
        float washGlow = wash * (outside * (0.07 * exp(-d / 0.08) + 0.045 * exp(-d / 0.2))
                               + (1.0 - outside) * 0.06 * exp(d / 0.05)) * shimmer;
        col += tint * (bands * 0.85 * (1.0 + flash) + halo + ticks * 0.18 + inner * 0.35 + washGlow);

        if (burst < 1.0) {
          float k = 1.0 - burst;
          col += energyRing(d - shock + wobble, shockSpeed, aa, hot, shimmer, 1.0) * k * sqrt(k) * 1.1;
        }

        #ifdef HIGH
          float fil = 0.0;
          for (int k = 0; k < 3; k++) {
            float fk = float(k);
            float dir = mod(fk, 2.0) * 2.0 - 1.0;
            float center = time * (0.55 + 0.3 * fk) * dir + seed * TAU + fk * 2.1;
            float da = abs(mod(a - center + 3.14159265, TAU) - 3.14159265);
            float win = 1.0 - smoothstep(0.08, 0.3, da);
            if (win <= 0.0) continue;
            float step24 = floor(time * 24.0 + fk * 7.0);
            float y = (rimNoise(a, 18.0, vec2(step24 * 1.7, fk * 9.0)) - 0.5) * 0.055 + 0.01;
            fil += line(d, y, 0.0012, aa) * win * (0.55 + 0.45 * hash12(vec2(step24, fk)));
          }
          col += hot * fil * 0.9;
        #endif

        // Fade everything before the mesh boundary so no edge of the quad ever shows.
        col *= 1.0 - smoothstep(0.75, 1.0, length(vLocal / AXES) / 1.7);
        col *= intensity * (0.93 + 0.07 * sin(time * 1.7 + seed * 4.0)) * (1.0 + 0.7 * surge);
        if (col.r + col.g + col.b < 0.002) discard;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: true,
    depthWrite: false,
  });
}

// Motes leaving the rim. Fixed count; position is a pure function of seed and time.
export function createSparkGeometry(count) {
  const geometry = new THREE.BufferGeometry();
  const rnd = new Float32Array(count * 4);
  let s = 0x9e3779b9;
  const next = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < rnd.length; i++) rnd[i] = next();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('rnd', new THREE.BufferAttribute(rnd, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2.2);
  return geometry;
}

export function createSparkMaterial(color) {
  return new THREE.ShaderMaterial({
    name: 'portal.sparks',
    uniforms: {
      tint: { value: new THREE.Color(color) },
      time: { value: 0 },
      intensity: { value: 1 },
      burst: { value: 1 },
      viewportHeight: { value: 1 },
    },
    vertexShader: /* glsl */`
      ${glslAxes}
      #define TAU 6.28318531
      attribute vec4 rnd;
      uniform float time, burst, viewportHeight;
      varying float vAlpha;
      void main() {
        float life = 0.9 + 1.1 * rnd.y;
        float age = mod(time + rnd.x * 7.0 * life, life);
        float u = age / life;
        float a = rnd.z * TAU + time * 0.12;
        vec2 dir = vec2(cos(a), sin(a));
        vec2 rim = AXES * dir;
        vec2 out2 = normalize(rim / (AXES * AXES));
        vec2 tangent = vec2(-out2.y, out2.x);
        float kick = 1.0 + (burst < 1.0 ? 3.0 * (1.0 - burst) : 0.0);
        float speed = (0.04 + 0.12 * rnd.w) * kick;
        vec3 p = vec3(rim + out2 * (0.006 + speed * age) + tangent * (rnd.w - 0.5) * 0.18 * age,
                      0.012 + (0.05 + 0.22 * rnd.y) * age * kick);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float size = 0.011 + 0.012 * rnd.w; // metres
        gl_PointSize = clamp(size * projectionMatrix[1][1] * 0.5 * viewportHeight / max(-mv.z, 1e-3), 0.0, 18.0);
        vAlpha = sin(3.14159 * u) * (1.0 - u) * (0.5 + 0.5 * step(0.35, rnd.x));
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 tint;
      uniform float intensity;
      varying float vAlpha;
      void main() {
        vec2 c = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(c, c);
        if (r2 > 1.0) discard;
        float glow = exp(-r2 * 5.0);
        gl_FragColor = vec4(mix(tint, vec3(1.0), 0.45 * glow) * glow * vAlpha * intensity * 1.6, 1.0);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: true,
    depthWrite: false,
  });
}
