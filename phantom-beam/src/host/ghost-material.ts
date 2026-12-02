/**
 * The entity body shader: a painted figure (apparitions.ts) on a camera-facing plane, lit only by
 * what is in the corridor (realism R2, 2026-12-02, written in Claude Code outside Kiro; it replaces
 * the glowing silhouettes of haunting G2.1).
 *
 * - Nothing glows. The flashlight lights the painting with the same cone and fall-off three.js
 *   uses for the walls, so the beam reveals only the part of the body it hits; the rest stays in
 *   the dark with the faint corridor ambient.
 * - The body is not quite solid, and thinner while the beam has not found it (`uReveal`).
 * - Hair and cloth stir slowly; the bottom `uTail` of the figure frays and drifts like mist.
 * - `uBanish` burns the body away from the hem up, with a glowing UV (#9b5cff) burn line.
 * - `uDissolve` cuts the alpha with noise after the banish.
 * - Exponential fog, as the scene's, so far entities sink into the dark.
 *
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */
import * as THREE from 'three';

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  varying float vDepth;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vec4 view = viewMatrix * world;
    vDepth = -view.z;
    gl_Position = projectionMatrix * view;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uMask;
  uniform float uTime;
  uniform float uReveal;
  uniform float uBanish;
  uniform float uDissolve;
  uniform vec3 uTint;
  uniform float uSeed;
  uniform float uOpacity;
  uniform float uTail;
  uniform vec3 uSpotPos;
  uniform vec3 uSpotDir;
  uniform vec2 uSpotCos;
  uniform vec3 uSpotColor;
  uniform float uDecay;
  uniform vec3 uAmbient;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying float vDepth;

  const vec3 UV_LIGHT = vec3(0.608, 0.361, 1.0); // #9b5cff
  const float INV_PI = 0.3183098862;
  // The paintings are drawn bright for legibility; real cloth and skin reflect about half that.
  const float ALBEDO = 0.32;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.03 + vec2(17.1, 9.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    float t = uTime * 0.55 + uSeed * 7.31;
    vec2 uv = vUv;
    // 1 at the bottom edge, 0 from uTail up.
    float tail = uTail > 0.0 ? smoothstep(uTail, 0.0, uv.y) : 0.0;

    // A slow stir over the whole body, much stronger where it frays.
    vec2 q = vec2(fbm(uv * 3.0 + vec2(0.0, t * 0.6)), fbm(uv * 3.0 + vec2(5.2, -t * 0.5)));
    vec2 suv = uv + (q - 0.5) * (0.005 + tail * 0.07);
    suv.x += tail * tail * sin(t * 1.7 + uv.y * 9.0) * 0.03;
    vec4 base = texture2D(uMask, suv);

    // The flashlight: cone, distance fall-off and a Lambert surface, as three.js lights the walls.
    vec3 toFrag = vWorld - uSpotPos;
    float dist = max(length(toFrag), 0.001);
    float cone = smoothstep(uSpotCos.x, uSpotCos.y, dot(toFrag / dist, uSpotDir));
    vec3 irradiance = uSpotColor * cone / max(pow(dist, uDecay), 0.01);
    vec3 color = base.rgb * ALBEDO * (irradiance * INV_PI + uAmbient);

    float alpha = base.a;
    // The hem thins into drifting strands.
    float strands = fbm(vec2(uv.x * 9.0 + uSeed, uv.y * 2.2 + t * 1.4));
    alpha *= mix(1.0, smoothstep(0.25, 0.75, strands + 0.55 - tail * 0.75), tail);
    // Not quite solid; thinner still until the beam has found it.
    alpha *= mix(0.3, 0.95, uReveal);

    // Banish: burns away from the hem up; the burn line glows UV.
    float burnNoise = fbm(uv * 7.0 + vec2(t * 0.7, -t));
    float depth = uv.y * 0.75 + burnNoise * 0.5;
    float line = uBanish * 1.3;
    alpha *= smoothstep(line - 0.02, line + 0.03, depth);
    float burning = smoothstep(line + 0.1, line, depth) * step(line - 0.02, depth) * step(0.001, uBanish);
    color = mix(color, UV_LIGHT * 3.0, burning);
    alpha = max(alpha, burning * 0.95 * step(0.05, base.a));

    // Dissolve after the banish: noise eats the alpha.
    float holes = fbm(uv * 5.0 + vec2(uSeed));
    alpha *= smoothstep(uDissolve - 0.06, uDissolve + 0.06, holes * 0.9 + 0.08);

    float fog = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);
    color = mix(color * uTint, uFogColor, fog);

    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0) * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** The light a ghost body is drawn under, shared by every body and updated once a frame. */
export interface GhostLighting {
  uSpotPos: { value: THREE.Vector3 };
  uSpotDir: { value: THREE.Vector3 };
  uSpotCos: { value: THREE.Vector2 };
  uSpotColor: { value: THREE.Color };
  uDecay: { value: number };
  uAmbient: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uFogDensity: { value: number };
}

export function createGhostLighting(): GhostLighting {
  return {
    uSpotPos: { value: new THREE.Vector3() },
    uSpotDir: { value: new THREE.Vector3(0, 0, -1) },
    uSpotCos: { value: new THREE.Vector2(0.95, 0.98) },
    uSpotColor: { value: new THREE.Color() },
    uDecay: { value: 1.6 },
    uAmbient: { value: new THREE.Color() },
    uFogColor: { value: new THREE.Color() },
    uFogDensity: { value: 0.055 },
  };
}

export function createGhostMaterial(mask: THREE.Texture, lighting: GhostLighting, seed: number, tail: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMask: { value: mask },
      uTime: { value: 0 },
      uReveal: { value: 0 },
      uBanish: { value: 0 },
      uDissolve: { value: 0 },
      uTint: { value: new THREE.Color(0xffffff) },
      uSeed: { value: seed },
      uOpacity: { value: 0 },
      uTail: { value: tail },
      // Shared objects: every body sees the same light.
      ...lighting,
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
}
