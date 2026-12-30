import type { PlayerConfig, PlayerInstance } from '@flux/core';
import { mountPlayer } from './playerRuntime';
import { DefaultUI } from '@flux/ui-default';
import { KeyboardShortcuts } from '@flux/ui-headless';
import { applyTheme } from '@flux/theme-engine';
import { AnalyticsObserver } from '@flux/analytics';
import { DevToolsOverlay } from '@flux/devtools';

export function createPlayer(target: string | HTMLElement, config: PlayerConfig): PlayerInstance {
  return mountPlayer(target, config, { DefaultUI, KeyboardShortcuts, applyTheme, AnalyticsObserver, DevToolsOverlay });
}
