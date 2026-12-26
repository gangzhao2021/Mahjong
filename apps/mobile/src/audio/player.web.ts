import { Asset } from 'expo-asset';
import type { AudioPlayer } from 'expo-audio';

type Clip = Pick<AudioPlayer, 'loop' | 'volume' | 'currentTime' | 'playing' | 'play' | 'pause' | 'seekTo' | 'remove'>;

/** Own the play promise on web. A quick pause during loading rejects it with AbortError. */
export function createPlayer(source: number | string): Clip {
  const media = new Audio(Asset.fromModule(source).uri);
  return {
    get loop() { return media.loop; },
    set loop(value) { media.loop = value; },
    get volume() { return media.volume; },
    set volume(value) { media.volume = value; },
    get currentTime() { return media.currentTime; },
    get playing() { return !media.paused && !media.ended; },
    play() { void media.play().catch(() => undefined); },
    pause() { media.pause(); },
    async seekTo(seconds) { media.currentTime = seconds; },
    remove() {
      media.pause();
      media.removeAttribute('src');
      media.load();
    },
  };
}
