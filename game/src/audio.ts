import type { Howl as HowlT } from "howler";
import { SKIN, SOUND_EVENTS, type SoundEvent } from "./skin";

// The sound events, and the file each plays, come from the skin (src/skin/).
export const SFX = SOUND_EVENTS;
export type Sfx = SoundEvent;

const sounds = new Map<Sfx, HowlT>();
let volume = 1;
let howler: Promise<typeof import("howler")> | undefined;

/**
 * Loads the audio library and the sounds. A browser plays nothing before the player's first click or key, so
 * nothing is fetched before then either: the first load of the page carries no audio at all.
 */
function load() {
  howler ??= import("howler").then((h) => {
    h.Howler.volume(volume);
    for (const name of SFX) sounds.set(name, new h.Howl({ src: [SKIN.sounds[name]], preload: true }));
    return h;
  });
  return howler;
}

export function initAudio() {
  const first = () => {
    removeEventListener("pointerdown", first, true);
    removeEventListener("keydown", first, true);
    void load();
  };
  addEventListener("pointerdown", first, true);
  addEventListener("keydown", first, true);
}

export function setVolume(v: number) {
  volume = v;
  void howler?.then((h) => h.Howler.volume(v));
}

/** Plays a sound; `pitch` > 1 raises it (used to climb through a scoring sequence). */
export function sfx(name: Sfx, pitch = 1) {
  const s = sounds.get(name);
  if (!s) {
    // Not loaded yet (no click so far, or still arriving): this one is skipped, the next plays.
    void load();
    return;
  }
  const id = s.play();
  if (pitch !== 1) s.rate(pitch, id);
}
