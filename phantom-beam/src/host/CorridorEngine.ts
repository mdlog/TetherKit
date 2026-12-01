/**
 * Three.js renderer for the haunted corridor. Runs its own rAF loop (outside
 * React), reads the phone input every frame, steps the pure game rules and
 * mirrors the result into lights, sprites and particles.
 */
import * as THREE from 'three';
import type { EntityKind } from '../shared/phantom-protocol';
import { stepCandle, type CandleState } from './candles';
import { capturePoint } from './capture-path';
import { waver } from './flicker';
import { createGhostMaterial } from './ghost-material';
import { createPostChain, type PostChain } from './post';
import type { QualityLevel } from './quality';
import { aimDirection } from './game/emf';
import { createGame, eyeOf, startGame, stepGame, walkedOf } from './game/session';
import type { GameEvent, GameState, Ghost, GhostKind } from './game/types';
import { glowTexture, matronTexture, mimicTexture, stoneFloorTexture, stoneWallTexture, wraithTexture } from './textures';

export interface EngineInput {
  nx: number;
  ny: number;
  uvHeld: boolean;
}

export interface EngineCallbacks {
  readInput(): EngineInput;
  /** Called every frame after the simulation step. */
  onFrame(state: GameState, events: GameEvent[], now: number): void;
}

/** Corridor length (m). The player walks up to MAX_WALK (38 m); the rest stays hidden in fog. */
const LENGTH = 64;
/** Distance per footstep (m), used for the walking bob. */
export const STEP_LENGTH = 0.75;
const HALF_WIDTH = 3.5;
const HEIGHT = 4.6;
const WARM = new THREE.Color(0xfff0d2);
const UV = new THREE.Color(0x9b5cff);
const UV_TINT = new THREE.Color(0xc3a2ff);

interface GhostView {
  group: THREE.Group;
  /** A camera-facing plane drawn with the ghost shader (haunting G2.1). */
  body: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  aura: THREE.Sprite;
  bodyMat: THREE.ShaderMaterial;
  auraMat: THREE.SpriteMaterial;
  baseScale: THREE.Vector2;
  wisps: Wisps;
}

/** A few slow wisps a revealed entity sheds, drifting up and back (haunting G2.2). World space. */
interface Wisps {
  points: THREE.Points;
  ages: Float32Array;
  lives: Float32Array;
  velocities: Float32Array;
  color: THREE.Color;
  /** Fractional particles owed to the emitter. */
  owed: number;
}

const WISP_COUNT = 24;
/** Wisps emitted per second while an entity is revealed. */
const WISP_RATE = 12;

interface Burst {
  points: THREE.Points;
  velocities: Float32Array;
  age: number;
}

/** A banished entity streaming into the player's hands (haunting G1.1). */
interface CaptureStream {
  points: THREE.Points;
  /** Where each particle leaves from (around the entity), xyz per particle. */
  starts: Float32Array;
  delays: Float32Array;
  color: THREE.Color;
  age: number;
}

const STREAM_COUNT = 140;
const STREAM_MAX_DELAY = 0.25;
const STREAM_FLIGHT = 0.6;
/** Where the hands are, in camera space: low and just in front of the lens. */
const HANDS = new THREE.Vector3(0, -0.55, -1.2);
const STREAM_COLORS: Record<EntityKind, number> = { wraith: 0x7fe8ff, mimic: 0xff2a4a, matron: 0xc3a2ff };
/** Aura and wisp colour per kind (the stream uses the same). */
const KIND_COLORS: Record<GhostKind, number> = STREAM_COLORS;
/** Body plane size (width, height) in metres per kind; the Matron towers over the others. */
const BODY_SIZE: Record<GhostKind, [number, number]> = { wraith: [1.75, 2.6], mimic: [1.85, 2.3], matron: [2.6, 3.6] };

const BEAM_VERTEX = /* glsl */ `
  varying float vAlong;
  varying float vEdge;
  void main() {
    vAlong = uv.y;
    vec3 n = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vEdge = abs(dot(n, normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
  }
`;
const BEAM_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAlong;
  varying float vEdge;
  void main() {
    float a = uOpacity * pow(vAlong, 1.6) * pow(vEdge, 1.5);
    gl_FragColor = vec4(uColor, a);
  }
`;

export class CorridorEngine {
  readonly game: GameState = createGame();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(66, 1, 0.05, 80);
  private readonly spot: THREE.SpotLight;
  private readonly spotTarget = new THREE.Object3D();
  private readonly beam: THREE.Mesh<THREE.ConeGeometry, THREE.ShaderMaterial>;
  /** `x`/`z`: where the candle stands on the floor; `state`: lit or snuffed (haunting G2.4). */
  private readonly candles: Array<{ light: THREE.PointLight; flame: THREE.Sprite; seed: number; x: number; z: number; state: CandleState }> = [];
  private readonly doorLight: THREE.PointLight;
  private readonly dust: THREE.Points;
  private readonly ghostViews = new Map<number, GhostView>();
  private readonly bursts: Burst[] = [];
  private readonly streams: CaptureStream[] = [];
  /** One plane shared by every ghost body. */
  private readonly ghostPlane = new THREE.PlaneGeometry(1, 1);
  private readonly handsWorld = new THREE.Vector3();
  private readonly textures: Record<GhostKind | 'glow', THREE.Texture>;
  private readonly observer: ResizeObserver;
  private raf = 0;
  private last = 0;
  private aim = { x: 0, y: 0 };
  private uvBlend = 0;
  /** The current frame's time step, for per-view updates. */
  private lastDt = 0;
  /** Graphics quality (haunting G5): 3 film look + shadows, 2 no film look, 1 no shadows, 0 pixel ratio 1. */
  private qualityLevel: QualityLevel = 3;
  private post: PostChain | null = null;
  private shake = 0;

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: EngineCallbacks,
  ) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;
    this.post = createPostChain(renderer, this.scene, this.camera);

    this.scene.background = new THREE.Color(0x030405);
    this.scene.fog = new THREE.FogExp2(0x030405, 0.055);
    this.scene.add(new THREE.AmbientLight(0x1b2440, 0.35));
    this.scene.add(new THREE.HemisphereLight(0x22304a, 0x050505, 0.25));

    this.textures = { wraith: wraithTexture(), mimic: mimicTexture(), matron: matronTexture(), glow: glowTexture() };
    this.buildCorridor();

    // Flashlight held in the right hand, slightly below the eyes.
    const eye = eyeOf(this.game);
    this.camera.position.set(eye.x, eye.y, eye.z);
    this.scene.add(this.camera);
    this.scene.add(this.spotTarget);
    const spot = new THREE.SpotLight(WARM, 170, 0, 0.42, 0.45, 1.6);
    spot.position.set(0.28, -0.3, -0.1);
    spot.target = this.spotTarget;
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0004;
    spot.shadow.camera.near = 0.2;
    spot.shadow.camera.far = 45;
    this.camera.add(spot);
    this.spot = spot;

    const beamLength = 16;
    const beamGeo = new THREE.ConeGeometry(Math.tan(0.42) * beamLength, beamLength, 40, 1, true);
    beamGeo.translate(0, -beamLength / 2, 0);
    beamGeo.rotateX(-Math.PI / 2);
    const beamMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: WARM.clone() }, uOpacity: { value: 0.09 } },
      vertexShader: BEAM_VERTEX,
      fragmentShader: BEAM_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.beam = new THREE.Mesh(beamGeo, beamMat);
    this.beam.position.copy(spot.position);
    this.camera.add(this.beam);

    // Red glow behind the far door.
    this.doorLight = new THREE.PointLight(0xff2a3a, 6, 12, 2);
    this.doorLight.position.set(0, 1.4, -LENGTH + 3.2);
    this.scene.add(this.doorLight);

    this.dust = this.buildDust();
    this.scene.add(this.dust);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(container);
    this.resize();
  }

  /** Horizontal view direction in radians (+ = looking right). Used for spatial audio. */
  get viewYaw(): number {
    return this.aim.x * 0.16;
  }

  start(): void {
    if (this.raf) return;
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.frame(dt, now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Begin (or restart) a 90-second hunt. */
  startHunt(): void {
    for (const view of this.ghostViews.values()) this.removeGhostView(view);
    this.ghostViews.clear();
    startGame(this.game);
  }

  get quality(): QualityLevel {
    return this.qualityLevel;
  }

  /** See `qualityLevel`. Safe to call every frame: it only acts on a change. */
  setQuality(level: QualityLevel): void {
    if (level === this.qualityLevel) return;
    const shadowsBefore = this.qualityLevel >= 2;
    this.qualityLevel = level;
    if (level === 3) this.post ??= createPostChain(this.renderer, this.scene, this.camera);
    else {
      this.post?.dispose();
      this.post = null;
    }
    const shadows = level >= 2;
    if (shadows !== shadowsBefore) {
      this.renderer.shadowMap.enabled = shadows;
      this.spot.castShadow = shadows;
      // Shadow maps are compiled into the shaders: rebuild them.
      this.scene.traverse((node) => {
        const material = (node as { material?: THREE.Material | THREE.Material[] }).material;
        for (const m of Array.isArray(material) ? material : material ? [material] : []) m.needsUpdate = true;
      });
    }
    this.renderer.setPixelRatio(level === 0 ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    this.resize();
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.post?.dispose();
    this.post = null;
    this.observer.disconnect();
    this.scene.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const material = (mesh as { material?: THREE.Material | THREE.Material[] }).material;
      const list = Array.isArray(material) ? material : material ? [material] : [];
      for (const m of list) {
        for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
        m.dispose();
      }
    });
    Object.values(this.textures).forEach((t) => t.dispose());
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---- per frame ---------------------------------------------------------

  private frame(dt: number, now: number): void {
    this.lastDt = dt;
    const input = this.callbacks.readInput();
    // Hand inertia on the beam.
    const k = 1 - Math.exp(-dt * 14);
    this.aim.x += (input.nx - this.aim.x) * k;
    this.aim.y += (input.ny - this.aim.y) * k;
    const dir = aimDirection(this.aim.x, this.aim.y);

    const events = stepGame(this.game, { dir, uvHeld: input.uvHeld && this.game.phase === 'playing' }, dt);
    const t = now / 1000;

    // Camera follows the player: breathing, walking bob/sway, look-toward-the-beam, shake on contact.
    const eye = eyeOf(this.game);
    this.shake = Math.max(this.game.touching ? 1 : 0, this.shake - dt * 2);
    const jitter = this.shake * 0.03;
    const stride = (walkedOf(this.game) / STEP_LENGTH) * Math.PI;
    const walkBlend = Math.min(1, this.game.walkSpeed / 0.6);
    this.camera.position.set(
      eye.x + Math.sin(stride) * 0.025 * walkBlend + (Math.random() - 0.5) * jitter,
      eye.y + Math.sin(t * 1.3) * 0.015 + Math.abs(Math.sin(stride)) * 0.045 * walkBlend + (Math.random() - 0.5) * jitter,
      eye.z,
    );
    this.camera.rotation.set(this.aim.y * 0.1, -this.aim.x * 0.16, Math.sin(stride) * 0.006 * walkBlend, 'YXZ');
    this.camera.updateMatrixWorld();

    // Flashlight target in world space, ahead of where the player stands.
    this.spotTarget.position.set(eye.x + dir.x * 12, eye.y + dir.y * 12, eye.z + dir.z * 12);
    this.spotTarget.updateMatrixWorld();
    this.beam.lookAt(this.spotTarget.position);

    this.uvBlend += ((this.game.uvActive ? 1 : 0) - this.uvBlend) * (1 - Math.exp(-dt * 8));
    const lowSanity = this.game.phase === 'playing' ? 1 - this.game.sanity / 100 : 0;
    // Smooth and slow (haunting G2.5): deeper as sanity falls, never more than 3 dips a second.
    const flicker = waver(t, 0.03 + lowSanity * 0.25, 1);
    this.spot.color.copy(WARM).lerp(UV, this.uvBlend);
    this.spot.intensity = (170 + this.uvBlend * 90) * flicker;
    this.beam.material.uniforms.uColor!.value.copy(this.spot.color);
    this.beam.material.uniforms.uOpacity!.value = (0.08 + this.uvBlend * 0.1) * flicker;

    for (const candle of this.candles) {
      // An entity passing close snuffs the candle; it relights a few seconds later. Measured on the
      // floor plane: entities float 1.3–1.7 m up, the flames sit 0.4 m up.
      let nearest = Number.POSITIVE_INFINITY;
      for (const ghost of this.game.ghosts) {
        if (ghost.state === 'banished') continue;
        nearest = Math.min(nearest, Math.hypot(ghost.pos.x - candle.x, ghost.pos.z - candle.z));
      }
      candle.state = stepCandle(candle.state, nearest, dt);
      // A slow sway plus a shimmer too small (±4%) to count as a flash.
      const f = (0.62 + 0.38 * waver(t, 1, candle.seed) + Math.sin(t * 23 + candle.seed * 3) * 0.03) * candle.state.flame;
      candle.light.intensity = 2.6 * f;
      candle.flame.scale.setScalar(0.22 * f);
      candle.flame.visible = candle.state.flame > 0.01;
    }
    this.doorLight.intensity = 4 + Math.sin(t * 0.8) * 2 + (this.game.emf > 0.75 ? 3 * (1 - waver(t, 1, 7)) : 0);

    this.updateDust(dt);
    this.syncGhosts(t);
    for (const event of events) {
      // The Matron's blink jolts the camera.
      if (event.type === 'blink') this.shake = 1.2;
      if (event.type !== 'banished') continue;
      this.spawnBurst(event.pos);
      this.spawnCaptureStream(event.pos, event.kind);
    }
    this.updateBursts(dt);
    this.updateCaptureStreams(dt);

    if (this.post) {
      const fear = this.game.phase === 'playing' ? 1 - this.game.sanity / 100 : 0;
      this.post.render(fear, t);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    this.callbacks.onFrame(this.game, events, now);
  }

  private syncGhosts(t: number): void {
    const seen = new Set<number>();
    for (const ghost of this.game.ghosts) {
      seen.add(ghost.id);
      const view = this.ghostViews.get(ghost.id) ?? this.createGhostView(ghost);
      this.updateGhostView(view, ghost, t);
    }
    for (const [id, view] of this.ghostViews) {
      if (!seen.has(id)) {
        this.removeGhostView(view);
        this.ghostViews.delete(id);
      }
    }
  }

  private createGhostView(ghost: Ghost): GhostView {
    const bodyMat = createGhostMaterial(this.textures[ghost.kind], 0xffffff, ghost.id * 0.618);
    const auraMat = new THREE.SpriteMaterial({
      map: this.textures.glow,
      color: KIND_COLORS[ghost.kind],
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0,
    });
    const body = new THREE.Mesh(this.ghostPlane, bodyMat);
    const aura = new THREE.Sprite(auraMat);
    const baseScale = new THREE.Vector2(...BODY_SIZE[ghost.kind]);
    body.scale.set(baseScale.x, baseScale.y, 1);
    aura.scale.set(baseScale.x * 2.2, baseScale.y * 1.8, 1);
    const group = new THREE.Group();
    group.add(aura, body);
    this.scene.add(group);
    const view = { group, body, aura, bodyMat, auraMat, baseScale, wisps: this.createWisps(KIND_COLORS[ghost.kind]) };
    this.ghostViews.set(ghost.id, view);
    return view;
  }

  private updateGhostView(view: GhostView, ghost: Ghost, t: number): void {
    const proximity = THREE.MathUtils.clamp(1 - ghost.distance / 16, 0, 1);
    const fade = 1 - ghost.dissolve;
    const shakeAmt = ghost.banish * 0.06;
    view.group.position.set(
      ghost.pos.x + (Math.random() - 0.5) * shakeAmt,
      ghost.pos.y + (Math.random() - 0.5) * shakeAmt,
      ghost.pos.z,
    );
    const flicker = 0.85 + Math.sin(t * 11 + ghost.id) * 0.1 + Math.random() * 0.05;
    const uniforms = view.bodyMat.uniforms;
    uniforms.uTime!.value = t;
    uniforms.uReveal!.value = ghost.reveal;
    uniforms.uBanish!.value = ghost.banish;
    uniforms.uDissolve!.value = ghost.dissolve;
    uniforms.uOpacity!.value = Math.min(1, Math.pow(Math.min(1, ghost.reveal * 1.5), 1.2)) * fade * flicker;
    (uniforms.uTint!.value as THREE.Color).setRGB(1, 1, 1).lerp(UV_TINT, Math.max(ghost.banish, ghost.dissolve));
    view.auraMat.opacity = (0.06 + proximity * 0.28 + ghost.banish * 0.4) * fade * (1 - ghost.reveal * 0.4);
    view.auraMat.color.set(KIND_COLORS[ghost.kind]).lerp(UV, ghost.banish);
    const grow = 1 + ghost.dissolve * 0.7 + ghost.banish * 0.08 * Math.sin(t * 40);
    view.body.scale.set(view.baseScale.x * grow, view.baseScale.y * grow, 1);
    // Billboard: the plane always faces the lens.
    view.body.quaternion.copy(this.camera.quaternion);
    this.updateWisps(view.wisps, ghost);
  }

  private removeGhostView(view: GhostView): void {
    this.scene.remove(view.group);
    view.bodyMat.dispose();
    view.auraMat.dispose();
    this.scene.remove(view.wisps.points);
    view.wisps.points.geometry.dispose();
    (view.wisps.points.material as THREE.PointsMaterial).dispose();
  }

  private createWisps(color: THREE.ColorRepresentation): Wisps {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(WISP_COUNT * 3), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(WISP_COUNT * 3), 3));
    const material = new THREE.PointsMaterial({
      map: this.textures.glow,
      size: 0.32,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    this.scene.add(points);
    const lives = new Float32Array(WISP_COUNT);
    const ages = new Float32Array(WISP_COUNT).fill(1); // all start dead (age >= life)
    return { points, ages, lives, velocities: new Float32Array(WISP_COUNT * 3), color: new THREE.Color(color), owed: 0 };
  }

  private updateWisps(wisps: Wisps, ghost: Ghost): void {
    const dt = this.lastDt;
    const positions = wisps.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    const colors = wisps.points.geometry.getAttribute('color') as THREE.BufferAttribute;
    const pos = positions.array as Float32Array;
    const col = colors.array as Float32Array;
    // Shed new wisps only while the entity is clearly revealed and not yet banished.
    if (ghost.reveal > 0.3 && ghost.state !== 'banished') wisps.owed += WISP_RATE * dt;
    for (let i = 0; i < WISP_COUNT; i++) {
      if (wisps.ages[i]! >= wisps.lives[i]!) {
        if (wisps.owed < 1) {
          col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 0;
          continue;
        }
        wisps.owed -= 1;
        // Leave from the body's edge, then drift up and back (away from the player).
        pos[i * 3] = ghost.pos.x + (Math.random() - 0.5) * 0.9;
        pos[i * 3 + 1] = ghost.pos.y + (Math.random() - 0.3) * 1.2;
        pos[i * 3 + 2] = ghost.pos.z + (Math.random() - 0.5) * 0.3;
        wisps.velocities[i * 3] = (Math.random() - 0.5) * 0.18;
        wisps.velocities[i * 3 + 1] = 0.22 + Math.random() * 0.25;
        wisps.velocities[i * 3 + 2] = -(0.15 + Math.random() * 0.2);
        wisps.ages[i] = 0;
        wisps.lives[i] = 1.4 + Math.random() * 1.1;
      }
      wisps.ages[i] = wisps.ages[i]! + dt;
      pos[i * 3] = pos[i * 3]! + wisps.velocities[i * 3]! * dt;
      pos[i * 3 + 1] = pos[i * 3 + 1]! + wisps.velocities[i * 3 + 1]! * dt;
      pos[i * 3 + 2] = pos[i * 3 + 2]! + wisps.velocities[i * 3 + 2]! * dt;
      const k = wisps.ages[i]! / wisps.lives[i]!;
      // Fade in fast, out slowly; faint, so they read as breath rather than sparks.
      const glow = k >= 1 ? 0 : 0.3 * Math.min(1, k / 0.15) * (1 - k);
      col[i * 3] = wisps.color.r * glow;
      col[i * 3 + 1] = wisps.color.g * glow;
      col[i * 3 + 2] = wisps.color.b * glow;
    }
    wisps.owed = Math.min(wisps.owed, WISP_COUNT);
    positions.needsUpdate = true;
    colors.needsUpdate = true;
  }

  private spawnBurst(pos: { x: number; y: number; z: number }): void {
    // Smaller than before the haunting upgrade: most of the entity now streams into the hands.
    const count = 40;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = pos.x;
      positions[i * 3 + 1] = pos.y;
      positions[i * 3 + 2] = pos.z;
      const v = new THREE.Vector3().randomDirection().multiplyScalar(1.2 + Math.random() * 3.2);
      velocities[i * 3] = v.x;
      velocities[i * 3 + 1] = v.y + 0.8;
      velocities[i * 3 + 2] = v.z;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      map: this.textures.glow,
      color: 0xc3a2ff,
      size: 0.16,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geometry, material);
    this.scene.add(points);
    this.bursts.push({ points, velocities, age: 0 });
  }

  private updateBursts(dt: number): void {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const burst = this.bursts[i]!;
      burst.age += dt;
      const attr = burst.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const drag = Math.exp(-dt * 1.8);
      for (let j = 0; j < arr.length; j += 3) {
        burst.velocities[j] = burst.velocities[j]! * drag;
        burst.velocities[j + 1] = burst.velocities[j + 1]! * drag + dt * 0.6;
        burst.velocities[j + 2] = burst.velocities[j + 2]! * drag;
        arr[j] = arr[j]! + burst.velocities[j]! * dt;
        arr[j + 1] = arr[j + 1]! + burst.velocities[j + 1]! * dt;
        arr[j + 2] = arr[j + 2]! + burst.velocities[j + 2]! * dt;
      }
      attr.needsUpdate = true;
      const material = burst.points.material as THREE.PointsMaterial;
      material.opacity = Math.max(0, 1 - burst.age / 1.4);
      if (burst.age > 1.4) {
        this.scene.remove(burst.points);
        burst.points.geometry.dispose();
        material.dispose();
        this.bursts.splice(i, 1);
      }
    }
  }

  private spawnCaptureStream(pos: { x: number; y: number; z: number }, kind: EntityKind): void {
    const starts = new Float32Array(STREAM_COUNT * 3);
    const delays = new Float32Array(STREAM_COUNT);
    for (let i = 0; i < STREAM_COUNT; i++) {
      // A loose cloud the size of the entity's body.
      starts[i * 3] = pos.x + (Math.random() - 0.5) * 0.7;
      starts[i * 3 + 1] = pos.y + (Math.random() - 0.5) * 1.1;
      starts[i * 3 + 2] = pos.z + (Math.random() - 0.5) * 0.4;
      delays[i] = Math.random() * STREAM_MAX_DELAY;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(starts.slice(), 3));
    // Additive blending: a black particle is invisible, so per-particle colour is per-particle fade.
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(STREAM_COUNT * 3), 3));
    const material = new THREE.PointsMaterial({
      map: this.textures.glow,
      size: 0.17,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = 10;
    this.scene.add(points);
    this.streams.push({ points, starts, delays, color: new THREE.Color(STREAM_COLORS[kind]), age: 0 });
  }

  private updateCaptureStreams(dt: number): void {
    if (this.streams.length === 0) return;
    // The hands move with the camera, so the target is recomputed every frame.
    this.handsWorld.copy(HANDS);
    this.camera.localToWorld(this.handsWorld);
    const target = { x: this.handsWorld.x, y: this.handsWorld.y, z: this.handsWorld.z };
    for (let i = this.streams.length - 1; i >= 0; i--) {
      const stream = this.streams[i]!;
      stream.age += dt;
      const positions = stream.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const colors = stream.points.geometry.getAttribute('color') as THREE.BufferAttribute;
      const pos = positions.array as Float32Array;
      const col = colors.array as Float32Array;
      for (let j = 0; j < STREAM_COUNT; j++) {
        const t = (stream.age - stream.delays[j]!) / STREAM_FLIGHT;
        const start = { x: stream.starts[j * 3]!, y: stream.starts[j * 3 + 1]!, z: stream.starts[j * 3 + 2]! };
        const p = capturePoint(start, target, t, j);
        pos[j * 3] = p.x;
        pos[j * 3 + 1] = p.y;
        pos[j * 3 + 2] = p.z;
        // Fade in over the first 8% of the flight, out over the last 25%, and gone on arrival.
        // Above 1 on purpose: overlapping additive particles read as a bright core.
        const glow = t <= 0 || t >= 1 ? 0 : 1.6 * Math.min(1, t / 0.08, (1 - t) / 0.25);
        col[j * 3] = stream.color.r * glow;
        col[j * 3 + 1] = stream.color.g * glow;
        col[j * 3 + 2] = stream.color.b * glow;
      }
      positions.needsUpdate = true;
      colors.needsUpdate = true;
      if (stream.age > STREAM_MAX_DELAY + STREAM_FLIGHT + 0.05) {
        this.scene.remove(stream.points);
        stream.points.geometry.dispose();
        (stream.points.material as THREE.PointsMaterial).dispose();
        this.streams.splice(i, 1);
      }
    }
  }

  // ---- static scene ------------------------------------------------------

  private buildCorridor(): void {
    const floorTex = stoneFloorTexture(HALF_WIDTH / 2, LENGTH / 4);
    const wallTex = stoneWallTexture(LENGTH / 4, HEIGHT / 4);
    const floorMat = new THREE.MeshStandardMaterial({ map: floorTex, bumpMap: floorTex, bumpScale: 0.6, roughness: 0.95 });
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, bumpMap: wallTex, bumpScale: 0.8, roughness: 0.92 });
    const ceilingMat = new THREE.MeshStandardMaterial({ color: 0x0c0c10, roughness: 1 });
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x3b3b42, roughness: 0.9, bumpMap: wallTex, bumpScale: 0.4 });
    const zMid = -LENGTH / 2 + 2;

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(HALF_WIDTH * 2, LENGTH), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, zMid);
    floor.receiveShadow = true;
    this.scene.add(floor);

    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(HALF_WIDTH * 2, LENGTH), ceilingMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, HEIGHT, zMid);
    this.scene.add(ceiling);

    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(LENGTH, HEIGHT), wallMat);
      wall.rotation.y = side * -Math.PI / 2;
      wall.position.set(side * HALF_WIDTH, HEIGHT / 2, zMid);
      wall.receiveShadow = true;
      this.scene.add(wall);
    }

    const back = new THREE.Mesh(new THREE.PlaneGeometry(HALF_WIDTH * 2, HEIGHT), wallMat);
    back.position.set(0, HEIGHT / 2, -LENGTH + 2);
    back.receiveShadow = true;
    this.scene.add(back);
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.8, 0.2), new THREE.MeshStandardMaterial({ color: 0x140b08, roughness: 0.8 }));
    door.position.set(0, 1.4, -LENGTH + 2.15);
    this.scene.add(door);

    // Gothic pillars and ribbed arches.
    const pillarGeo = new THREE.BoxGeometry(0.55, HEIGHT, 0.55);
    const archGeo = new THREE.TorusGeometry(HALF_WIDTH - 0.3, 0.16, 8, 40, Math.PI);
    for (let z = -3; z > -LENGTH + 3; z -= 5) {
      for (const side of [-1, 1]) {
        const pillar = new THREE.Mesh(pillarGeo, stoneMat);
        pillar.position.set(side * (HALF_WIDTH - 0.3), HEIGHT / 2, z);
        pillar.castShadow = true;
        pillar.receiveShadow = true;
        this.scene.add(pillar);
      }
      const arch = new THREE.Mesh(archGeo, stoneMat);
      arch.position.set(0, HEIGHT - (HALF_WIDTH - 0.3), z);
      arch.castShadow = true;
      this.scene.add(arch);
    }

    // Rubble and crates for shadow play, spread along the whole walkable length (deterministic layout).
    const rubbleMat = new THREE.MeshStandardMaterial({ color: 0x2a2724, roughness: 1 });
    const rubble: Array<[number, number, number, number]> = [];
    for (let i = 0; i < 10; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const w = 0.5 + ((i * 37) % 5) * 0.1;
      rubble.push([side * (1.9 + ((i * 13) % 7) * 0.1), -6.5 - i * 5.3, w, w * 0.85]);
    }
    for (const [x, z, w, h] of rubble) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, w * 0.9), rubbleMat);
      box.position.set(x, h / 2, z);
      box.rotation.y = x * z;
      box.castShadow = true;
      box.receiveShadow = true;
      this.scene.add(box);
    }

    // Candles.
    const waxMat = new THREE.MeshStandardMaterial({ color: 0xd8cfb8, roughness: 0.7 });
    for (const [x, z, seed] of [
      [-2.7, -8.5, 1],
      [2.8, -20.5, 2],
      [-2.8, -32, 3],
      [2.7, -43, 4],
      [-2.7, -54, 5],
    ] as const) {
      const wax = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.35, 12), waxMat);
      wax.position.set(x, 0.175, z);
      this.scene.add(wax);
      const flame = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.textures.glow, color: 0xffa040, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      flame.position.set(x, 0.42, z);
      this.scene.add(flame);
      const light = new THREE.PointLight(0xff9a3c, 2.6, 7, 2);
      light.position.set(x, 0.55, z);
      this.scene.add(light);
      this.candles.push({ light, flame, seed, x, z, state: { flame: 1, outFor: 0 } });
    }
  }

  private buildDust(): THREE.Points {
    const count = 900;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() * 2 - 1) * (HALF_WIDTH - 0.2);
      positions[i * 3 + 1] = Math.random() * HEIGHT;
      positions[i * 3 + 2] = -Math.random() * (LENGTH - 4);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        map: this.textures.glow,
        color: 0x8fa3b8,
        size: 0.035,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
  }

  private updateDust(dt: number): void {
    const attr = this.dust.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let i = 1; i < arr.length; i += 3) {
      arr[i] = arr[i]! - dt * 0.05;
      if (arr[i]! < 0) arr[i] = HEIGHT;
    }
    attr.needsUpdate = true;
  }

  private resize(): void {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
