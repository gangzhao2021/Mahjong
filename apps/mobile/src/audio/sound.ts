/**
 * Sound effects and background music (PRD §17). Players are created once
 * and reused; failures (e.g. browser autoplay rules) are ignored — sound is
 * never allowed to break the game.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { createPlayer } from './player';
import * as Haptics from 'expo-haptics';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { MUSIC, SOURCES, type Sfx } from './sources';

export interface SoundSettings {
  effects: boolean;
  music: boolean;
  muted: boolean;
  haptics: boolean;
}

const KEY = 'mahjong.sound';
let settings: SoundSettings = { effects: true, music: true, muted: false, haptics: false };
const listeners = new Set<() => void>();
const silence = new Set<() => void>();
const players = new Map<string, AudioPlayer>();
const pending = new Map<AudioPlayer, symbol>();
const lastPlayed = new Map<Sfx, number>();
let music: AudioPlayer | null = null;
let musicPlaying = false;
let wanted = false;
let speaking = false;
let active = false;
let resumedAt = 0;
let unlocked = Platform.OS !== 'web';
let loaded = false;
let ready: Promise<void> | undefined;
let writes = Promise.resolve();
let settlement: ReturnType<typeof setTimeout> | undefined;
let lastPulse = -Infinity;

function init() {
  return ready ??= (async () => {
    try {
      const stored = await AsyncStorage.getItem(KEY);
      if (stored) settings = { ...settings, ...JSON.parse(stored) };
    } catch {
      // Keep defaults when device storage is unavailable.
    }
    await setAudioModeAsync({
      playsInSilentMode: false, interruptionMode: 'mixWithOthers', shouldPlayInBackground: false,
    }).catch(() => undefined);
    loaded = true;
    listeners.forEach(notify => notify());
    applyMusic();
  })();
}

function audible() {
  return loaded && active && unlocked && !settings.muted;
}

export function freshFeedback(at: number) {
  return active && at > 0 && at >= resumedAt && Date.now() - at < 1500;
}

function applyMusic() {
  try {
    if (!audible() || !wanted || !settings.music) {
      if (musicPlaying) music?.pause();
      musicPlaying = false;
      return;
    }
    if (!music) {
      music = createPlayer(MUSIC);
      music.loop = true;
    }
    music.volume = speaking ? 0.12 : 0.35;
    if (!musicPlaying) {
      music.play();
      musicPlaying = true;
    }
  } catch {
    // Audio is optional on every platform.
  }
}

export function setSpeaking(value: boolean) {
  speaking = value;
  if (music) applyMusic();
}

export function canSpeak() {
  return audible();
}

export function onSilence(stop: () => void) {
  silence.add(stop);
  return () => { silence.delete(stop); };
}

function stopEffects() {
  clearTimeout(settlement);
  pending.clear();
  lastPlayed.clear();
  for (const player of players.values()) {
    try { player.pause(); } catch { /* Player already released. */ }
  }
}

export function stopTableFeedback() {
  stopEffects();
  silence.forEach(stop => stop());
}

function foreground(value: boolean) {
  if (active === value) return;
  active = value;
  if (!active) stopTableFeedback();
  else resumedAt = Date.now();
  applyMusic();
}

/** The app owns one session, including language remounts and browser gesture unlock. */
export function startAudioSession() {
  const unlock = () => {
    if (unlocked && (!musicPlaying || music?.playing)) return;
    musicPlaying = false;
    unlocked = true;
    applyMusic();
  };
  const web = Platform.OS === 'web' && typeof document !== 'undefined' ? document : null;
  web?.addEventListener('pointerup', unlock, true);
  web?.addEventListener('keydown', unlock, true);
  foreground(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const sub = AppState.addEventListener('change', state => foreground(state === 'active'));
  void init();
  return () => {
    sub.remove();
    web?.removeEventListener('pointerup', unlock, true);
    web?.removeEventListener('keydown', unlock, true);
    wanted = false;
    foreground(false);
    for (const player of players.values()) {
      try { player.remove(); } catch { /* Already released. */ }
    }
    players.clear();
    try { music?.remove(); } catch { /* Already released. */ }
    music = null;
    musicPlaying = false;
  };
}

export function useAudioSession(musicWanted: boolean) {
  useEffect(startAudioSession, []);
  useEffect(() => {
    wanted = musicWanted;
    applyMusic();
  }, [musicWanted]);
}

function effect(name: Sfx, index: number) {
  const key = name + index;
  let player = players.get(key);
  if (!player) {
    player = createPlayer(SOURCES[name][index]);
    players.set(key, player);
  }
  return player;
}

export function warmTableSounds() {
  if (!loaded || !active || settings.muted || !settings.effects) return;
  try {
    for (const name of ['tap', 'draw', 'discard'] as const) effect(name, 0);
  } catch { /* Try again on demand. */ }
}

export function playSfx(name: Sfx, volume = 1) {
  if (!audible() || !settings.effects) return;
  const now = Date.now();
  if (now - (lastPlayed.get(name) ?? -Infinity) < 75) return;
  try {
    const index = lastPlayed.has(name) ? Math.floor(Math.random() * SOURCES[name].length) : 0;
    lastPlayed.set(name, now);
    const player = effect(name, index);
    player.volume = volume;
    if (!player.playing && !player.currentTime && !pending.has(player)) {
      player.play();
      return;
    }
    // Never resume the tail of a clip or play a late seek after mute/unmount.
    const request = Symbol();
    pending.set(player, request);
    player.pause();
    void player.seekTo(0).then(() => {
      if (pending.get(player) !== request) return;
      pending.delete(player);
      if (audible() && settings.effects && Date.now() - now < 300) player.play();
    }).catch(() => {
      if (pending.get(player) === request) pending.delete(player);
    });
  } catch { /* No audio device. */ }
}

export function settle(delta: number, delay: number) {
  clearTimeout(settlement);
  if (!delta || !audible() || !settings.effects) return;
  const due = Date.now() + delay;
  settlement = setTimeout(() => {
    if (Date.now() - due < 350) playSfx(delta > 0 ? 'settleWin' : 'settleLose', 0.8);
  }, delay);
}

/** Tactile confirmation is independent of sound. Never pulse for remote players. */
export function pulse(kind: 'select' | 'confirm') {
  const now = Date.now();
  if (!active || !settings.haptics || now - lastPulse < 80) return;
  lastPulse = now;
  const task = Platform.OS === 'android'
    ? Haptics.performAndroidHapticsAsync(kind === 'select' ? Haptics.AndroidHaptics.Segment_Tick : Haptics.AndroidHaptics.Confirm)
    : kind === 'select' ? Haptics.selectionAsync() : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  void task.catch(() => undefined);
}

export async function updateSoundSettings(patch: Partial<SoundSettings>) {
  if (!loaded) await init();
  settings = { ...settings, ...patch };
  if (settings.muted) stopTableFeedback();
  else if (!settings.effects) stopEffects();
  applyMusic();
  listeners.forEach(notify => notify());
  if (patch.haptics) pulse('select');
  const value = JSON.stringify(settings);
  writes = writes.then(() => AsyncStorage.setItem(KEY, value)).catch(() => undefined);
  await writes;
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

const read = () => settings;
export function useSoundSettings() {
  return useSyncExternalStore(subscribe, read, read);
}
