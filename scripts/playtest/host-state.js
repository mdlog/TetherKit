// browser_evaluate on the HOST tab. A read-only snapshot of what the desktop shows.
() => {
  const text = (selector) => document.querySelector(selector)?.innerText?.replace(/\s+/g, ' ').trim() ?? null;
  let laserPixels = null;
  const laser = document.querySelector('canvas.laser-overlay');
  if (laser instanceof HTMLCanvasElement && laser.width > 0 && laser.height > 0) {
    const data = laser.getContext('2d')?.getImageData(0, 0, laser.width, laser.height).data;
    if (data) {
      laserPixels = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 16) laserPixels++;
    }
  }
  return {
    hudBadge: text('.tk-hud .tk-badge'),
    hud: text('.tk-hud'),
    pairingCard: text('.tk-card'),
    // tether-deck
    slideCounter: text('.deck-toolbar__count'),
    laserPixels,
    // phantom-beam
    stats: text('.pb-stats'),
    overlay: text('.pb-overlay'),
  };
}
