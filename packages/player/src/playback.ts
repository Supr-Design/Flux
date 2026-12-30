import type { PlayerConfig, PlayerInstance } from '@flux/core';
import { mountPlayer } from './playerRuntime';

/** A video element and the playback API for applications providing their own UI. */
export function createPlayer(target: string | HTMLElement,
  config: Omit<PlayerConfig, 'ui' | 'analytics' | 'devtools' | 'theme'>): PlayerInstance {
  return mountPlayer(target, config);
}
