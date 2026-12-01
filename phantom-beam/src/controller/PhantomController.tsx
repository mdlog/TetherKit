import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { ControllerState, TetherController } from 'tetherkit-core';
import { ActionButton, ControllerStatusBar, HoldButton, LinkNotice, PoseDot, TouchPad, useSyncState } from 'tetherkit-core/react';
import { GeigerCounter, emfColor, leanFromAim, steadyGlow } from '../audio/GeigerCounter';
import {
  PhantomAction,
  WAVE_TITLES,
  capturedKinds,
  formatTime,
  initialPhantomSync,
  parseHandVoice,
  type EntityKind,
  type ScareKind,
} from '../shared/phantom-protocol';
import { HandVoice } from '../audio/HandVoice';
import { waveCardFor } from './waves';
import { scareFaceUrl } from '../shared/scare-face';
import { CaptureOverlay, SEAL_MS } from './CaptureOverlay';
import { EmfMeter } from './EmfMeter';
import { JarShelf } from './JarShelf';
import { caughtKinds, newCaptures } from './jars';

export interface PhantomControllerProps {
  controller: TetherController;
  state: ControllerState;
}

/** Phone UI styled as a tactical flashlight + EMF reader. */
export function PhantomController({ controller, state }: PhantomControllerProps) {
  const sync = useSyncState(controller, initialPhantomSync);
  const [emf, setEmf] = useState(0);
  const [geiger] = useState(() => new GeigerCounter(controller.feedback));
  const touch = state.inputSource === 'touch';

  useEffect(() => {
    controller.setTouchBehavior({ springBack: false, holdsPrimary: false });
  }, [controller]);

  useEffect(() => {
    geiger.start();
    return () => geiger.stop();
  }, [geiger]);

  // Steer the heartbeat/whisper stereo field with the beam: lean left when you
  // sweep left. Read every frame from the local input, no network round-trip.
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      geiger.setPan(leanFromAim(controller.getPose().nx));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [controller, geiger]);

  useEffect(
    () =>
      controller.onFeedback((event) => {
        if (event.emfIntensity === undefined) return;
        setEmf(event.emfIntensity);
        geiger.setEmf(event.emfIntensity);
      }),
    [controller, geiger],
  );

  // Silence the counter whenever the link drops.
  useEffect(() => {
    if (state.status !== 'connected') {
      setEmf(0);
      geiger.setEmf(0);
    }
  }, [state.status, geiger]);

  // Lock feedback is local to the phone: no extra network round-trip after the sync arrives.
  const wasLocked = useRef(false);
  const chargeMilestone = useRef(0);
  useEffect(() => {
    const acquired = sync.locked && !wasLocked.current;
    if (acquired) {
      // Distinct double pulse: "target acquired". On iPhone this becomes audio + edge glow.
      controller.feedback.vibrate([35, 35, 95], 0.8);
      controller.feedback.synth.play('click', 0.9);
      chargeMilestone.current = 0;
    }
    if (!sync.locked) chargeMilestone.current = 0;
    wasLocked.current = sync.locked;
  }, [controller, sync.locked]);

  useEffect(() => {
    if (!sync.locked || !state.primaryHeld) return;
    const milestone = Math.min(3, Math.floor(sync.progress * 4));
    if (milestone > chargeMilestone.current) {
      chargeMilestone.current = milestone;
      controller.feedback.vibrate([18 + milestone * 10], 0.35 + milestone * 0.12);
    }
  }, [controller, state.primaryHeld, sync.locked, sync.progress]);

  // The UV button unmounts between hunts; make sure it is never left "held".
  const playingNow = sync.phase === 'playing';
  useEffect(() => {
    if (!playingNow) controller.setPrimaryHeld(false);
  }, [controller, playingNow]);

  // Enter starts / restarts the hunt when driving the emulator with a keyboard.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Enter') controller.sendAction(PhantomAction.start);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [controller]);

  // Phone-side jump scare: the host bumps `scare` on every scare; show the face here too.
  const [phoneScare, setPhoneScare] = useState<{ key: number; kind: ScareKind } | null>(null);
  const lastScare = useRef(sync.scare);
  useEffect(() => {
    if (sync.scare === lastScare.current) return;
    lastScare.current = sync.scare;
    if (!sync.scares || sync.scare === 0) return;
    setPhoneScare({ key: Date.now(), kind: sync.scareKind });
  }, [sync.scare, sync.scares, sync.scareKind]);
  useEffect(() => {
    if (!phoneScare) return;
    const id = setTimeout(() => setPhoneScare(null), 900);
    return () => clearTimeout(id);
  }, [phoneScare]);

  // The locked entity's voice plays from this phone's speaker (haunting G4); silent when unlinked.
  const [handVoice] = useState(() => new HandVoice(controller.feedback.synth));
  useEffect(() => () => handVoice.dispose(), [handVoice]);
  const linkedNow = state.status === 'connected';
  useEffect(() => {
    handVoice.update(linkedNow ? parseHandVoice(sync.handVoice) : null);
  }, [handVoice, linkedNow, sync]);

  // Waves (haunting G3): each new wave slides a card in for 1.8 s with one buzz.
  const [waveCard, setWaveCard] = useState<{ key: number; wave: number } | null>(null);
  const lastWave = useRef(0);
  useEffect(() => {
    const { last, show } = waveCardFor(lastWave.current, sync.phase, sync.wave);
    lastWave.current = last;
    if (show === null) return;
    setWaveCard({ key: performance.now(), wave: show });
    controller.feedback.vibrate([120], 0.6);
  }, [controller, sync.phase, sync.wave]);
  useEffect(() => {
    if (!waveCard) return;
    const id = setTimeout(() => setWaveCard(null), 1800);
    return () => clearTimeout(id);
  }, [waveCard]);

  // Captures (haunting G1): every newly banished entity swirls into a jar here, one at a time.
  const captured = caughtKinds(capturedKinds(sync.captured), sync.banished);
  const capturedKey = captured.join(',');
  const seenCaptures = useRef<EntityKind[]>(captured);
  const [captureQueue, setCaptureQueue] = useState<{ key: number; kind: EntityKind }[]>([]);
  useEffect(() => {
    const fresh = newCaptures(seenCaptures.current, captured);
    seenCaptures.current = captured;
    if (fresh.length > 0) setCaptureQueue((queue) => [...queue, ...fresh.map((kind, i) => ({ key: performance.now() + i, kind }))]);
    // `captured` is a new array every render; `capturedKey` is its contents.
  }, [capturedKey]);
  // A new hunt drops whatever the last one still had queued.
  const lastPhase = useRef(sync.phase);
  useEffect(() => {
    const ended = lastPhase.current === 'won' || lastPhase.current === 'lost';
    lastPhase.current = sync.phase;
    if (ended && (sync.phase === 'lobby' || sync.phase === 'playing')) setCaptureQueue([]);
  }, [sync.phase]);
  const capture = captureQueue[0] ?? null;
  const captureDone = useCallback(() => setCaptureQueue((queue) => queue.slice(1)), []);
  // The lid seals with a clunk, a glass ting and a short buzz (all silent when the phone is muted).
  useEffect(() => {
    if (!capture) return;
    const id = setTimeout(() => {
      controller.feedback.synth.thump(0.5, 0, 70);
      controller.feedback.synth.blip(1320, 0.05, 0.18);
      controller.feedback.vibrate([25], 0.5);
    }, SEAL_MS);
    return () => clearTimeout(id);
  }, [capture, controller]);
  // Dev-only automation hook (stripped from production builds): replay a capture.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { __phantomShowCapture?: (kind: EntityKind) => void };
    w.__phantomShowCapture = (kind) => setCaptureQueue((queue) => [...queue, { key: performance.now(), kind }]);
    return () => {
      delete w.__phantomShowCapture;
    };
  }, []);

  const playing = sync.phase === 'playing';
  const ended = sync.phase === 'won' || sync.phase === 'lost';
  const linked = state.status === 'connected';
  const act = { controller, state };
  // The screen itself is a light source in a dark room: UV while surging, blood red on contact.
  const uvOn = playing && state.primaryHeld;
  // Fast Geiger clicks no longer flash the edges (at most 3 flashes a second): the phone glows steadily instead.
  const emfGlow = steadyGlow(emf);
  const lightClass =
    sync.touching && playing ? 'is-touch' : uvOn ? (sync.locked ? 'is-uv is-locked' : 'is-uv') : emfGlow > 0 ? 'is-emf' : '';

  return (
    <div className={`pc ${sync.touching ? 'pc--touching' : ''}`}>
      <div
        className={`pc-light ${lightClass}`}
        style={{ '--pc-progress': String(sync.progress), '--pc-emf-glow': String(emfGlow), '--pc-emf-color': emfColor(emf) } as CSSProperties}
        aria-hidden
      />
      {phoneScare && (
        <div key={phoneScare.key} className="pc-scare" aria-hidden>
          <img src={scareFaceUrl(phoneScare.kind)} alt="" />
        </div>
      )}
      <div className="pc-wave" role="status">
        {waveCard && playing && (
          <p key={waveCard.key} className={`pc-wave__card ${waveCard.wave >= 3 ? 'is-final' : ''}`}>
            {WAVE_TITLES[waveCard.wave]}
          </p>
        )}
      </div>
      <ControllerStatusBar controller={controller} state={state} recenterLabel="Recenter beam" hapticTest muteToggle />
      <LinkNotice controller={controller} state={state} />
      {!linked && (
        <p className="pc-banner">
          {state.status === 'host-left'
            ? 'The desktop page is gone. Reopen it — this phone reconnects automatically.'
            : state.status === 'error'
              ? state.error
              : 'Linking with the corridor…'}
        </p>
      )}

      <EmfMeter emf={emf}>{capture && <CaptureOverlay key={capture.key} kind={capture.kind} onDone={captureDone} />}</EmfMeter>

      <div className="pc-stats">
        <span className={sync.timeLeft <= 10 && playing ? 'is-alert' : ''}>
          <small>TIME</small>
          {formatTime(sync.timeLeft)}
        </span>
        <span>
          <small>SANITY</small>
          {sync.sanity}%
        </span>
        <span>
          <small>PURIFIED</small>
          <JarShelf captured={captured} total={sync.total} />
        </span>
        <span>
          <small>SCORE</small>
          {sync.score}
        </span>
      </div>

      {touch && (
        <TouchPad controller={controller} trackpad className="pc-pad" label="Flashlight trackpad">
          <PoseDot controller={controller} />
          <span className="pc-pad__hint">Drag to sweep the flashlight</span>
        </TouchPad>
      )}
      {!touch && <div className="pc-spacer" />}

      <footer className="pc-footer">
        {sync.phase === 'lobby' && (
          // Never disabled: a tap made while linking is queued and starts the hunt once linked.
          <ActionButton {...act} className="pc-cta" action={PhantomAction.start}>
            START HUNT
          </ActionButton>
        )}
        {ended && (
          <div className="pc-result">
            <strong>{sync.phase === 'won' ? 'AREA PURIFIED' : sync.lostReason === 'time' ? 'TIME’S UP' : 'SANITY LOST'}</strong>
            <span>Score {sync.score}</span>
            <span className="pc-catch">
              <small>YOUR CATCH</small>
              <JarShelf captured={captured} total={sync.total} label={`Your catch: ${captured.length} of ${sync.total}`} />
            </span>
            <ActionButton {...act} className="pc-cta" action={PhantomAction.restart}>
              PLAY AGAIN
            </ActionButton>
          </div>
        )}
        {playing && (
          <HoldButton
            className={`pc-uv ${sync.locked ? 'pc-uv--locked' : ''}`}
            label="HOLD: UV SURGE"
            sublabel={!state.linked ? 'waiting for link' : sync.locked ? 'LOCKED — keep holding' : 'lock the beam on a ghost'}
            progress={sync.progress}
            onHoldChange={(held) => controller.setPrimaryHeld(held)}
            hotkey=" "
            disabled={!state.linked}
          />
        )}
      </footer>
    </div>
  );
}
