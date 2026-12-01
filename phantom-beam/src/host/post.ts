/**
 * The desktop's film look (haunting G2.3): bloom on the beam, candles, door glow and entities,
 * then film grain, a vignette and a slight chromatic aberration. As sanity falls, the aberration
 * grows and the colour drains. Only at quality level 3 (see quality.ts).
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

export interface PostChain {
  /** `fear` is 0 (calm) to 1 (no sanity left); `t` is the time in seconds, for the grain. */
  render(fear: number, t: number): void;
  setSize(w: number, h: number): void;
  dispose(): void;
}

const FILM = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uGrain: { value: 0.035 },
    uVignette: { value: 0.85 },
    uAberration: { value: 0.0015 },
    uDesat: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uAberration;
    uniform float uDesat;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 fromCentre = vUv - 0.5;
      float d = length(fromCentre);
      // Radial aberration: none in the middle, most at the corners.
      vec2 shift = fromCentre * uAberration * (0.5 + 2.0 * d);
      vec4 centre = texture2D(tDiffuse, vUv);
      vec3 color = vec3(texture2D(tDiffuse, vUv + shift).r, centre.g, texture2D(tDiffuse, vUv - shift).b);

      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      color = mix(color, vec3(luma), uDesat);

      color *= 1.0 - uVignette * smoothstep(0.35, 0.95, d);

      // Grain: fine, small, and stronger in the light than in the dark (as film is).
      float grain = hash(vUv * 1024.0 + fract(uTime * 7.31) * 113.0) - 0.5;
      color += grain * uGrain * (0.35 + luma);

      gl_FragColor = vec4(max(color, 0.0), centre.a);
    }
  `,
};

export function createPostChain(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): PostChain {
  const size = renderer.getSize(new THREE.Vector2());
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(size.clone(), 0.85, 0.55, 0.72);
  composer.addPass(bloom);
  const film = new ShaderPass(FILM);
  composer.addPass(film);
  const output = new OutputPass();
  composer.addPass(output);

  return {
    render(fear, t) {
      const f = Number.isFinite(fear) ? Math.max(0, Math.min(1, fear)) : 0;
      film.uniforms.uTime!.value = t;
      film.uniforms.uAberration!.value = 0.0015 + f * 0.004;
      film.uniforms.uDesat!.value = f * 0.45;
      composer.render();
    },
    setSize(w, h) {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(w, h);
    },
    dispose() {
      bloom.dispose();
      film.dispose();
      output.dispose();
      composer.dispose();
    },
  };
}
