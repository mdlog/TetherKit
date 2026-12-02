/**
 * The entities as true volumetric 3D figures. This replaces the painted
 * billboards (apparitions.ts + ghost-material.ts): each ghost is a parametric
 * body with a real head, hair and limbs, so it shows parallax and volume as the
 * camera moves instead of a flat plane that always faces the lens.
 *
 * The theme rules stay exactly as the corridor expects them:
 * - Nothing glows on its own. The flashlight lights the figure with the same
 *   cone, distance fall-off and Lambert response the walls get, so the beam
 *   reveals only what it hits; the rest stays in the dark with the faint
 *   corridor ambient. Faces are painted in the shader, so they only appear
 *   where the light falls.
 * - The body is not quite solid, and thinner while the beam has not found it.
 * - Cloth and hair stir slowly; the hem frays and drifts like mist.
 * - UV Surge burns the body away from the hem up, with a glowing UV (#9b5cff)
 *   burn line, then noise dissolves what is left.
 * - Exponential fog, as the scene's, so far entities sink into the dark.
 *
 * No external art: every mesh is generated here from profiles, spheres and
 * tapered limbs, and every detail (folds, ribs, grime, faces) is procedural.
 *
 * - Wraith: a pale woman in a torn gown, long black hair curtaining her face,
 *   one eye showing through, fingers too long. She floats; the hem frays.
 * - Mimic: something too tall and thin, a hunched hump for shoulders, its head
 *   hanging in front of its chest, arms reaching past its knees. It stands.
 * - Matron: a widow in a black mourning bell dress and bonnet, her pale face
 *   dimmed behind a lace veil, hands clasped at her waist.
 */
import * as THREE from 'three';
import type { GhostLighting } from './ghost-material';
import type { GhostKind } from './game/types';

export interface GhostDims {
  /** Footprint of the figure in the corridor, in metres. */
  width: number;
  height: number;
  /** Where the entity's position sits, as a fraction of the height from the top. */
  anchor: number;
  /** Where the body rolls when it twitches, as a fraction of the height from the top. */
  pivot: number;
  /** How much of the bottom (fraction of the height) drifts like mist. */
  tail: number;
}

/** Same staging as the old painted figures, so the game rules need no changes. */
export const GHOST_DIMS: Record<GhostKind, GhostDims> = {
  wraith: { width: 1.25, height: 2.0, anchor: 0.15, pivot: 0.55, tail: 0.22 },
  mimic: { width: 1.625, height: 2.6, anchor: 0.48, pivot: 0.98, tail: 0 },
  matron: { width: 1.625, height: 2.6, anchor: 0.27, pivot: 0.85, tail: 0.1 },
};

/** Per-vertex material zones (the `aZone` attribute): what each mesh is made of. */
const ZONE_CLOTH = 0;
const ZONE_SKIN = 1;
const ZONE_HAIR = 2;
const ZONE_VEIL = 3;
const ZONE_DARK = 4;

const KIND_INDEX: Record<GhostKind, number> = { wraith: 0, mimic: 1, matron: 2 };

/** One ring of a body profile: absolute height (m), x radius (m), z radius (m). */
type ProfileKey = readonly [number, number, number];

/** Radius at height `y`, eased smoothly between the keys. */
function profileAt(keys: readonly ProfileKey[], y: number): [number, number] {
  const first = keys[0]!;
  if (y <= first[0]) return [first[1], first[2]];
  const last = keys[keys.length - 1]!;
  if (y >= last[0]) return [last[1], last[2]];
  let i = 1;
  while (keys[i]![0] < y) i++;
  const a = keys[i - 1]!;
  const b = keys[i]!;
  const t = (y - a[0]) / (b[0] - a[0]);
  const e = t * t * (3 - 2 * t);
  return [a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e];
}

/**
 * An elliptical body of revolution between heights `y0` and `y1`, with the
 * seam welded (shared ring vertices) so the shading has no visible split.
 * Angle 0 faces +Z, the direction the figure turns toward the player.
 */
function lathe(keys: readonly ProfileKey[], y0: number, y1: number, radial: number, rows: number): THREE.BufferGeometry {
  const positions: number[] = [];
  for (let r = 0; r <= rows; r++) {
    const y = y0 + ((y1 - y0) * r) / rows;
    const [rx, rz] = profileAt(keys, y);
    for (let c = 0; c < radial; c++) {
      const a = (c / radial) * Math.PI * 2;
      positions.push(rx * Math.sin(a), y, rz * Math.cos(a));
    }
  }
  const index: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < radial; c++) {
      const n = (c + 1) % radial;
      const a = r * radial + c;
      const b = r * radial + n;
      const d = (r + 1) * radial + c;
      const e = (r + 1) * radial + n;
      index.push(a, b, e, a, e, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** Tags every vertex with its height fraction (`aH`) and material zone (`aZone`). */
function tag(geo: THREE.BufferGeometry, height: number, zone: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const count = pos.count;
  const hs = new Float32Array(count);
  const zs = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    hs[i] = THREE.MathUtils.clamp(pos.getY(i) / height, 0, 1);
    zs[i] = zone;
  }
  geo.setAttribute('aH', new THREE.BufferAttribute(hs, 1));
  geo.setAttribute('aZone', new THREE.BufferAttribute(zs, 1));
  return geo;
}

/** A tapered limb (arm, leg, curtain of hair) from one joint to the next. */
function limb(from: readonly [number, number, number], to: readonly [number, number, number], rFrom: number, rTo: number): THREE.CylinderGeometry {
  const a = new THREE.Vector3(from[0], from[1], from[2]);
  const b = new THREE.Vector3(to[0], to[1], to[2]);
  const dir = b.clone().sub(a);
  const geo = new THREE.CylinderGeometry(rTo, rFrom, dir.length(), 14, 1);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  const mid = a.add(b).multiplyScalar(0.5);
  geo.translate(mid.x, mid.y, mid.z);
  return geo;
}

/** A scaled sphere already placed in figure space (heads, hands, knobs). */
function ball(r: number, sx: number, sy: number, sz: number, x: number, y: number, z: number): THREE.SphereGeometry {
  const geo = new THREE.SphereGeometry(r, 24, 18);
  geo.scale(sx, sy, sz);
  geo.translate(x, y, z);
  return geo;
}

// ---- the Wraith ------------------------------------------------------------
// A 2 m floating woman: flared gown, narrow waist, sloped shoulders, a small
// head under the crown. The face and the hair over it are painted in the
// shader; two curtains hang past her shoulders.

const WRAITH_KEYS: readonly ProfileKey[] = [
  [0.0, 0.3, 0.2],
  [0.12, 0.295, 0.195],
  [0.3, 0.265, 0.175],
  [0.6, 0.22, 0.15],
  [0.9, 0.16, 0.12],
  [1.06, 0.15, 0.115],
  [1.24, 0.165, 0.125],
  [1.38, 0.18, 0.135],
  [1.46, 0.15, 0.12],
  [1.52, 0.07, 0.065],
  [1.58, 0.055, 0.055],
  [1.64, 0.075, 0.085],
  [1.71, 0.088, 0.095],
  [1.78, 0.078, 0.088],
  [1.84, 0.045, 0.052],
  [1.88, 0.001, 0.001],
];

function buildWraith(h: number): THREE.BufferGeometry[] {
  const parts: Array<[THREE.BufferGeometry, number]> = [
    [lathe(WRAITH_KEYS, 0, 1.88, 48, 80), ZONE_CLOTH],
    [limb([0.075, 1.8, 0.02], [0.1, 1.15, 0.1], 0.05, 0.028), ZONE_HAIR],
    [limb([-0.075, 1.8, 0.02], [-0.1, 1.15, 0.1], 0.05, 0.028), ZONE_HAIR],
    [limb([0.16, 1.4, 0.01], [0.225, 1.02, 0.03], 0.055, 0.042), ZONE_CLOTH],
    [limb([-0.16, 1.4, 0.01], [-0.225, 1.02, 0.03], 0.055, 0.042), ZONE_CLOTH],
    [limb([0.225, 1.02, 0.03], [0.245, 0.82, 0.04], 0.03, 0.022), ZONE_SKIN],
    [limb([-0.225, 1.02, 0.03], [-0.245, 0.82, 0.04], 0.03, 0.022), ZONE_SKIN],
    [ball(0.03, 0.9, 2.2, 1.0, 0.248, 0.72, 0.045), ZONE_SKIN],
    [ball(0.03, 0.9, 2.2, 1.0, -0.248, 0.72, 0.045), ZONE_SKIN],
  ];
  return parts.map(([geo, zone]) => tag(geo, h, zone));
}

// ---- the Mimic -------------------------------------------------------------
// Too tall and too thin, standing on the floor: a narrow ribcage over long
// legs, a hump for shoulders, its head hanging in front of its chest with a
// tilt, arms reaching past its knees. The ribcage bands are painted in the
// shader; the rag around its pelvis is a dark open cone.

const MIMIC_KEYS: readonly ProfileKey[] = [
  [1.02, 0.105, 0.085],
  [1.15, 0.115, 0.09],
  [1.3, 0.095, 0.075],
  [1.45, 0.08, 0.065],
  [1.6, 0.095, 0.075],
  [1.75, 0.115, 0.09],
  [1.9, 0.13, 0.1],
  [2.02, 0.155, 0.115],
  [2.1, 0.15, 0.115],
  [2.16, 0.1, 0.09],
  [2.2, 0.02, 0.02],
  [2.22, 0.001, 0.001],
];

function buildMimic(h: number): THREE.BufferGeometry[] {
  const head = new THREE.SphereGeometry(0.105, 24, 18);
  head.scale(1.0, 1.3, 1.1);
  head.rotateZ(0.22);
  head.translate(0.02, 1.8, 0.21);
  const rag = new THREE.CylinderGeometry(0.155, 0.215, 0.34, 24, 1, true);
  rag.translate(0, 1.12, 0);
  const parts: Array<[THREE.BufferGeometry, number]> = [
    [lathe(MIMIC_KEYS, 1.02, 2.22, 32, 44), ZONE_SKIN],
    [ball(0.15, 1.35, 0.75, 1.05, 0, 2.08, -0.04), ZONE_SKIN],
    [head, ZONE_SKIN],
    [limb([0.01, 1.95, 0.1], [0.02, 1.88, 0.17], 0.05, 0.055), ZONE_SKIN],
    // Left arm, the elbow bent the wrong way; right arm hanging straight.
    [limb([-0.2, 2.02, 0.03], [-0.27, 1.55, 0.05], 0.045, 0.035), ZONE_SKIN],
    [limb([-0.27, 1.55, 0.05], [-0.235, 1.02, 0.07], 0.035, 0.026), ZONE_SKIN],
    [ball(0.032, 0.85, 2.4, 0.9, -0.23, 0.88, 0.075), ZONE_SKIN],
    [limb([0.2, 2.02, 0.03], [0.3, 1.6, 0.02], 0.045, 0.035), ZONE_SKIN],
    [limb([0.3, 1.6, 0.02], [0.26, 1.05, 0.08], 0.035, 0.026), ZONE_SKIN],
    [ball(0.032, 0.85, 2.4, 0.9, 0.26, 0.91, 0.085), ZONE_SKIN],
    // Long thin legs, knees bent outward, feet turned out.
    [limb([-0.085, 1.1, 0], [-0.115, 0.62, 0.02], 0.062, 0.045), ZONE_SKIN],
    [limb([-0.115, 0.62, 0.02], [-0.125, 0.06, 0.03], 0.045, 0.03), ZONE_SKIN],
    [ball(0.052, 1, 1, 1, -0.115, 0.62, 0.02), ZONE_SKIN],
    [ball(0.035, 0.9, 0.7, 2.0, -0.125, 0.035, 0.1), ZONE_SKIN],
    [limb([0.085, 1.1, 0], [0.115, 0.62, 0.02], 0.062, 0.045), ZONE_SKIN],
    [limb([0.115, 0.62, 0.02], [0.125, 0.06, 0.03], 0.045, 0.03), ZONE_SKIN],
    [ball(0.052, 1, 1, 1, 0.115, 0.62, 0.02), ZONE_SKIN],
    [ball(0.035, 0.9, 0.7, 2.0, 0.125, 0.035, 0.1), ZONE_SKIN],
    [rag, ZONE_DARK],
  ];
  return parts.map(([geo, zone]) => tag(geo, h, zone));
}

// ---- the Matron ------------------------------------------------------------
// A 2.4 m widow gliding just above the floor: a bell of black crape, puffed
// sleeves meeting at clasped hands, a pale face framed by a bonnet and dimmed
// behind a sheer veil cone.

const MATRON_KEYS: readonly ProfileKey[] = [
  [0.0, 0.415, 0.295],
  [0.1, 0.4, 0.285],
  [0.3, 0.36, 0.255],
  [0.6, 0.31, 0.22],
  [0.9, 0.255, 0.185],
  [1.15, 0.215, 0.16],
  [1.3, 0.205, 0.155],
  [1.5, 0.22, 0.165],
  [1.68, 0.235, 0.175],
  [1.82, 0.22, 0.165],
  [1.9, 0.12, 0.11],
  [1.96, 0.075, 0.07],
  [2.02, 0.07, 0.065],
  [2.06, 0.02, 0.02],
  [2.08, 0.001, 0.001],
];

function buildMatron(h: number): THREE.BufferGeometry[] {
  const veil = new THREE.CylinderGeometry(0.105, 0.175, 0.42, 24, 1, true);
  veil.translate(0, 1.98, 0.035);
  const parts: Array<[THREE.BufferGeometry, number]> = [
    [lathe(MATRON_KEYS, 0, 2.08, 48, 72), ZONE_CLOTH],
    [ball(0.095, 0.92, 1.15, 1.0, 0, 2.2, 0.015), ZONE_SKIN],
    [ball(0.125, 1.02, 1.12, 1.02, 0, 2.225, -0.055), ZONE_DARK],
    [veil, ZONE_VEIL],
    [limb([0.2, 1.8, 0.03], [0.1, 1.32, 0.12], 0.085, 0.055), ZONE_CLOTH],
    [limb([-0.2, 1.8, 0.03], [-0.1, 1.32, 0.12], 0.085, 0.055), ZONE_CLOTH],
    [ball(0.05, 1.3, 0.8, 0.9, 0, 1.3, 0.16), ZONE_SKIN],
  ];
  return parts.map(([geo, zone]) => tag(geo, h, zone));
}

function buildGeometries(kind: GhostKind, height: number): THREE.BufferGeometry[] {
  if (kind === 'wraith') return buildWraith(height);
  if (kind === 'mimic') return buildMimic(height);
  return buildMatron(height);
}

// ---- the ghost shader ------------------------------------------------------

const VERTEX = /* glsl */ `
  attribute float aH;
  attribute float aZone;
  uniform float uTime;
  uniform float uSeed;
  uniform float uTail;
  uniform float uBanish;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vNormalO;
  varying vec3 vLocal;
  varying float vDepth;
  varying float vH;
  varying float vZone;
  void main() {
    vH = aH;
    vZone = aZone;
    vLocal = position;
    vNormalO = normal;
    vec3 p = position;
    float t = uTime * 0.55 + uSeed * 7.31;
    // 1 at the hem, 0 from uTail up.
    float hem = uTail > 0.0 ? (1.0 - smoothstep(0.0, uTail, aH)) : 0.0;
    // Cloth stir and breathing over the whole body, much stronger at the hem.
    float wob = sin(t * 1.3 + p.y * 2.2 + uSeed * 3.0) * 0.5 + sin(t * 2.1 + p.x * 3.1 - p.z * 2.0) * 0.5;
    p += normal * wob * (0.004 + hem * 0.028);
    // The hem drifts like mist.
    p.x += hem * hem * sin(t * 1.7 + p.y * 6.0) * 0.035;
    p.z += hem * hem * cos(t * 1.3 + p.y * 5.0 + 1.7) * 0.030;
    // While the surge burns it, it shudders instead of stirring.
    p += normal * sin(uTime * 40.0 + p.y * 30.0) * 0.008 * uBanish;
    vec4 world = modelMatrix * vec4(p, 1.0);
    vWorld = world.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 view = viewMatrix * world;
    vDepth = -view.z;
    gl_Position = projectionMatrix * view;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uReveal;
  uniform float uBanish;
  uniform float uDissolve;
  uniform vec3 uTint;
  uniform float uSeed;
  uniform float uOpacity;
  uniform float uTail;
  uniform float uKind;
  uniform vec3 uSpotPos;
  uniform vec3 uSpotDir;
  uniform vec2 uSpotCos;
  uniform vec3 uSpotColor;
  uniform float uDecay;
  uniform vec3 uAmbient;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vNormalO;
  varying vec3 vLocal;
  varying float vDepth;
  varying float vH;
  varying float vZone;

  const vec3 UV_LIGHT = vec3(0.608, 0.361, 1.0); // #9b5cff
  const float INV_PI = 0.3183098862;
  // The albedos below are texture-bright for legibility; real cloth and skin
  // reflect about a third of that.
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
    float h = vH;
    float zone = vZone;
    float kind = uKind;
    vec3 N = normalize(vNormalW) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 No = normalize(vNormalO);
    float ang = atan(vLocal.x, vLocal.z);
    // Around the body without a seam (atan wraps at the back).
    vec2 cs = vec2(cos(ang), sin(ang));

    // The figure's colour under plain white light.
    vec3 albedo;
    if (zone < 0.5) {
      albedo = kind < 0.5 ? vec3(0.80, 0.78, 0.72) : (kind < 1.5 ? vec3(0.36, 0.36, 0.34) : vec3(0.12, 0.12, 0.14));
    } else if (zone < 1.5) {
      albedo = kind < 0.5 ? vec3(0.72, 0.71, 0.67) : (kind < 1.5 ? vec3(0.36, 0.36, 0.34) : vec3(0.80, 0.78, 0.74));
    } else if (zone < 2.5) {
      albedo = vec3(0.05, 0.045, 0.04);
    } else if (zone < 3.5) {
      albedo = vec3(0.10, 0.10, 0.12);
    } else {
      albedo = kind < 1.5 ? vec3(0.14, 0.12, 0.10) : vec3(0.06, 0.06, 0.07);
    }

    // ---- head and face, painted where the beam can see them ----
    vec3 HC = kind < 0.5 ? vec3(0.0, 1.71, 0.02) : (kind < 1.5 ? vec3(0.02, 1.80, 0.21) : vec3(0.0, 2.20, 0.015));
    float HR = kind < 0.5 ? 0.13 : (kind < 1.5 ? 0.17 : 0.14);
    // The Wraith's head is part of her gown mesh; the others have skin heads.
    float headZone = kind < 0.5 ? step(0.76, h) * (1.0 - step(0.5, zone)) : ((zone > 0.5 && zone < 1.5) ? 1.0 : 0.0);
    float inHead = 1.0 - smoothstep(HR * 0.7, HR * 1.05, length(vLocal - HC));
    float front = smoothstep(0.05, 0.5, No.z);
    if (inHead * headZone > 0.001) {
      float hm = inHead * headZone;
      if (kind < 0.5) {
        vec2 d = vec2(vLocal.x, vLocal.y - 1.71);
        float oval = length(vec2(d.x / 0.060, d.y / 0.086));
        float inOval = 1.0 - smoothstep(0.70, 1.0, oval);
        float strands = noise(cs * 6.0 + vLocal.y * 40.0 + uSeed);
        // Wet hair over everything off the face oval and behind the head.
        float hair = clamp(smoothstep(0.70, 1.0, oval) + (1.0 - front), 0.0, 1.0) * smoothstep(-0.14, -0.08, d.y);
        hair = max(hair, inOval * smoothstep(0.55, 0.85, strands) * 0.85);
        vec3 hairCol = vec3(0.05, 0.045, 0.04) * (0.6 + 0.8 * noise(cs * 9.0 + vLocal.y * 60.0));
        albedo = mix(albedo, hairCol, hair * hm);
        // One eye showing through the gap, a small dark mouth.
        float face = (1.0 - hair) * front;
        float eOpen = 1.0 - smoothstep(0.5, 0.9, length(vec2((d.x + 0.026) / 0.020, (d.y - 0.012) / 0.016)));
        float eShut = 1.0 - smoothstep(0.5, 0.9, length(vec2((d.x - 0.028) / 0.018, (d.y - 0.012) / 0.014)));
        float mo = 1.0 - smoothstep(0.45, 0.85, length(vec2((d.x + 0.004) / 0.016, (d.y + 0.052) / 0.012)));
        albedo = mix(albedo, vec3(0.02, 0.018, 0.018), clamp(eOpen + eShut * 0.45 + mo, 0.0, 1.0) * face * hm);
        float ball = 1.0 - smoothstep(0.35, 0.65, length(vec2((d.x + 0.026) / 0.0105, (d.y - 0.012) / 0.0075)));
        float pupil = 1.0 - smoothstep(0.2, 0.5, length((d - vec2(-0.026, 0.012)) / 0.0042));
        albedo = mix(albedo, vec3(0.80, 0.77, 0.68), ball * (1.0 - pupil) * face * hm);
        albedo = mix(albedo, vec3(0.008), ball * pupil * face * hm);
      } else if (kind < 1.5) {
        // The head hangs tilted: un-tilt into face space.
        vec2 d = vec2(vLocal.x - 0.02, vLocal.y - 1.80);
        float ca = cos(-0.22);
        float sa = sin(-0.22);
        d = vec2(d.x * ca - d.y * sa, d.x * sa + d.y * ca);
        float eL = 1.0 - smoothstep(0.5, 0.85, length(vec2((d.x + 0.048) / 0.034, (d.y - 0.035) / 0.030)));
        float eR = 1.0 - smoothstep(0.5, 0.85, length(vec2((d.x - 0.048) / 0.034, (d.y - 0.035) / 0.030)));
        float mo = 1.0 - smoothstep(0.4, 0.8, length(vec2(d.x / 0.026, (d.y + 0.075) / 0.070)));
        albedo = mix(albedo, vec3(0.012, 0.008, 0.008), clamp(eL + eR + mo, 0.0, 1.0) * front * hm);
        float teeth = step(0.5, fract((vLocal.y - 1.80) * 90.0)) * mo;
        albedo = mix(albedo, vec3(0.55, 0.52, 0.45), teeth * 0.7 * front * hm);
        float ch = 1.0 - smoothstep(0.4, 1.0, length(vec2((abs(d.x) - 0.055) / 0.05, (d.y + 0.02) / 0.06)));
        albedo *= 1.0 - ch * 0.35 * front * hm;
      } else {
        vec2 d = vec2(vLocal.x, vLocal.y - 2.20);
        float oval = length(vec2(d.x / 0.068, d.y / 0.092));
        albedo = mix(albedo, vec3(0.04, 0.04, 0.045), smoothstep(0.85, 1.1, oval) * hm);
        float eL = 1.0 - smoothstep(0.45, 0.8, length(vec2((d.x + 0.030) / 0.021, (d.y - 0.005) / 0.019)));
        float eR = 1.0 - smoothstep(0.45, 0.8, length(vec2((d.x - 0.030) / 0.021, (d.y - 0.005) / 0.019)));
        albedo = mix(albedo, vec3(0.01, 0.01, 0.01), clamp(eL + eR, 0.0, 1.0) * front * hm);
        float lip = (1.0 - smoothstep(0.0025, 0.005, abs(d.y + 0.052))) * (1.0 - smoothstep(0.016, 0.022, abs(d.x)));
        albedo = mix(albedo, vec3(0.10, 0.04, 0.045), lip * front * hm);
      }
    }

    // ---- fabric and flesh detail ----
    if (kind < 0.5) {
      if (zone < 0.5 && h < 0.74) {
        float f = sin(ang * 9.0 + sin(h * 22.0 + uSeed) * 1.2 + h * 6.0);
        albedo *= 1.0 - (0.5 + 0.5 * f) * 0.22 * (1.0 - smoothstep(0.4, 0.74, h));
        float f2 = sin(ang * 23.0 + h * 40.0);
        albedo *= 1.0 - (0.5 + 0.5 * f2) * 0.08;
      }
      if (zone > 1.5 && zone < 2.5) {
        albedo *= 0.7 + 0.6 * noise(cs * 7.0 + vLocal.y * 50.0);
      }
    } else if (kind < 1.5) {
      if (zone > 0.5 && zone < 1.5) {
        // A narrow ribcage over a waist that is barely there.
        float ribs = sin(vLocal.y * 95.0) * 0.5 + 0.5;
        float torso = smoothstep(1.55, 1.65, vLocal.y) * (1.0 - smoothstep(1.95, 2.05, vLocal.y));
        albedo *= 1.0 - ribs * 0.30 * torso * smoothstep(-0.2, 0.4, No.z);
        float stern = 1.0 - smoothstep(0.008, 0.03, abs(vLocal.x));
        albedo *= 1.0 - stern * 0.25 * torso;
      }
    } else {
      if (zone < 0.5 && h < 0.72) {
        float f = sin(ang * 12.0 + sin(h * 26.0 + uSeed * 2.0) * 1.4);
        albedo *= 1.0 - (0.5 + 0.5 * f) * 0.30 * (1.0 - smoothstep(0.45, 0.72, h));
      }
      if (zone > 2.5 && zone < 3.5) {
        float dots = step(0.75, hash(floor(vLocal.xy * vec2(160.0, 140.0)) + floor(uSeed)));
        albedo *= 1.0 - dots * 0.4;
      }
    }
    // Old dirt, damp and grain over everything.
    float stain = fbm(vLocal.xy * 3.0 + vLocal.zx * 2.0 + uSeed);
    albedo *= 0.82 + stain * 0.30;
    albedo *= 0.94 + hash(vLocal.xy * 513.0 + vLocal.z * 271.0 + fract(uSeed)) * 0.12;

    // The flashlight: cone, distance fall-off and a Lambert surface, as
    // three.js lights the walls. A little fill keeps the shadow side readable.
    vec3 toFrag = vWorld - uSpotPos;
    float dist = max(length(toFrag), 0.001);
    vec3 toLight = -toFrag / dist;
    float cone = smoothstep(uSpotCos.x, uSpotCos.y, dot(toFrag / dist, uSpotDir));
    float diff = max(dot(N, toLight), 0.0);
    vec3 irradiance = uSpotColor * cone / max(pow(dist, uDecay), 0.01);
    vec3 V = normalize(cameraPosition - vWorld);
    float rim = pow(1.0 - abs(dot(N, V)), 3.0);
    vec3 color = albedo * ALBEDO * (irradiance * INV_PI * (0.25 + 0.75 * diff) + uAmbient);
    // A faint cool edge so the silhouette separates from the dark; it dies
    // with the light, so nothing glows on its own.
    color += vec3(0.55, 0.65, 0.80) * rim * (irradiance * INV_PI * 0.06 + uAmbient * 0.6) * uReveal;

    float alpha = 1.0;
    // The hem thins into drifting strands.
    float tail = uTail > 0.0 ? (1.0 - smoothstep(0.0, uTail, h)) : 0.0;
    float strands = fbm(cs * 2.5 + vec2(uSeed * 3.0, h * 14.0 + t * 1.4));
    alpha *= mix(1.0, smoothstep(0.25, 0.75, strands + 0.55 - tail * 0.75), tail);
    // Not quite solid; thinner still until the beam has found it.
    alpha *= mix(0.3, 0.95, uReveal);
    // The Matron's veil is sheer.
    if (zone > 2.5 && zone < 3.5) alpha *= 0.55;

    // Banish: burns away from the hem up; the burn line glows UV.
    float burnNoise = fbm(cs * 2.0 + vec2(t * 0.7, h * 7.0 - t));
    float depth = h * 0.75 + burnNoise * 0.5;
    float line = uBanish * 1.3;
    alpha *= smoothstep(line - 0.02, line + 0.03, depth);
    float burning = (1.0 - smoothstep(line, line + 0.1, depth)) * step(line - 0.02, depth) * step(0.001, uBanish);
    color = mix(color, UV_LIGHT * 3.0, burning);
    alpha = max(alpha, burning * 0.95);

    // Dissolve after the banish: noise eats the alpha.
    float holes = fbm(cs * 1.5 + vec2(uSeed, h * 5.0));
    alpha *= smoothstep(uDissolve - 0.06, uDissolve + 0.06, holes * 0.9 + 0.08);

    float fog = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);
    color = mix(color * uTint, uFogColor, fog);

    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0) * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface GhostFigure {
  /** The volumetric meshes, in figure space (hem at y 0). */
  group: THREE.Group;
  /** One material shared by all the meshes. */
  material: THREE.ShaderMaterial;
}

/** Builds one entity: its meshes plus the ghost shader under the shared light. */
export function createGhostFigure(kind: GhostKind, lighting: GhostLighting, seed: number): GhostFigure {
  const dims = GHOST_DIMS[kind];
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uReveal: { value: 0 },
      uBanish: { value: 0 },
      uDissolve: { value: 0 },
      uTint: { value: new THREE.Color(0xffffff) },
      uSeed: { value: seed },
      uOpacity: { value: 0 },
      uTail: { value: dims.tail },
      uKind: { value: KIND_INDEX[kind] },
      // Shared objects: every body sees the same light.
      ...lighting,
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
  const group = new THREE.Group();
  for (const geo of buildGeometries(kind, dims.height)) {
    group.add(new THREE.Mesh(geo, material));
  }
  return { group, material };
}
