import Snd from 'snd-lib';

const SOUND_MUTED_KEY = 'loopchat_sound_muted';
const DEFAULT_KIT = Snd.KITS.SND01;

let sndInstance: Snd | null = null;
let loadPromise: Promise<void> | null = null;
let isKitLoaded = false;
let isHardwareWarmed = false;
let unlockListenersAttached = false;
let keepAliveNodes: { osc: OscillatorNode; gain: GainNode } | null = null;
const lastPlayedMap: Record<string, number> = {};

interface InternalAudioSourceClass {
  _isActive?: boolean;
  activate?: () => void;
  _ctx?: AudioContext | null;
}

function getSndInstance(): Snd | null {
  if (typeof window === 'undefined') return null;

  if (!sndInstance) {
    sndInstance = new Snd({
      easySetup: false,
      muteOnWindowBlur: false,
    });
  }
  return sndInstance;
}

function getAudioSourceClass(snd: Snd): InternalAudioSourceClass | null {
  return (
    (
      snd as unknown as {
        _soundKit?: {
          _audioSrc?: {
            constructor?: InternalAudioSourceClass;
          };
        };
      }
    )._soundKit?._audioSrc?.constructor || null
  );
}

/**
 * Plays an inaudible 1-sample buffer to wake mobile speaker DAC hardware
 * before the user types their first character.
 */
function warmUpHardware(ctx: AudioContext | null | undefined, force = false): void {
  if (!ctx || (!force && isHardwareWarmed) || ctx.state !== 'running') return;
  try {
    const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
    isHardwareWarmed = true;
  } catch {
    // Ignore hardware warmup errors
  }
}

export function isSoundMuted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SOUND_MUTED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setSoundMuted(muted: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOUND_MUTED_KEY, String(muted));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

/**
 * Wake & resume WebAudio cleanly on tap/focus so mobile AudioContext & sprite decode
 * finish before the user presses their first key in the chat input.
 */
export function wakeSounds(forceWarm = false): void {
  if (typeof window === 'undefined') return;
  const snd = getSndInstance();
  if (!snd) return;

  if (!loadPromise) {
    loadPromise = snd
      .load(DEFAULT_KIT)
      .then(() => {
        isKitLoaded = true;
      })
      .catch((err) => {
        console.warn('Failed to preload snd-lib kit:', err);
        loadPromise = null;
      });
  }

  try {
    const audioCls = getAudioSourceClass(snd);
    if (audioCls && !audioCls._isActive) {
      audioCls.activate?.();
    }
    const ctx = audioCls?._ctx;
    if (ctx) {
      if (ctx.state !== 'running') {
        void ctx.resume().then(() => warmUpHardware(ctx, forceWarm)).catch(() => {});
      } else {
        warmUpHardware(ctx, forceWarm);
      }
    }
  } catch {
    // Ignore autoplay errors prior to user interaction
  }
}

/**
 * Keep mobile audio hardware mixer active strictly while the chat input is focused,
 * preventing iOS/Android speaker standby latency (~30-60ms) between keystrokes.
 */
export function startTypingAudioSession(): void {
  if (typeof window === 'undefined' || isSoundMuted()) return;
  wakeSounds(true);

  const snd = getSndInstance();
  const ctx = snd ? getAudioSourceClass(snd)?._ctx : null;
  if (!ctx || keepAliveNodes) return;

  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 1;
    // Sub-audible -100dB signal keeps CoreAudio/AAudio output hardware awake without any audible sound
    gain.gain.value = 0.00001;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    keepAliveNodes = { osc, gain };
  } catch {
    // Ignore errors before AudioContext unlock
  }
}

export function stopTypingAudioSession(): void {
  if (!keepAliveNodes) return;
  try {
    keepAliveNodes.osc.stop();
    keepAliveNodes.osc.disconnect();
    keepAliveNodes.gain.disconnect();
  } catch {
    // Ignore cleanup errors if context was already closed
  }
  keepAliveNodes = null;
}

/**
 * Initialize and preload snd.dev Kit 01 (Sine - crisp Apple-like UI tones).
 * Attaches capture-phase interaction listeners so MP3 sprite decode starts immediately
 * on the user's very first touch/click/keystroke anywhere on the page.
 */
export function initSounds(): void {
  if (typeof window === 'undefined') return;
  const snd = getSndInstance();
  if (!snd) return;

  if (!loadPromise) {
    loadPromise = snd
      .load(DEFAULT_KIT)
      .then(() => {
        isKitLoaded = true;
      })
      .catch((err) => {
        console.warn('Failed to preload snd-lib kit:', err);
        loadPromise = null;
      });
  }

  if (!unlockListenersAttached) {
    unlockListenersAttached = true;
    const handleFirstGesture = () => {
      wakeSounds();
    };
    window.addEventListener('pointerdown', handleFirstGesture, { capture: true, passive: true });
    window.addEventListener('touchstart', handleFirstGesture, { capture: true, passive: true });
    window.addEventListener('keydown', handleFirstGesture, { capture: true, passive: true });
  }
}

function canPlay(cueKey: string, cooldownMs: number): boolean {
  if (typeof window === 'undefined' || isSoundMuted()) return false;
  const now = Date.now();
  const prev = lastPlayedMap[cueKey] || 0;
  if (now - prev < cooldownMs) return false;
  lastPlayedMap[cueKey] = now;
  return true;
}

function invokePlay(snd: Snd, playFn: (snd: Snd) => void): void {
  try {
    const audioCls = getAudioSourceClass(snd);
    if (audioCls && !audioCls._isActive) {
      audioCls.activate?.();
    }
    const ctx = audioCls?._ctx;
    if (ctx && ctx.state !== 'running') {
      void ctx.resume().catch(() => {});
    }
    // Allow incoming chimes even when another desktop window temporarily holds focus
    (snd as unknown as { _isWindowBlurred?: boolean })._isWindowBlurred = false;
    playFn(snd);
  } catch {
    // Silently ignore browser autoplay blocks prior to first user interaction
  }
}

function runPlay(cueKey: string, cooldownMs: number, playFn: (snd: Snd) => void): void {
  if (!canPlay(cueKey, cooldownMs)) return;

  const snd = getSndInstance();
  if (!snd) return;

  // Synchronous zero-overhead path once SND01 is loaded (critical for low-latency mobile typing)
  if (isKitLoaded) {
    invokePlay(snd, playFn);
    return;
  }

  if (!loadPromise) {
    initSounds();
  }
  if (loadPromise) {
    void loadPromise.then(() => invokePlay(snd, playFn));
  }
}

export function playKeyTypeSound(): void {
  runPlay('key_type', 45, (snd) => {
    snd.playType({ volume: 0.45 });
  });
}

export function playMessageSentSound(): void {
  runPlay('message_sent', 80, (snd) => {
    snd.playTap({ volume: 0.75 });
  });
}

export function playMessageReceivedSound(): void {
  runPlay('message_received', 150, (snd) => {
    snd.playCelebration({ volume: 0.85 });
  });
}

export function playFriendRequestSentSound(): void {
  runPlay('request_sent', 150, (snd) => {
    snd.playToggleOn({ volume: 0.8 });
  });
}

export function playFriendRequestAcceptedSound(): void {
  runPlay('request_accepted', 200, (snd) => {
    snd.playTransitionUp({ volume: 0.85 });
  });
}

export function playFriendRequestReceivedSound(): void {
  runPlay('request_received', 200, (snd) => {
    snd.playCaution({ volume: 0.8 });
  });
}

let callRingInterval: ReturnType<typeof setInterval> | null = null;
let callAudioCtx: AudioContext | null = null;

function getCallAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!callAudioCtx) {
    callAudioCtx = new Ctx();
  }
  if (callAudioCtx.state === 'suspended') {
    callAudioCtx.resume().catch(() => {});
  }
  return callAudioCtx;
}

function playTone(
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  gainValue = 0.25,
  waveType: OscillatorType = 'sine'
): void {
  const ctx = getCallAudioContext();
  if (!ctx) return;
  try {
    const start = ctx.currentTime + startOffsetSec;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = waveType;
    osc.frequency.setValueAtTime(freq, start);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2200, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(gainValue, start + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(start);
    osc.stop(start + durationSec + 0.03);
  } catch {
    // ignore audio context restrictions
  }
}

export function stopCallRingtone(): void {
  if (callRingInterval) {
    clearInterval(callRingInterval);
    callRingInterval = null;
  }
}

export function startOutgoingRingtone(): void {
  stopCallRingtone();
  const playBurst = () => {
    // Smooth, warm standard ringback tone
    playTone(440, 0, 0.9, 0.2, 'sine');
    playTone(480, 0, 0.9, 0.18, 'sine');
  };
  playBurst();
  callRingInterval = setInterval(playBurst, 3000);
}

export function startIncomingRingtone(): void {
  stopCallRingtone();
  const playChime = () => {
    // Warm, soothing bell-like arpeggio (E5 -> G#5 -> B5 -> E6)
    playTone(659.25, 0.0, 0.45, 0.28, 'sine');
    playTone(830.61, 0.18, 0.45, 0.28, 'sine');
    playTone(987.77, 0.36, 0.45, 0.28, 'sine');
    playTone(1318.51, 0.54, 0.75, 0.3, 'sine');
  };
  playChime();
  callRingInterval = setInterval(playChime, 2400);
}

export function playCallConnectedSound(): void {
  stopCallRingtone();
  playTone(659.25, 0, 0.22, 0.24, 'sine');
  playTone(987.77, 0.1, 0.35, 0.26, 'sine');
}

export function playCallDeclinedSound(): void {
  stopCallRingtone();
  playTone(440.0, 0, 0.22, 0.24, 'sine');
  playTone(329.63, 0.14, 0.38, 0.24, 'sine');
}
