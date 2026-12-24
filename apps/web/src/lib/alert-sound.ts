'use client';

/**
 * The alert chime.
 *
 * Two short tones ship with the app (public/sounds): «hint», one soft note, and «beepbeep», two. A
 * new alert plays the tone its rule asks for.
 *
 * Browsers refuse to start audio before the person has interacted with the page, so the sound is
 * armed on the first click or keypress and the AudioContext is created then. Until that happens a
 * chime is dropped rather than thrown: the toast still shows, and the next alert after the first
 * touch is heard. The mute switch is the operator's, kept per browser, and it outlives a reload.
 */

const MUTE_KEY = 'awcit.alerts.muted';
const SOUNDS: Record<string, string> = {
  hint: '/sounds/alert-hint.wav',
  beepbeep: '/sounds/alert-beepbeep.wav',
};

type Ctx = { audio: AudioContext | null; armed: boolean; buffers: Map<string, AudioBuffer> };

const state: Ctx = { audio: null, armed: false, buffers: new Map() };

/** Whether the operator has switched the chime off. */
export function isMuted(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(MUTE_KEY) === '1';
}

export function setMuted(muted: boolean): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  window.dispatchEvent(new Event('awcit:alert-sound'));
}

/**
 * Arms the chime on the first interaction. Called once from the app frame; it is idempotent, and it
 * listens on both a pointer and a key so a keyboard-only operator is covered too.
 */
export function armAlertSound(): void {
  if (typeof window === 'undefined' || state.armed) return;
  state.armed = true;
  const unlock = () => {
    if (!state.audio) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) state.audio = new Ctor();
    }
    void state.audio?.resume();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
}

/** Plays one tone. Silent when muted, when the page has not been touched yet, or when it cannot. */
export function playAlertSound(kind: string | null | undefined): void {
  if (typeof window === 'undefined' || isMuted()) return;
  const audio = state.audio;
  if (!audio || audio.state !== 'running') return;
  const file = SOUNDS[kind ?? 'hint'] ?? SOUNDS.hint;
  const cached = state.buffers.get(file);
  if (cached) {
    const source = audio.createBufferSource();
    source.buffer = cached;
    source.connect(audio.destination);
    source.start();
    return;
  }
  fetch(file)
    .then((response) => response.arrayBuffer())
    .then((data) => audio.decodeAudioData(data))
    .then((buffer) => {
      state.buffers.set(file, buffer);
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.connect(audio.destination);
      source.start();
    })
    .catch(() => undefined);
}
