// browser_evaluate on the PHONE tab, phantom-beam only, after START HUNT.
// Plays the hunt from phone-side signals only: climbs emfIntensity with the aim,
// holds primary (UV Surge) while syncState.locked is true, and stops when the hunt ends
// or after 70 s. Runs at 60 Hz inside the page and returns at once; poll with phone-state.js
// (its `seek` field) until `running` is false.
() => {
  const c = window.__tetherController;
  const pt = window.__playtest;
  if (!c || !pt) return { ok: false, error: 'Run phone-connect.js first.' };
  if (window.__ptSeek?.running) return { ok: false, error: 'The seek loop is already running.' };

  const BOX = { x: [-1, 1], y: [-0.8, 0.8] };
  const SETTLE_MS = 180;
  const FLOOR = 0.03;
  const MAX_MS = 70_000;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const seek = { running: true, summary: null };
  window.__ptSeek = seek;
  const t0 = performance.now();
  const sync = { ...pt.sync };
  const banishedAtStart = typeof sync.banished === 'number' ? sync.banished : 0;
  let emf = 0;
  let emfAt = 0;
  const off = c.onFeedback((e) => {
    if (typeof e.emfIntensity === 'number') {
      emf = e.emfIntensity;
      emfAt = performance.now();
    }
    if (e.syncState) Object.assign(sync, e.syncState);
  });

  let pose = { x: 0, y: 0 };
  const move = (x, y) => {
    pose = { x: clamp(x, BOX.x[0], BOX.x[1]), y: clamp(y, BOX.y[0], BOX.y[1]) };
    c.trackpad.set(pose.x, pose.y);
  };
  move(0, 0);

  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1], [0, 0]]; // the last one re-measures the best pose
  let best = { x: 0, y: 0, v: -1 };
  let step = 0.3;
  let dirIndex = 0;
  let fails = 0;
  let probe = null;
  let lowSince = performance.now();
  let scanX = -1;
  let scanRow = 0;
  let scanDir = 1;
  const rows = [0.3, 0, -0.3, 0.55, -0.55];

  let held = false;
  let wasLocked = false;
  let unlockedAt = 0;
  let locks = 0;
  let holdMs = 0;
  let maxEmf = 0;
  let firstBanishMs = null;
  let ticks = 0;
  let last = performance.now();

  const finish = (reason) => {
    clearInterval(timer);
    off();
    c.setPrimaryHeld(false);
    seek.running = false;
    seek.summary = {
      reason,
      durationMs: Math.round(performance.now() - t0),
      ticks,
      maxEmf: Math.round(maxEmf * 1000) / 1000,
      lockAcquisitions: locks,
      holdMs: Math.round(holdMs),
      banished: (typeof sync.banished === 'number' ? sync.banished : 0) - banishedAtStart,
      firstBanishMs,
      phase: sync.phase,
      lostReason: sync.lostReason ?? null,
      sanity: sync.sanity,
      score: sync.score,
      timeLeft: sync.timeLeft,
      finalPose: { nx: Math.round(pose.x * 1000) / 1000, ny: Math.round(pose.y * 1000) / 1000 },
    };
  };

  const tick = () => {
    const now = performance.now();
    const dt = now - last;
    last = now;
    ticks++;
    if (held) holdMs += dt;
    if (emf > maxEmf) maxEmf = emf;
    if (firstBanishMs === null && typeof sync.banished === 'number' && sync.banished > banishedAtStart) {
      firstBanishMs = Math.round(now - t0);
    }
    if (now - t0 > 2000 && sync.phase !== 'playing') return finish('hunt-ended');
    if (now - t0 > MAX_MS) return finish('timeout');

    // Hold UV Surge while the beam is locked; keep the aim still so the lock holds.
    const locked = sync.locked === true;
    if (locked) {
      if (!wasLocked) locks++;
      wasLocked = true;
      if (!held) {
        c.setPrimaryHeld(true);
        held = true;
      }
      probe = null;
      return;
    }
    if (wasLocked) unlockedAt = now;
    wasLocked = false;
    if (held && now - unlockedAt > 300) {
      c.setPrimaryHeld(false);
      held = false;
    }

    // No signal for a second: raster-scan the box until something shows up.
    if (emf > FLOOR) lowSince = now;
    if (now - lowSince > 1000) {
      scanX += scanDir * 1.2 * (dt / 1000) * 2;
      if (scanX > 1 || scanX < -1) {
        scanDir = -scanDir;
        scanX = clamp(scanX, -1, 1);
        scanRow = (scanRow + 1) % rows.length;
      }
      move(scanX, rows[scanRow]);
      if (emf > FLOOR && emfAt > now - 100) best = { x: pose.x, y: pose.y, v: emf };
      probe = null;
      return;
    }

    // Climb: probe one direction, wait for a fresh EMF sample, keep what improves.
    if (!probe) {
      const [dx, dy] = dirs[dirIndex];
      move(best.x + dx * step, best.y + dy * step);
      probe = { x: pose.x, y: pose.y, at: now, refresh: dx === 0 && dy === 0 };
      return;
    }
    const fresh = emfAt >= probe.at + SETTLE_MS;
    if (!fresh && now - probe.at < 600) return;
    const v = emf;
    if (probe.refresh) {
      best.v = v;
      dirIndex = 0;
    } else if (v > best.v + 0.005) {
      best = { x: probe.x, y: probe.y, v };
      step = Math.min(step * 1.5, 0.3);
      fails = 0;
    } else {
      fails++;
      dirIndex = (dirIndex + 1) % dirs.length;
      if (fails >= 4) {
        step = Math.max(step / 2, 0.04);
        fails = 0;
      }
    }
    probe = null;
  };

  const timer = setInterval(tick, 1000 / 60);
  return { ok: true, started: true };
}
