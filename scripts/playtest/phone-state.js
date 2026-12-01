// browser_evaluate on the PHONE tab. Link state, feedback counts and the merged syncState so far.
() => {
  const c = window.__tetherController;
  const pt = window.__playtest;
  if (!c || !pt) return { ok: false, error: 'Run phone-connect.js first.' };
  const s = c.getState();
  const events = pt.events;
  const emf = events.filter((e) => typeof e.emf === 'number').map((e) => e.emf);
  const vibration = events.filter((e) => Array.isArray(e.vib));
  const audioCues = {};
  for (const e of events) if (e.cue) audioCues[e.cue] = (audioCues[e.cue] ?? 0) + 1;
  let emfMin = null;
  let emfMax = null;
  for (const v of emf) {
    emfMin = emfMin === null ? v : Math.min(emfMin, v);
    emfMax = emfMax === null ? v : Math.max(emfMax, v);
  }
  return {
    ok: true,
    status: s.status,
    transport: s.transport,
    error: s.error,
    linkMs: pt.linkMs,
    statusLog: pt.statusLog.slice(-12),
    feedback: {
      total: events.length,
      emf: { n: emf.length, min: emfMin, max: emfMax },
      vibration: { n: vibration.length, last: vibration.slice(-5).map((e) => e.vib) },
      audioCues,
      syncUpdates: events.filter((e) => e.sync > 0).length,
    },
    sync: pt.sync,
    seek: window.__ptSeek ? { running: window.__ptSeek.running, ...window.__ptSeek.summary } : null,
  };
}
