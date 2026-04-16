import { PlayerConfig, PlayerInstance, SourceType } from '@flux/core';
import { createPlayer } from './createPlayer';

export interface FluxAutoInitOptions {
  selector?: string;
  root?: ParentNode;
}

const DEFAULT_SELECTOR = '[data-flux-player]';

const parseBoolean = (value: string | null): boolean | undefined => {
  if (value === null) return undefined;
  return value === 'true' || value === '1';
};

const readConfigFromNode = (node: HTMLElement): PlayerConfig => {
  const src = node.getAttribute('data-src');
  if (!src) {
    throw new Error('Missing data-src for data-flux-player element.');
  }

  const type = (node.getAttribute('data-type') || 'auto') as SourceType;
  const poster = node.getAttribute('data-poster') || undefined;
  const thumbnailVtt = node.getAttribute('data-thumbnail-vtt') || undefined;
  const theme = node.getAttribute('data-theme') || 'dark';
  const startupMode = (node.getAttribute('data-startup-mode') || 'fast-first-frame') as 'balanced' | 'fast-first-frame';

  return {
    source: {
      src,
      type,
      poster,
      thumbnailVtt,
      autoplay: parseBoolean(node.getAttribute('data-autoplay')),
      muted: parseBoolean(node.getAttribute('data-muted'))
    },
    theme,
    performance: {
      startupMode
    }
  };
};

export const autoInitFluxPlayers = (options: FluxAutoInitOptions = {}): PlayerInstance[] => {
  const selector = options.selector || DEFAULT_SELECTOR;
  const root = options.root || document;
  const nodes = Array.from(root.querySelectorAll(selector)).filter((el): el is HTMLElement => el instanceof HTMLElement);

  const instances: PlayerInstance[] = [];
  for (const node of nodes) {
    if (node.dataset.fluxMounted === 'true') {
      continue;
    }

    const config = readConfigFromNode(node);
    const instance = createPlayer(node, config);
    instances.push(instance);
    node.dataset.fluxMounted = 'true';
  }

  return instances;
};

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const shouldAutoInit = (window as any).__FLUX_AUTO_INIT__ !== false;
  if (shouldAutoInit) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => autoInitFluxPlayers(), { once: true });
    } else {
      autoInitFluxPlayers();
    }
  }
}
