/**
 * Chrome flags for every e2e run and for scripts/measure-latency.ts.
 * Software WebGL for the phantom-beam corridor in headless Chrome.
 * WebRtcHideLocalIpsWithMdns off: P2P host candidates work on runners without mDNS.
 */
export const CHROME_ARGS = [
  '--enable-unsafe-swiftshader',
  '--use-angle=swiftshader',
  '--autoplay-policy=no-user-gesture-required',
  '--disable-features=WebRtcHideLocalIpsWithMdns',
];
