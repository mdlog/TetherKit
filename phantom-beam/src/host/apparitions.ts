/**
 * The three entities, painted on canvases at load (realism R2, 2026-12-02, written in Claude Code
 * outside Kiro). No external art: every figure is drawn here from paths, gradients and noise.
 *
 * Each painting is the figure's colour under plain white light, with its form shading painted in.
 * Nothing glows: the ghost shader lights the painting with the flashlight, so the beam reveals
 * only what it actually hits.
 *
 * - Wraith: a pale woman in a torn white gown, long wet black hair hanging over her face, one eye
 *   showing through the gap, fingers too long. She floats; the hem frays into nothing.
 * - Mimic: something too tall and too thin, hunched so its head hangs below its shoulders, arms
 *   reaching past its knees.
 * - Matron: a widow in a black mourning dress and bonnet, her pale face blurred behind a lace veil,
 *   hands clasped on a rosary.
 */
import type { GhostKind } from './game/types';
import { canvas, mulberry32 } from './textures';

type Ctx = CanvasRenderingContext2D;
type Rand = () => number;
/** Keys of an edge: [y, x] pairs, top to bottom. */
type Keys = ReadonlyArray<readonly [number, number]>;

export interface Figure {
  canvas: HTMLCanvasElement;
  /** Size of the painting in the corridor, in metres. */
  width: number;
  height: number;
  /** Where the entity's position (the point the rules aim at) sits, as a fraction of the height from the top. */
  anchor: number;
  /** Where the body rolls when it twitches, as a fraction of the height from the top. */
  pivot: number;
  /** How much of the bottom (fraction of the height) drifts like mist. */
  tail: number;
}

const W = 640;
const H = 1024;

// ---- drawing helpers ------------------------------------------------------

/** x at row y along an edge (Catmull-Rom through the keys; the end values outside them). */
function edge(keys: Keys): (y: number) => number {
  return (y) => {
    const n = keys.length;
    if (y <= keys[0]![0]) return keys[0]![1];
    if (y >= keys[n - 1]![0]) return keys[n - 1]![1];
    let i = 1;
    while (keys[i]![0] < y) i++;
    const p0 = keys[Math.max(0, i - 2)]![1];
    const p1 = keys[i - 1]![1];
    const p2 = keys[i]![1];
    const p3 = keys[Math.min(n - 1, i + 1)]![1];
    const t = (y - keys[i - 1]![0]) / (keys[i]![0] - keys[i - 1]![0]);
    const t2 = t * t;
    return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t2 * t);
  };
}

interface Outline {
  top: number;
  bottom: number;
  left: (y: number) => number;
  right: (y: number) => number;
}

function outline(left: Keys, right: Keys): Outline {
  return { top: left[0]![0], bottom: left[left.length - 1]![0], left: edge(left), right: edge(right) };
}

function outlinePath(o: Outline): Path2D {
  const p = new Path2D();
  p.moveTo(o.left(o.top), o.top);
  for (let y = o.top; y <= o.bottom; y += 2) p.lineTo(o.left(y), y);
  for (let y = o.bottom; y >= o.top; y -= 2) p.lineTo(o.right(y), y);
  p.closePath();
  return p;
}

const rgba = (r: number, g: number, b: number, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;

/** Round shading across a body, as under a light from the front: darker toward both edges. */
function shadeAcross(ctx: Ctx, o: Outline, dark: number, from = o.top, to = o.bottom, tint: [number, number, number] = [0, 0, 0]): void {
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  const [r, g, b] = tint;
  for (let y = from; y < to; y += 2) {
    const l = o.left(y);
    const rr = o.right(y);
    if (rr - l < 2) continue;
    const grad = ctx.createLinearGradient(l, 0, rr, 0);
    grad.addColorStop(0, rgba(r, g, b, dark));
    grad.addColorStop(0.18, rgba(r, g, b, dark * 0.45));
    grad.addColorStop(0.42, rgba(r, g, b, 0));
    grad.addColorStop(0.6, rgba(r, g, b, 0));
    grad.addColorStop(0.84, rgba(r, g, b, dark * 0.5));
    grad.addColorStop(1, rgba(r, g, b, dark));
    ctx.fillStyle = grad;
    ctx.fillRect(l - 1, y, rr - l + 2, 2);
  }
  ctx.restore();
}

/** A soft brush stroke along points: three passes, wide and faint to narrow and denser. */
function softStroke(ctx: Ctx, pts: ReadonlyArray<readonly [number, number]>, width: number, color: [number, number, number], alpha: number): void {
  if (pts.length < 2) return;
  const path = new Path2D();
  path.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i]![0] + pts[i + 1]![0]) / 2;
    const my = (pts[i]![1] + pts[i + 1]![1]) / 2;
    path.quadraticCurveTo(pts[i]![0], pts[i]![1], mx, my);
  }
  path.lineTo(pts[pts.length - 1]![0], pts[pts.length - 1]![1]);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [k, f] of [
    [2.6, 0.16],
    [1.6, 0.3],
    [1, 0.55],
  ] as const) {
    ctx.lineWidth = width * k;
    ctx.strokeStyle = rgba(color[0], color[1], color[2], alpha * f);
    ctx.stroke(path);
  }
}

/** Fabric folds running down a body, each a soft shadow with a faint highlight beside it. */
function folds(ctx: Ctx, o: Outline, from: number, to: number, rand: Rand, n: number, strength: number, light: [number, number, number] = [255, 255, 250]): void {
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < n; i++) {
    const u = 0.06 + rand() * 0.88;
    const start = from + rand() * (to - from) * 0.35;
    const end = to - rand() * (to - from) * 0.15;
    const sway = (rand() - 0.5) * 0.08;
    const width = 3 + rand() * 10;
    const pts: [number, number][] = [];
    for (let y = start; y <= end; y += 16) {
      const k = (y - start) / Math.max(1, end - start);
      const l = o.left(y);
      const r = o.right(y);
      pts.push([l + (r - l) * (u + sway * k + Math.sin(y * 0.02 + i) * 0.01), y]);
    }
    softStroke(ctx, pts, width, [0, 0, 0], strength * (0.6 + rand() * 0.6));
    softStroke(
      ctx,
      pts.map(([x, y]) => [x + width * 0.9, y] as [number, number]),
      width * 0.6,
      light,
      strength * 0.45 * (0.5 + rand()),
    );
  }
  ctx.restore();
}

/** Grain and grime over everything already painted. */
function grain(ctx: Ctx, rand: Rand, n: number, alpha: number, box: [number, number, number, number] = [0, 0, W, H]): void {
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  const [x0, y0, w, h] = box;
  for (let i = 0; i < n; i++) {
    const dark = rand() < 0.6;
    const v = dark ? 0 : 255;
    ctx.fillStyle = rgba(v, v, v, alpha * (0.3 + rand() * 0.7));
    const s = 0.6 + rand() * 1.8;
    ctx.fillRect(x0 + rand() * w, y0 + rand() * h, s, s);
  }
  ctx.restore();
}

/** Blotches of old dirt and damp. */
function stains(ctx: Ctx, rand: Rand, n: number, box: [number, number, number, number], color: [number, number, number], alpha: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  const [x0, y0, w, h] = box;
  for (let i = 0; i < n; i++) {
    const x = x0 + rand() * w;
    const y = y0 + rand() * h;
    const r = 10 + rand() * 50;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(color[0], color[1], color[2], alpha * (0.5 + rand() * 0.5)));
    g.addColorStop(1, rgba(color[0], color[1], color[2], 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.6 + rand() * 0.8), rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Fades the bottom out between y0 and y1, torn into ragged strips. */
function frayBottom(ctx: Ctx, rand: Rand, y0: number, y1: number, strips: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.55)');
  g.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.fillStyle = g;
  ctx.fillRect(0, y0, W, H - y0);
  // Tears: tapering gaps reaching up into the cloth.
  for (let i = 0; i < strips; i++) {
    const x = rand() * W;
    const top = y0 - 30 - rand() * 90;
    const w = 4 + rand() * 16;
    ctx.fillStyle = 'rgba(0,0,0,0.9)';
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.quadraticCurveTo(x - w * 0.6, (top + y1) / 2, x - w, y1 + 20);
    ctx.lineTo(x + w, y1 + 20);
    ctx.quadraticCurveTo(x + w * 0.4, (top + y1) / 2, x, top);
    ctx.fill();
  }
  ctx.restore();
}

/** A soft dark pool: eye sockets, mouths, the shadow under a jaw. */
function hollow(ctx: Ctx, x: number, y: number, rx: number, ry: number, alpha: number, color: [number, number, number] = [8, 6, 6]): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, ry / rx);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  g.addColorStop(0, rgba(color[0], color[1], color[2], alpha));
  g.addColorStop(0.55, rgba(color[0], color[1], color[2], alpha * 0.7));
  g.addColorStop(1, rgba(color[0], color[1], color[2], 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

type Pt = readonly [number, number];
type RGB = [number, number, number];

/** A smooth closed outline through the points (Catmull-Rom). */
function blob(pts: ReadonlyArray<Pt>): Path2D {
  const p = new Path2D();
  const n = pts.length;
  p.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n]!;
    const p1 = pts[i]!;
    const p2 = pts[(i + 1) % n]!;
    const p3 = pts[(i + 2) % n]!;
    p.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
  }
  p.closePath();
  return p;
}

/** Darkens a shape toward its outline, so it reads as round. Only inside the shape. */
function rimShade(ctx: Ctx, path: Path2D, width: number, alpha: number, color: RGB = [0, 0, 0]): void {
  ctx.save();
  ctx.clip(path);
  ctx.lineJoin = 'round';
  for (const k of [2.8, 2.2, 1.7, 1.25, 0.85, 0.5]) {
    ctx.lineWidth = width * k;
    ctx.strokeStyle = rgba(color[0], color[1], color[2], alpha * 0.14);
    ctx.stroke(path);
  }
  ctx.restore();
}

/** Points along a smooth curve through `pts`, with a value (a radius) eased along it. */
function along(pts: ReadonlyArray<Pt>, values: ReadonlyArray<number>, perSegment = 10): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  const n = pts.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[Math.min(n - 1, i + 2)]!;
    for (let j = 0; j < perSegment; j++) {
      const t = j / perSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const cr = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      const e = (1 - Math.cos(Math.PI * t)) / 2;
      out.push([cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1]), values[i]! + (values[i + 1]! - values[i]!) * e]);
    }
  }
  out.push([pts[n - 1]![0], pts[n - 1]![1], values[n - 1]!]);
  return out;
}

/**
 * A tube along a smooth spine (an arm, a finger, a sleeve), `radii` per spine point, filled and
 * shaded round with a soft highlight a little to the upper left.
 */
function tube(ctx: Ctx, spine: ReadonlyArray<Pt>, radii: ReadonlyArray<number>, color: RGB, rim = 0.6, highlight = 0.12): Path2D {
  const s = along(spine, radii);
  const left: Pt[] = [];
  const right: Pt[] = [];
  for (let i = 0; i < s.length; i++) {
    const a = s[Math.max(0, i - 1)]!;
    const b = s[Math.min(s.length - 1, i + 1)]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / len;
    const ny = (b[0] - a[0]) / len;
    const [x, y, r] = s[i]!;
    left.push([x + nx * r, y + ny * r]);
    right.push([x - nx * r, y - ny * r]);
  }
  const path = new Path2D();
  path.moveTo(left[0]![0], left[0]![1]);
  for (const [x, y] of left) path.lineTo(x, y);
  const end = s[s.length - 1]!;
  const endAng = Math.atan2(left[left.length - 1]![1] - end[1], left[left.length - 1]![0] - end[0]);
  path.arc(end[0], end[1], end[2], endAng, endAng + Math.PI, true);
  for (let i = right.length - 1; i >= 0; i--) path.lineTo(right[i]![0], right[i]![1]);
  const start = s[0]!;
  const startAng = Math.atan2(right[0]![1] - start[1], right[0]![0] - start[0]);
  path.arc(start[0], start[1], start[2], startAng, startAng + Math.PI, true);
  path.closePath();
  ctx.fillStyle = rgba(...color);
  ctx.fill(path);
  const mean = radii.reduce((a, b) => a + b, 0) / radii.length;
  rimShade(ctx, path, mean * 0.9, rim);
  if (highlight > 0) {
    ctx.save();
    ctx.clip(path);
    softStroke(ctx, s.map(([x, y, r]) => [x - r * 0.3, y - r * 0.15] as Pt), mean * 0.5, [255, 255, 250], highlight);
    ctx.restore();
  }
  return path;
}

/**
 * A hand hanging from the wrist at (x, y): a palm and four long fingers curling a little, the
 * thumb on the `inner` side (toward the body). `reach` stretches the fingers.
 */
function hand(ctx: Ctx, x: number, y: number, scale: number, inner: 1 | -1, skin: RGB, rand: Rand, reach = 1): void {
  const palm = tube(ctx, [[x, y], [x + inner * 1.5 * scale, y + 22 * scale], [x + inner * 2 * scale, y + 40 * scale]], [12 * scale, 15 * scale, 14 * scale], skin, 0.55, 0.08);
  void palm;
  const lengths = [0.86, 1, 0.95, 0.74];
  for (let f = 0; f < 4; f++) {
    const spread = (f - 1.5) * 7 * scale * -inner;
    const bx = x + inner * 2 * scale + spread;
    const by = y + 40 * scale - Math.abs(f - 1.5) * 2 * scale;
    const len = 62 * scale * reach * lengths[f]! * (0.95 + rand() * 0.1);
    const curl = (rand() * 0.5 + 0.2) * inner * 6 * scale;
    tube(
      ctx,
      [[bx, by], [bx + spread * 0.12, by + len * 0.38], [bx + spread * 0.2 + curl * 0.4, by + len * 0.72], [bx + spread * 0.24 + curl, by + len]],
      [4.6 * scale, 3.9 * scale, 3.4 * scale, 2.6 * scale],
      skin,
      0.6,
      0.1,
    );
    // Knuckles and a dark nail.
    hollow(ctx, bx + spread * 0.12, by + len * 0.38, 3.4 * scale, 2 * scale, 0.35, [40, 34, 32]);
    hollow(ctx, bx + spread * 0.24 + curl, by + len - 2.5 * scale, 2.4 * scale, 3 * scale, 0.6, [36, 26, 24]);
  }
  tube(ctx, [[x + inner * 9 * scale, y + 10 * scale], [x + inner * 13 * scale, y + 30 * scale], [x + inner * 12 * scale, y + 50 * scale * reach]], [5 * scale, 4.2 * scale, 3 * scale], skin, 0.6, 0.08);
}

// ---- the Wraith -------------------------------------------------------------

/** 1.25 × 2.0 m; her feet would be at the floor if she had any. */
function paintWraith(): Figure {
  const [el, ctx] = canvas(W, H, true);
  const rand = mulberry32(1313);
  const cx = 320;
  const skin: RGB = [182, 185, 178];
  const cloth: RGB = [200, 197, 186];
  const fx = cx - 4;
  const fy = 150;

  tube(ctx, [[fx + 1, 186], [fx, 228], [fx - 1, 268]], [21, 22, 27], skin, 0.75, 0.04);

  // Gown: neckline, sloping shoulders, a thin waist, then a long skirt widening to a torn hem.
  const gown = outline(
    [[252, cx - 30], [266, cx - 72], [286, cx - 92], [340, cx - 86], [420, cx - 74], [480, cx - 70], [560, cx - 90], [660, cx - 116], [760, cx - 136], [860, cx - 152], [960, cx - 166]],
    [[252, cx + 30], [266, cx + 72], [286, cx + 92], [340, cx + 88], [420, cx + 76], [480, cx + 72], [560, cx + 92], [660, cx + 120], [760, cx + 142], [860, cx + 156], [960, cx + 170]],
  );
  const gownPath = outlinePath(gown);
  ctx.fillStyle = rgba(...cloth);
  ctx.fill(gownPath);
  ctx.save();
  ctx.clip(gownPath);
  shadeAcross(ctx, gown, 0.55);
  folds(ctx, gown, 470, 960, rand, 13, 0.24);
  folds(ctx, gown, 290, 480, rand, 5, 0.16);
  softStroke(ctx, [[cx - 70, 478], [cx - 20, 488], [cx + 30, 484], [cx + 72, 476]], 9, [0, 0, 0], 0.22);
  stains(ctx, rand, 14, [cx - 160, 600, 320, 340], [92, 78, 58], 0.2);
  stains(ctx, rand, 8, [cx - 150, 780, 300, 180], [36, 32, 28], 0.28);
  ctx.restore();

  // Hands first: the sleeves' cuffs fall over the wrists.
  hand(ctx, cx - 128, 572, 1.05, 1, skin, rand, 1.35);
  hand(ctx, cx + 120, 576, 1.05, -1, skin, rand, 1.3);
  const sleeves: Array<[Pt[], 1 | -1]> = [
    [[[cx - 90, 286], [cx - 106, 350], [cx - 116, 430], [cx - 122, 510], [cx - 128, 580]], 1],
    [[[cx + 90, 286], [cx + 104, 352], [cx + 112, 432], [cx + 116, 512], [cx + 120, 584]], -1],
  ];
  for (const [spine, inner] of sleeves) {
    // The sleeve's shadow on the gown, then the sleeve.
    softStroke(ctx, spine.map(([x, y]) => [x + inner * 24, y + 6] as Pt), 10, [0, 0, 0], 0.3);
    const sleeve = tube(ctx, spine, [26, 23, 21, 23, 28], cloth, 0.5, 0.1);
    ctx.save();
    ctx.clip(sleeve);
    for (const y of [420 + rand() * 30, 520 + rand() * 30]) {
      const [x] = spine[Math.min(4, Math.round((y - 286) / 75))]!;
      softStroke(ctx, [[x - 20, y - 10 + rand() * 8], [x - 4, y + 2 + rand() * 6], [x + 20, y - 2 - rand() * 10]], 5 + rand() * 4, [0, 0, 0], 0.14);
    }
    softStroke(ctx, spine.map(([x, y]) => [x + inner * 8, y] as Pt), 6, [0, 0, 0], 0.12);
    ctx.restore();
    const cuff = spine[spine.length - 1]!;
    hollow(ctx, cuff[0], cuff[1] + 14, 22, 8, 0.45);
  }

  // Face, mostly hidden: pale, sunken, one eye showing through the hair.
  ctx.fillStyle = rgba(...skin);
  ctx.beginPath();
  ctx.ellipse(fx, fy, 39, 56, 0, 0, Math.PI * 2);
  ctx.fill();
  const face = ctx.createRadialGradient(fx - 6, fy - 6, 8, fx, fy, 58);
  face.addColorStop(0, 'rgba(0,0,0,0)');
  face.addColorStop(1, 'rgba(10,12,14,0.6)');
  ctx.fillStyle = face;
  ctx.fill();
  hollow(ctx, fx - 15, fy - 2, 15, 12, 0.75);
  hollow(ctx, fx + 15, fy - 2, 15, 12, 0.75);
  hollow(ctx, fx - 22, fy + 22, 12, 18, 0.35);
  ctx.fillStyle = rgba(190, 184, 164);
  ctx.beginPath();
  ctx.ellipse(fx - 15, fy - 1, 7.5, 4.2, -0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = rgba(10, 8, 8);
  ctx.beginPath();
  ctx.arc(fx - 14, fy - 1, 2.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillRect(fx - 13.4, fy - 2.6, 1.2, 1.2);
  hollow(ctx, fx - 8, fy + 38, 14, 9, 0.95, [14, 6, 6]);
  softStroke(ctx, [[fx - 22, fy + 34], [fx - 8, fy + 31], [fx + 6, fy + 34]], 1.5, [120, 110, 105], 0.5);

  // Hair: wet clumps from the parting, over the skull, hanging over the face to the waist.
  const inner = [
    edge([[96, fx - 6], [120, fx - 12], [150, fx - 24], [175, fx - 24], [205, fx - 17], [240, fx - 28], [300, fx - 40], [420, fx - 44], [480, fx - 46]]),
    edge([[96, fx - 5], [120, fx - 3], [150, fx - 2], [175, fx + 3], [205, fx + 6], [240, fx + 18], [300, fx + 30], [420, fx + 36], [480, fx + 40]]),
  ];
  const outer = [
    edge([[96, fx - 10], [112, fx - 40], [140, fx - 50], [200, fx - 56], [250, fx - 82], [300, fx - 92], [420, fx - 86], [480, fx - 78]]),
    edge([[96, fx - 2], [112, fx + 40], [140, fx + 50], [200, fx + 58], [250, fx + 84], [300, fx + 94], [420, fx + 88], [480, fx + 80]]),
  ];
  // Under the clumps, a dark mass a little narrower than the curtains, so nothing shows between them.
  ctx.fillStyle = rgba(10, 9, 8);
  ctx.beginPath();
  ctx.ellipse(fx, 134, 47, 42, 0, Math.PI, Math.PI * 2);
  ctx.fill();
  for (const side of [0, 1]) {
    const lo = side === 0 ? outer[0]! : inner[1]!;
    const hi = side === 0 ? inner[0]! : outer[1]!;
    ctx.fill(outlinePath({ top: 118, bottom: 440, left: (y) => lo(y) + 5, right: (y) => hi(y) - 5 }));
  }
  const clump = (pts: Pt[], width: number) => {
    softStroke(ctx, pts, width, [7, 6, 5], 0.9);
    for (let k = 0; k < 14; k++) {
      const off = (rand() - 0.5) * width;
      const lit = rand() < 0.12;
      ctx.strokeStyle = lit ? rgba(104, 98, 90, 0.16 + rand() * 0.16) : rgba(2 + rand() * 26, 2 + rand() * 22, 2 + rand() * 20, 0.3 + rand() * 0.45);
      ctx.lineWidth = 0.5 + rand() * 1.2;
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x + off * 0.3, y) : ctx.lineTo(x + off + Math.sin(y * 0.05 + k) * 0.8, y)));
      // A frayed tip.
      const [lx, ly] = pts[pts.length - 1]!;
      ctx.lineTo(lx + off + (rand() - 0.5) * 8, ly + 10 + rand() * 40);
      ctx.stroke();
    }
  };
  // Nothing but the loose strands crosses the gap over her face.
  const gap = outlinePath({ top: 128, bottom: 470, left: (y) => inner[0]!(y) + 1, right: (y) => inner[1]!(y) - 1 });
  const notGap = new Path2D();
  notGap.rect(0, 0, W, H);
  notGap.addPath(gap);
  ctx.save();
  ctx.clip(notGap, 'evenodd');
  for (const side of [0, 1]) {
    const dir = side === 0 ? -1 : 1;
    for (let i = 0; i < 34; i++) {
      const u = (i + rand() * 0.8) / 34;
      // Where the clump leaves the crown: near the parting for the inner ones, down the side for the outer.
      const a = -Math.PI / 2 + dir * (0.25 + u * 1.2);
      const start: Pt = [fx + Math.cos(a) * 47, 134 + Math.sin(a) * 42];
      const pts: Pt[] = [[fx - 6 + dir * 2, 94], start];
      const end = 380 + rand() * 110;
      const phase = rand() * 6;
      for (let y = Math.max(start[1] + 16, 128); y <= end; y += 18) {
        const lo = inner[side]!(y);
        const hi = outer[side]!(y);
        pts.push([lo + (hi - lo) * u + Math.sin(y * 0.03 + phase) * 2.5, y]);
      }
      clump(pts, (5 + rand() * 9) * (0.45 + 0.55 * u));
    }
  }
  ctx.restore();
  // A few loose strands across the face.
  for (let i = 0; i < 8; i++) {
    ctx.strokeStyle = rgba(8, 7, 6, 0.55 + rand() * 0.35);
    ctx.lineWidth = 0.7 + rand() * 0.9;
    ctx.beginPath();
    const x0 = fx - 8 + (rand() - 0.5) * 6;
    ctx.moveTo(x0, 104);
    ctx.bezierCurveTo(x0 - 10 + rand() * 6, 150, x0 - 6 + rand() * 18, 190, x0 - 14 + rand() * 30, 230 + rand() * 40);
    ctx.stroke();
  }

  grain(ctx, rand, 26000, 0.07);
  frayBottom(ctx, rand, 860, 990, 16);
  return { canvas: el, width: 1.25, height: 2.0, anchor: 0.15, pivot: 0.55, tail: 0.22 };
}

// ---- the Mimic ------------------------------------------------------------

/** 1.625 × 2.6 m; it stands on the floor. */
function paintMimic(): Figure {
  const [el, ctx] = canvas(W, H, true);
  const rand = mulberry32(4242);
  const cx = 320;
  const skin: RGB = [92, 95, 90];
  const bone: RGB = [116, 117, 110];

  // Legs: long, thin, the knees bent outward; feet turned out.
  const legs: Array<[Pt[], 1 | -1]> = [
    [[[cx - 40, 640], [cx - 58, 730], [cx - 74, 826], [cx - 68, 900], [cx - 60, 984]], -1],
    [[[cx + 38, 640], [cx + 60, 726], [cx + 78, 822], [cx + 72, 904], [cx + 62, 988]], 1],
  ];
  for (const [spine, out] of legs) {
    tube(ctx, spine, [21, 15, 14, 10, 7], skin, 0.7, 0.1);
    const knee = spine[2]!;
    tube(ctx, [[knee[0], knee[1] - 10], [knee[0] + out * 2, knee[1] + 10]], [13, 12], bone, 0.6, 0.12);
    const ankle = spine[4]!;
    tube(ctx, [ankle, [ankle[0] + out * 14, ankle[1] + 16], [ankle[0] + out * 32, ankle[1] + 26]], [7, 6, 4], skin, 0.6, 0.08);
  }
  // Pelvis, and a rag around it.
  const pelvis = blob([[cx - 58, 590], [cx - 66, 630], [cx - 40, 668], [cx, 676], [cx + 40, 668], [cx + 66, 630], [cx + 58, 590], [cx, 600]]);
  ctx.fillStyle = rgba(...skin);
  ctx.fill(pelvis);
  rimShade(ctx, pelvis, 22, 0.6);
  const rag = blob([[cx - 66, 594], [cx - 72, 640], [cx - 54, 688], [cx - 22, 714], [cx + 6, 698], [cx + 40, 692], [cx + 70, 642], [cx + 66, 594], [cx, 606]]);
  ctx.fillStyle = rgba(36, 32, 28);
  ctx.fill(rag);
  rimShade(ctx, rag, 16, 0.6);
  ctx.save();
  ctx.clip(rag);
  for (let i = 0; i < 7; i++) {
    const x = cx - 60 + i * 20 + rand() * 8;
    softStroke(ctx, [[x, 600], [x + (rand() - 0.5) * 12, 650], [x + (rand() - 0.5) * 20, 712]], 3 + rand() * 4, [120, 110, 95], 0.25);
  }
  ctx.restore();

  // The hump: the top of the back and the shoulder blades, rising above where the head hangs.
  const hump = blob([[cx - 132, 238], [cx - 112, 204], [cx - 64, 180], [cx, 172], [cx + 64, 180], [cx + 114, 204], [cx + 134, 238], [cx + 96, 258], [cx, 264], [cx - 96, 258]]);
  ctx.fillStyle = rgba(...skin);
  ctx.fill(hump);
  rimShade(ctx, hump, 26, 0.6);
  ctx.save();
  ctx.clip(hump);
  const crest = ctx.createLinearGradient(0, 170, 0, 262);
  crest.addColorStop(0, 'rgba(0,0,0,0.6)');
  crest.addColorStop(0.6, 'rgba(0,0,0,0.1)');
  crest.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = crest;
  ctx.fillRect(0, 160, W, 110);
  for (let i = 0; i < 6; i++) hollow(ctx, cx, 178 + i * 13, 4, 3, 0.4);
  softStroke(ctx, [[cx - 104, 222], [cx - 70, 200], [cx - 26, 196]], 5, [180, 176, 166], 0.3);
  softStroke(ctx, [[cx + 106, 222], [cx + 72, 200], [cx + 28, 196]], 5, [180, 176, 166], 0.3);
  ctx.restore();

  // Torso: a narrow ribcage over a waist that is barely there.
  const torso = blob([[cx - 84, 236], [cx - 86, 300], [cx - 78, 380], [cx - 60, 452], [cx - 44, 520], [cx - 40, 566], [cx - 54, 606], [cx, 618], [cx + 54, 606], [cx + 42, 566], [cx + 46, 520], [cx + 62, 452], [cx + 80, 380], [cx + 88, 300], [cx + 86, 236], [cx, 250]]);
  ctx.fillStyle = rgba(...skin);
  ctx.fill(torso);
  rimShade(ctx, torso, 38, 0.75);
  ctx.save();
  ctx.clip(torso);
  for (let i = 0; i < 8; i++) {
    const y = 296 + i * 24;
    for (const side of [-1, 1]) {
      const reach = 74 - i * 3;
      const rib: Pt[] = [
        [cx + side * 8, y],
        [cx + side * reach * 0.5, y + 6 + i],
        [cx + side * reach, y + 26 + i * 2],
      ];
      softStroke(ctx, rib, 4, [0, 0, 0], 0.38);
      softStroke(ctx, rib.map(([x, yy]) => [x, yy - 6] as Pt), 3, [186, 182, 172], 0.26);
    }
  }
  hollow(ctx, cx, 524, 40, 42, 0.45);
  softStroke(ctx, [[cx, 250], [cx, 300], [cx + 1, 430]], 5, [0, 0, 0], 0.32);
  ctx.restore();

  // Arms: from bony shoulders down past the knees; the left elbow bent the wrong way.
  const arms: Array<[Pt[], 1 | -1]> = [
    [[[cx - 122, 226], [cx - 150, 360], [cx - 172, 500], [cx - 152, 650], [cx - 132, 792]], 1],
    [[[cx + 124, 226], [cx + 140, 370], [cx + 150, 516], [cx + 146, 660], [cx + 140, 800]], -1],
  ];
  for (const [spine, inner] of arms) {
    tube(ctx, spine, [17, 12, 13, 9, 7], skin, 0.7, 0.1);
    const elbow = spine[2]!;
    tube(ctx, [[elbow[0], elbow[1] - 9], [elbow[0], elbow[1] + 9]], [11, 10], bone, 0.6, 0.12);
    const shoulder = spine[0]!;
    tube(ctx, [[shoulder[0], shoulder[1] - 6], [shoulder[0] + inner * 6, shoulder[1] + 10]], [18, 15], bone, 0.55, 0.12);
    const wrist = spine[4]!;
    hand(ctx, wrist[0], wrist[1] - 4, 0.95, inner, skin, rand, 1.8);
  }

  // The head hangs in front of the chest, below the shoulder line, tilted.
  const hx = cx + 6;
  const hy = 292;
  hollow(ctx, hx, hy + 18, 72, 84, 0.6);
  ctx.save();
  ctx.translate(hx, hy);
  ctx.rotate(0.22);
  const skull = blob([[0, -62], [30, -55], [42, -22], [38, 18], [26, 48], [0, 62], [-26, 48], [-38, 18], [-42, -22], [-30, -55]]);
  ctx.fillStyle = rgba(...skin);
  ctx.fill(skull);
  rimShade(ctx, skull, 18, 0.7);
  ctx.save();
  ctx.clip(skull);
  softStroke(ctx, [[-20, -40], [0, -48], [22, -40]], 8, [196, 192, 182], 0.2);
  ctx.restore();
  hollow(ctx, -16, -8, 15, 13, 0.97, [2, 2, 2]);
  hollow(ctx, 16, -8, 15, 13, 0.97, [2, 2, 2]);
  hollow(ctx, -25, 14, 10, 18, 0.45);
  hollow(ctx, 25, 14, 10, 18, 0.45);
  softStroke(ctx, [[-31, 2], [-18, 6]], 3, [180, 176, 166], 0.3);
  softStroke(ctx, [[31, 2], [18, 6]], 3, [180, 176, 166], 0.3);
  hollow(ctx, -3, 8, 3, 2.5, 0.8);
  hollow(ctx, 3, 8, 3, 2.5, 0.8);
  const mouth = blob([[0, 12], [11, 22], [13, 44], [6, 62], [0, 64], [-6, 62], [-13, 44], [-11, 22]]);
  ctx.fillStyle = rgba(10, 4, 4);
  ctx.fill(mouth);
  ctx.strokeStyle = 'rgba(196,190,176,0.5)';
  ctx.lineWidth = 1.5;
  for (let t = -8; t <= 8; t += 3.2) {
    ctx.beginPath();
    ctx.moveTo(t, 16 + Math.abs(t) * 0.5);
    ctx.lineTo(t * 0.9, 24 + Math.abs(t) * 0.4);
    ctx.stroke();
  }
  ctx.restore();

  stains(ctx, rand, 60, [cx - 180, 170, 360, 840], [24, 26, 22], 0.4);
  stains(ctx, rand, 20, [cx - 180, 170, 360, 840], [150, 140, 120], 0.1);
  grain(ctx, rand, 30000, 0.09);
  return { canvas: el, width: 1.625, height: 2.6, anchor: 0.48, pivot: 0.98, tail: 0 };
}

// ---- the Matron -------------------------------------------------------------

/** 1.625 × 2.6 m; she stands 2.4 m tall, her hem drifting just above the floor. */
function paintMatron(): Figure {
  const [el, ctx] = canvas(W, H, true);
  const rand = mulberry32(777);
  const cx = 320;
  const black: RGB = [30, 29, 33];
  const skin: RGB = [204, 202, 194];
  const sheen: RGB = [150, 150, 162];
  const fy = 158;

  // The veil behind her: long sheer panels from the bonnet down past the waist.
  const panel = blob([[cx - 46, 118], [cx - 100, 190], [cx - 130, 320], [cx - 136, 460], [cx - 118, 548], [cx, 520], [cx + 120, 550], [cx + 138, 462], [cx + 132, 322], [cx + 100, 190], [cx + 46, 118], [cx, 104]]);
  ctx.fillStyle = 'rgba(12,12,14,0.8)';
  ctx.fill(panel);
  rimShade(ctx, panel, 20, 0.4, [60, 60, 70]);

  // Dress: a bell of black crape to the floor.
  const dress = outline(
    [[236, cx - 38], [250, cx - 86], [270, cx - 98], [340, cx - 80], [414, cx - 58], [470, cx - 84], [560, cx - 118], [700, cx - 154], [840, cx - 184], [960, cx - 204], [1010, cx - 210]],
    [[236, cx + 38], [250, cx + 86], [270, cx + 98], [340, cx + 82], [414, cx + 60], [470, cx + 86], [560, cx + 120], [700, cx + 158], [840, cx + 188], [960, cx + 206], [1010, cx + 212]],
  );
  const dressPath = outlinePath(dress);
  ctx.fillStyle = rgba(...black);
  ctx.fill(dressPath);
  ctx.save();
  ctx.clip(dressPath);
  shadeAcross(ctx, dress, 0.6);
  folds(ctx, dress, 430, 1010, rand, 16, 0.38, sheen);
  folds(ctx, dress, 260, 420, rand, 5, 0.3, sheen);
  stains(ctx, rand, 16, [cx - 200, 500, 400, 500], [70, 66, 60], 0.12);
  ctx.restore();
  for (let i = 0; i < 7; i++) {
    const y = 262 + i * 22;
    hollow(ctx, cx, y, 3.6, 3.6, 0.8, [0, 0, 0]);
    ctx.fillStyle = 'rgba(120,120,130,0.55)';
    ctx.fillRect(cx - 1, y - 2, 1.5, 1.5);
  }

  // Sleeves: puffed at the shoulder, tight down to the wrists, which meet at her waist.
  const sleeves: Pt[][] = [
    [[cx - 90, 262], [cx - 104, 318], [cx - 100, 380], [cx - 70, 424], [cx - 32, 448]],
    [[cx + 90, 262], [cx + 106, 320], [cx + 102, 382], [cx + 72, 426], [cx + 34, 450]],
  ];
  for (const spine of sleeves) {
    const sleeve = tube(ctx, spine, [34, 27, 22, 19, 16], black, 0.65, 0.06);
    ctx.save();
    ctx.clip(sleeve);
    for (let i = 0; i < 3; i++) softStroke(ctx, [[spine[1]![0] - 20, 300 + i * 30], [spine[1]![0], 310 + i * 30], [spine[1]![0] + 20, 300 + i * 30]], 3, sheen, 0.2);
    ctx.restore();
  }
  // Hands clasped at the waist, a rosary hanging from them.
  tube(ctx, [[cx - 30, 446], [cx - 12, 458], [cx + 6, 468]], [13, 14, 12], skin, 0.55, 0.1);
  tube(ctx, [[cx + 32, 448], [cx + 14, 460], [cx - 4, 470]], [13, 14, 12], skin, 0.55, 0.1);
  for (let f = 0; f < 4; f++) {
    tube(ctx, [[cx - 14 + f * 9, 464], [cx - 15 + f * 9.5, 482], [cx - 16 + f * 10, 496]], [4.2, 3.6, 2.8], skin, 0.6, 0.08);
    hollow(ctx, cx - 16 + f * 10, 494, 2.4, 3, 0.5, [50, 40, 40]);
  }
  ctx.strokeStyle = 'rgba(70,64,58,0.9)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(cx - 6, 484);
  ctx.quadraticCurveTo(cx - 10, 540, cx + 2, 566);
  ctx.stroke();
  for (let i = 0; i < 10; i++) hollow(ctx, cx - 7 - Math.sin(i / 3) * 3, 494 + i * 7.5, 2.8, 2.8, 0.9, [40, 36, 32]);
  ctx.fillStyle = rgba(80, 74, 66);
  ctx.fillRect(cx + 1, 566, 3, 22);
  ctx.fillRect(cx - 5, 572, 15, 3);

  // High collar, then her face: pale, eyes like holes.
  tube(ctx, [[cx, 198], [cx, 246]], [27, 32], black, 0.6, 0.05);
  ctx.fillStyle = rgba(...skin);
  ctx.beginPath();
  ctx.ellipse(cx, fy, 36, 50, 0, 0, Math.PI * 2);
  ctx.fill();
  const face = ctx.createRadialGradient(cx - 4, fy - 8, 6, cx, fy, 54);
  face.addColorStop(0, 'rgba(0,0,0,0)');
  face.addColorStop(1, 'rgba(0,0,0,0.6)');
  ctx.fillStyle = face;
  ctx.fill();
  hollow(ctx, cx - 14, fy - 6, 12, 10, 0.92, [4, 4, 4]);
  hollow(ctx, cx + 14, fy - 6, 12, 10, 0.92, [4, 4, 4]);
  ctx.fillStyle = 'rgba(230,230,220,0.85)';
  ctx.fillRect(cx - 14, fy - 7, 1.6, 1.6);
  ctx.fillRect(cx + 13, fy - 7, 1.6, 1.6);
  softStroke(ctx, [[cx - 10, fy + 26], [cx, fy + 24], [cx + 10, fy + 26]], 2, [60, 30, 32], 0.8);

  // Bonnet: a hood framing the face.
  const bonnet = blob([[cx - 56, 166], [cx - 58, 116], [cx - 38, 88], [cx, 80], [cx + 38, 88], [cx + 58, 116], [cx + 56, 166], [cx + 44, 140], [cx + 30, 114], [cx, 106], [cx - 30, 114], [cx - 44, 140]]);
  ctx.fillStyle = rgba(16, 15, 18);
  ctx.fill(bonnet);
  rimShade(ctx, bonnet, 12, 0.6);
  ctx.save();
  ctx.clip(bonnet);
  softStroke(ctx, [[cx - 44, 104], [cx, 88], [cx + 44, 104]], 4, sheen, 0.25);
  ctx.restore();

  // The face veil: sheer black lace from the brim to below the chin, scalloped at its edge.
  const veil = new Path2D();
  veil.moveTo(cx - 46, 112);
  veil.quadraticCurveTo(cx, 100, cx + 46, 112);
  veil.lineTo(cx + 46, fy + 52);
  for (let i = 0; i <= 10; i++) {
    const x = cx + 46 - i * 9.2;
    veil.quadraticCurveTo(x - 4.6, fy + 62, x - 9.2, fy + 52);
  }
  veil.closePath();
  ctx.fillStyle = 'rgba(8,8,10,0.5)';
  ctx.fill(veil);
  ctx.save();
  ctx.clip(veil);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  for (let i = 0; i < 520; i++) {
    const s = 0.6 + rand() * 0.6;
    ctx.fillRect(cx - 48 + rand() * 96, 100 + rand() * 124, s, s);
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.4)';
  ctx.lineWidth = 0.8;
  for (let i = 0; i < 12; i++) {
    ctx.beginPath();
    ctx.arc(cx - 40 + rand() * 80, 116 + rand() * 96, 2.5 + rand() * 3, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  grain(ctx, rand, 26000, 0.08);
  frayBottom(ctx, rand, 930, 1020, 10);
  return { canvas: el, width: 1.625, height: 2.6, anchor: 0.27, pivot: 0.85, tail: 0.1 };
}

const PAINTERS: Record<GhostKind, () => Figure> = { wraith: paintWraith, mimic: paintMimic, matron: paintMatron };

/** Paints one entity (each call paints it afresh). */
export function paintFigure(kind: GhostKind): Figure {
  return PAINTERS[kind]();
}
