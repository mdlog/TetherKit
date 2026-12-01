/**
 * The entity body shader (haunting G2.1): the existing silhouette textures used as a mask on a
 * camera-facing plane, brought to life in the fragment shader.
 *
 * - Domain-warped fbm noise distorts the mask, so the edges wisp.
 * - The lower 35% stretches and frays into a tail.
 * - A rim glow comes from the mask's gradient, in the silhouette's own edge colour.
 * - The red and blue channels are sampled about 0.006 UV apart: a slight chromatic fringe.
 * - `uBanish` burns the body away from its edges in UV light (#9b5cff).
 * - `uDissolve` cuts the alpha with noise after the banish.
 *
 * No external art: the masks are drawn on canvases in textures.ts.
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */
import * as THREE from 'three';

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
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
  varying vec2 vUv;

  const vec3 UV_LIGHT = vec3(0.608, 0.361, 1.0); // #9b5cff
  const float FRINGE = 0.006;
  const float TAIL = 0.35;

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
    // 1 at the bottom edge, 0 from 35% up: the tail.
    float tail = smoothstep(TAIL, 0.0, uv.y);

    // Domain warp: noise of noise, stronger in the tail.
    vec2 q = vec2(fbm(uv * 3.0 + vec2(0.0, t)), fbm(uv * 3.0 + vec2(5.2, -t * 0.8)));
    vec2 r = vec2(fbm(uv * 2.5 + q * 2.0 + vec2(1.7, t * 0.6)), fbm(uv * 2.5 + q * 2.0 + vec2(8.3, -t * 0.4)));
    vec2 suv = uv + (r - 0.5) * (0.04 + tail * 0.14);
    // Stretch the bottom of the silhouette down into the tail, swaying side to side.
    suv.y = mix(suv.y, TAIL - (TAIL - suv.y) * 0.72, tail);
    suv.x += tail * tail * sin(t * 2.3 + uv.y * 9.0) * 0.05;

    vec4 base = texture2D(uMask, suv);
    float aR = texture2D(uMask, suv + vec2(FRINGE, 0.0)).a;
    float aB = texture2D(uMask, suv - vec2(FRINGE, 0.0)).a;
    vec3 color = vec3(texture2D(uMask, suv + vec2(FRINGE, 0.0)).r, base.g, texture2D(uMask, suv - vec2(FRINGE, 0.0)).b);
    // Translucent: the corridor shows through the body; the rim (below) stays bright.
    float alpha = max(base.a, 0.55 * max(aR, aB)) * 0.62;

    // Fray: vertical strands that thin the tail out, drifting downward.
    float strands = fbm(vec2(uv.x * 9.0 + uSeed, uv.y * 2.2 + t * 1.4));
    alpha *= mix(1.0, smoothstep(0.25, 0.75, strands + 0.55 - tail * 0.75), tail);

    // Rim glow from the mask's gradient, in the edge colour the silhouette already has.
    float e = 0.012;
    vec2 grad = vec2(texture2D(uMask, suv + vec2(e, 0.0)).a - texture2D(uMask, suv - vec2(e, 0.0)).a,
                     texture2D(uMask, suv + vec2(0.0, e)).a - texture2D(uMask, suv - vec2(0.0, e)).a);
    float rim = clamp(length(grad) * 3.5, 0.0, 1.0) * (0.55 + 0.45 * uReveal);
    vec3 rimColor = normalize(base.rgb + 0.001) * 1.6;
    color += rimColor * rim;
    alpha = max(alpha, rim * 0.9 * base.a);

    // Banish: burn inward from the edges (low mask alpha), with a glowing UV band at the burn line.
    float burnNoise = fbm(uv * 6.0 + vec2(t * 0.7, -t));
    float depth = base.a + (burnNoise - 0.5) * 0.6;
    float line = uBanish * 0.85;
    float band = smoothstep(line - 0.18, line, depth) * (1.0 - smoothstep(line, line + 0.12, depth));
    alpha *= smoothstep(line - 0.04, line + 0.02, depth);
    float burning = band * step(0.001, uBanish);
    color = mix(color, UV_LIGHT * 3.0, burning);
    // The band glows even where the mask is faint (the edges are where the burn starts),
    // but never where there is no body at all.
    alpha = max(alpha, burning * 0.95 * smoothstep(0.02, 0.15, base.a));

    // Dissolve after the banish: noise eats the alpha.
    float holes = fbm(uv * 5.0 + vec2(uSeed));
    alpha *= smoothstep(uDissolve - 0.06, uDissolve + 0.06, holes * 0.9 + 0.08);

    // Never show the plane's own border: fade the sides and top, and let the tail fade out.
    alpha *= smoothstep(0.0, 0.06, uv.x) * smoothstep(1.0, 0.94, uv.x) * smoothstep(1.0, 0.95, uv.y) * smoothstep(0.0, 0.2, uv.y);

    gl_FragColor = vec4(color * uTint, clamp(alpha, 0.0, 1.0) * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createGhostMaterial(mask: THREE.Texture, tint: THREE.ColorRepresentation, seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMask: { value: mask },
      uTime: { value: 0 },
      uReveal: { value: 0 },
      uBanish: { value: 0 },
      uDissolve: { value: 0 },
      uTint: { value: new THREE.Color(tint) },
      uSeed: { value: seed },
      uOpacity: { value: 0 },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
}
