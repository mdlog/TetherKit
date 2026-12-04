/**
 * The demo video's beats: what is said, and on which layout. The narration is the clock: the
 * recorder anchors every on-screen action to a phrase in these texts (see record.ts).
 *
 * Numbers are never typed in here. They come from out/take.json, which select.ts measures
 * (core size, property-test count, relay fallback time), and verify.sh checks them again.
 *
 *   cd e2e && npx tsx ../video/script.ts     # writes video/out/narration.json for tts.py
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type Layout = 'card' | 'duo' | 'desk' | 'real';

export interface Take {
  coreGzipKB: number;
  pbtTests: number;
  fallbackS: number;
}

export interface Beat {
  id: string;
  layout: Layout;
  chapter: string;
  /** Silence before the narration starts, so the picture can open first. */
  delayMs: number;
  /** Keep the picture at least this long, even if the narration is shorter. */
  minVisualMs: number;
  text: string;
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** 0–99 in words, as the narrator says them. */
export function numberWord(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 99) throw new Error(`numberWord: ${n} is out of range`);
  if (n < 20) return WORDS[n]!;
  const t = TENS[Math.floor(n / 10)]!;
  return n % 10 ? `${t}-${WORDS[n % 10]}` : t;
}

export function beats(take: Take): Beat[] {
  const core = numberWord(Math.round(take.coreGzipKB));
  const fallback = numberWord(Math.round(take.fallbackS));
  const pbt = numberWord(take.pbtTests);
  return [
    {
      id: '01-hook',
      layout: 'real',
      chapter: 'A ghost leaves the laptop and lands in the phone',
      delayMs: 700,
      minVisualMs: 0,
      text: "This ghost just left my laptop screen, and now it's sealed in a jar on my phone. No app, no webcam, just one QR code.",
    },
    {
      id: '02-problem',
      layout: 'card',
      chapter: 'The problem: big-screen web apps are stuck with a mouse',
      delayMs: 300,
      minVisualMs: 0,
      text: 'Web apps on a big screen are still stuck with a mouse. Webcam tracking fails in the dark and asks for your camera. A companion app means an install. Yet everyone already holds a gyroscope, a touchscreen, a speaker and a vibration motor.',
    },
    {
      id: '03-gap',
      layout: 'card',
      chapter: 'Phone controllers are not new; surviving a real room is',
      delayMs: 300,
      minVisualMs: 0,
      text: "Turning a phone into a controller isn't new. Making it hold up in a real room is the hard part: a network that blocks peer-to-peer, iOS permission rules, a stranger scanning your code, and a lost packet that freezes the pointer.",
    },
    {
      id: '04-skeleton',
      layout: 'real',
      chapter: 'TetherKit: scan, tap once, linked peer to peer',
      delayMs: 300,
      minVisualMs: 0,
      text: `TetherKit solves that once, as an open skeleton with a ${core}-kilobyte core. Scan the code or type it in, tap once, and the phone links directly, peer to peer.`,
    },
    {
      id: '05-deck',
      layout: 'real',
      chapter: 'App 1, tether-deck: 3D inspector, laser and slides',
      delayMs: 300,
      minVisualMs: 0,
      text: 'App one is tether-deck. Twist your wrist and the 3D model turns with it. Hold to laser, tilt to aim, swipe to the next slide, with your notes and a timer on the phone.',
    },
    {
      id: '06-phantom',
      layout: 'real',
      chapter: 'App 2, phantom-beam: the phone is the flashlight',
      delayMs: 300,
      minVisualMs: 0,
      text: 'App two is phantom-beam: same skeleton, opposite mood. The phone is your flashlight and EMF meter. Lock on, hold UV Surge, and the screen in your hand blazes purple. The ghost burns away and lands in a jar on your phone. Three waves later, the corridor is purified.',
    },
    {
      id: '07-channels',
      layout: 'card',
      chapter: 'Different #1: two data channels, so the desktop talks back',
      delayMs: 300,
      minVisualMs: 0,
      text: 'So what is actually different? First, two data channels. Motion rides an unordered channel with no retransmits, so a lost frame never delays a newer one. Actions, haptics and game state ride a reliable one, so the desktop can talk back.',
    },
    {
      id: '08-fallback',
      layout: 'duo',
      chapter: 'Different #2: peer-to-peer blocked, relay takes over',
      delayMs: 300,
      minVisualMs: 0,
      text: `Second, it never strands you. Here, peer-to-peer is blocked. After about ${fallback} seconds, the link moves to our relay by itself, and the desktop says why.`,
    },
    {
      id: '09-pairing',
      layout: 'duo',
      chapter: 'Different #3: single-use pairing',
      delayMs: 300,
      minVisualMs: 0,
      text: 'Third, pairing is single-use. The first phone claims the room. A second phone scanning the same code is refused, and the desktop is told.',
    },
    {
      id: '10-virtual',
      layout: 'desk',
      chapter: 'No phone? The Virtual Phone',
      delayMs: 300,
      minVisualMs: 0,
      text: 'And with no phone at hand, the Virtual Phone runs the real controller beside the desktop, over the same protocol.',
    },
    {
      id: '11-kiro',
      layout: 'card',
      chapter: 'Built in Kiro: specs, steering, hooks, property tests',
      delayMs: 300,
      minVisualMs: 0,
      text: `I built the core and both apps in Kiro, spec first. EARS requirements define every message and sensor formula. Steering rules load only when matching files are open, and hooks rerun ${pbt} property-based tests on every save. When my Kiro credits ran out, I finished the rest in Claude Code, and the write-up marks every part built outside Kiro.`,
    },
    {
      id: '12-end',
      layout: 'card',
      chapter: 'Try it',
      delayMs: 300,
      minVisualMs: 5500,
      text: 'TetherKit. Your phone is the controller. Both apps are live, and the links are below.',
    },
  ];
}

export const VIDEO_DIR = fileURLToPath(new URL('.', import.meta.url));
export const OUT_DIR = `${VIDEO_DIR}out/`;

export function readTake(): Take & Record<string, unknown> {
  return JSON.parse(readFileSync(`${OUT_DIR}take.json`, 'utf8'));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  mkdirSync(OUT_DIR, { recursive: true });
  const list = beats(readTake());
  writeFileSync(`${OUT_DIR}narration.json`, JSON.stringify(list, null, 1));
  const words = list.reduce((n, b) => n + b.text.split(/\s+/).length, 0);
  console.log(`${list.length} beats, ${words} words -> ${OUT_DIR}narration.json`);
}
