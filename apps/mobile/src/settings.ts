/** Player preferences kept on this device: pace, voice callouts, AI voice, animations and tile size. */
import type { AiLevel } from '@mahjong/protocol';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

export interface LobbyPreferences {
  lastTableId?: string;
  bindReminderSnoozedUntil?: number;
}

export interface Settings {
  /** Quick pace: AI players barely pause before moving. */
  fastPace: boolean;
  /** Speak "碰 / 杠 / 胡" aloud with the system voice. */
  voice: boolean;
  /** Call out each discarded tile ("三万", "幺鸡") with the system voice. */
  announceTiles: boolean;
  /** Read the AI characters' table talk aloud with the system voice. */
  aiVoice: boolean;
  /** Pop-in and spring animations (off also follows the system's reduce-motion setting). */
  animations: boolean;
  /** On my turn, mark the tiles whose discard makes the hand ready (听). */
  markReady: boolean;
  /** AI strength at the practice table; null = the usual mix. */
  privateAiLevel: AiLevel | null;
  practiceAiLevel: AiLevel | null;
  /** Tile size multiplier at the table. */
  tileScale: number;
  /** Do not infer ownership of older, device-wide stake choices. */
  lobbyByPlayer: Record<string, LobbyPreferences>;
}

export const TILE_SCALES = [0.85, 1, 1.15] as const;

const KEY = 'mahjong.settings';
let settings: Settings = { fastPace: false, voice: true, announceTiles: false, aiVoice: false, practiceAiLevel: null, privateAiLevel: null, markReady: true, animations: true, tileScale: 1, lobbyByPlayer: {} };
const listeners = new Set<(s: Settings) => void>();
let loading: Promise<void> | null = null;

function load(): Promise<void> {
  loading ??= (async () => {
    try {
      const stored = await AsyncStorage.getItem(KEY);
      if (stored) settings = { ...settings, ...(JSON.parse(stored) as Partial<Settings>) };
    } catch {
      // Defaults.
    }
    listeners.forEach((l) => l(settings));
  })();
  return loading;
}
void load();

/** Current settings, for code outside React (e.g. animations). */
export function getSettings(): Settings {
  return settings;
}

export function updateSettings(patch: Partial<Settings>): void {
  settings = { ...settings, ...patch };
  listeners.forEach((l) => l(settings));
  void AsyncStorage.setItem(KEY, JSON.stringify(settings)).catch(() => undefined);
}

export function updateLobbyPreferences(playerId: string, patch: LobbyPreferences): void {
  const recent = Object.entries(settings.lobbyByPlayer).filter(([id]) => id !== playerId).slice(-7);
  updateSettings({ lobbyByPlayer: {
    ...Object.fromEntries(recent),
    [playerId]: { ...settings.lobbyByPlayer[playerId], ...patch },
  } });
}

export function clearLobbyPreferences(playerId: string): void {
  const lobbyByPlayer = { ...settings.lobbyByPlayer };
  delete lobbyByPlayer[playerId];
  updateSettings({ lobbyByPlayer });
}

export function useSettings(): Settings {
  const [s, setS] = useState(settings);
  useEffect(() => {
    listeners.add(setS);
    void load();
    return () => {
      listeners.delete(setS);
    };
  }, []);
  return s;
}
