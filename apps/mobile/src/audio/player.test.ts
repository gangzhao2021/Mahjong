import { afterEach, expect, it, vi } from 'vitest';
import { createPlayer } from './player.web';

vi.mock('expo-asset', () => ({ Asset: { fromModule: () => ({ uri: 'tap.wav' }) } }));

afterEach(() => vi.unstubAllGlobals());

it('handles an interrupted web play promise and releases the source on exit', async () => {
  let abort!: () => void;
  const play = vi.fn(() => new Promise<void>((_, reject) => {
    abort = () => reject(new DOMException('Playback interrupted', 'AbortError'));
  }));
  const removeAttribute = vi.fn();
  const load = vi.fn();
  vi.stubGlobal('Audio', class {
    play = play;
    pause = () => abort();
    removeAttribute = removeAttribute;
    load = load;
  });
  const clip = createPlayer(1);
  clip.play();
  clip.pause();
  await clip.seekTo(0);
  clip.play();
  clip.remove();
  expect(play).toHaveBeenCalledTimes(2);
  expect(removeAttribute).toHaveBeenCalledWith('src');
  expect(load).toHaveBeenCalledOnce();
});
