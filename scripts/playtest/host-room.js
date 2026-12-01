// browser_evaluate on the HOST tab. Returns the pairing link the QR encodes, once the room exists.
() => {
  const key = Object.keys(sessionStorage).find((k) => /^tetherkit:[\w.-]+:room$/.test(k));
  const code = document.querySelector('.tk-card__code')?.textContent?.trim() ?? null;
  let room = null;
  try {
    room = key ? JSON.parse(sessionStorage.getItem(key) ?? 'null') : null;
  } catch {
    room = null;
  }
  if (!room || typeof room.roomId !== 'string') return { ready: false, code };
  const url = new URL('/control', location.origin);
  url.searchParams.set('room', room.roomId);
  if (typeof room.token === 'string') url.searchParams.set('token', room.token);
  return { ready: true, app: key.split(':')[1], code, joinUrl: url.href };
}
