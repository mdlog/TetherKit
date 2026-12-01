// browser_evaluate on the PHONE tab (/control?room=…&token=…, dev build).
// Installs a recorder for everything the host sends back, then taps "Connect & Enable Sensors".
// Returns at once; read progress with phone-state.js.
() => {
  const c = window.__tetherController;
  if (!c) return { ok: false, error: 'window.__tetherController is missing: open the dev build of the /control page first.' };
  if (window.__playtest) return { ok: false, error: 'Already connected once in this tab.' };
  const pt = { t0: performance.now(), linkMs: null, events: [], sync: {}, statusLog: [] };
  window.__playtest = pt;
  const now = () => Math.round(performance.now() - pt.t0);
  c.onFeedback((e) => {
    pt.events.push({
      t: now(),
      emf: typeof e.emfIntensity === 'number' ? e.emfIntensity : undefined,
      vib: e.vibratePattern,
      cue: e.audioCue,
      sync: e.syncState ? Object.keys(e.syncState).length : 0,
    });
    if (e.syncState) Object.assign(pt.sync, e.syncState);
  });
  const record = () => {
    const s = c.getState();
    const last = pt.statusLog[pt.statusLog.length - 1];
    if (!last || last.status !== s.status || last.transport !== s.transport) {
      pt.statusLog.push({ t: now(), status: s.status, transport: s.transport, error: s.error ?? undefined });
    }
    if (s.status === 'connected' && pt.linkMs === null) pt.linkMs = now();
  };
  c.subscribe(record);
  record();
  const button = [...document.querySelectorAll('button')].find((b) => /Connect & Enable Sensors/.test(b.textContent ?? ''));
  if (!button) return { ok: false, error: 'No "Connect & Enable Sensors" button on this page.' };
  button.click();
  return { ok: true, started: true };
}
