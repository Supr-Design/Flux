import { 
  CorePlayerController, 
  PlayerConfig, 
  PlayerInstance, 
  PlayerSource,
  detectSourceType
} from '@flux/core';
import { NativeEngine } from '@flux/engine-native';
import { DefaultUI } from '@flux/ui-default';
import { KeyboardShortcuts } from '@flux/ui-headless';
import { applyTheme } from '@flux/theme-engine';
import { AnalyticsObserver } from '@flux/analytics';
import { DevToolsOverlay } from '@flux/devtools';

const mountedTargets = new WeakSet<HTMLElement>();

export function createPlayer(target: string | HTMLElement, config: PlayerConfig): PlayerInstance {
  const core = new CorePlayerController();

  const containerEl = typeof target === 'string' ? document.querySelector(target) as HTMLElement : target;
  if (!containerEl) {
    throw new Error('Player target element not found');
  }
  if (mountedTargets.has(containerEl)) {
    throw new Error('Player target already mounted. Destroy previous instance before creating a new one.');
  }
  mountedTargets.add(containerEl);

  // Register Engines out of the box
  core.registry.register(new NativeEngine());

  let hlsRegistered = false;
  let dashRegistered = false;

  let ui: DefaultUI | null = null;
  let keyboard: KeyboardShortcuts | null = null;
  let analyticsObserver: AnalyticsObserver | null = null;
  let devtools: DevToolsOverlay | null = null;

  // Mount UI unless headless
  if (!config.ui?.headless) {
    ui = new DefaultUI(core, target, config.ui);
  }

  if (containerEl) {
    // Determine theme
    applyTheme(containerEl.querySelector('.flux-player-wrapper') || containerEl, config.theme || 'dark');
    
    // Keyboard bindings
    keyboard = new KeyboardShortcuts(core, containerEl);
  }

  if (config.analytics) {
    analyticsObserver = new AnalyticsObserver(core, config.analytics.adapter);
  }

  if (config.devtools) {
    devtools = new DevToolsOverlay(core, containerEl || document.body);
  }

  const ensureEngineRegistered = async (source: PlayerSource) => {
    const detected = source.type && source.type !== 'auto' ? source.type : detectSourceType(source.src, source.mimeType);
    if ((detected === 'hls' || detected === 'auto') && !hlsRegistered) {
      try {
        const mod = await import('@flux/engine-hls');
        core.registry.register(new mod.HlsEngine());
        hlsRegistered = true;
      } catch (error) {
        console.warn('Failed to lazy load HLS engine', error);
      }
    }
    if ((detected === 'dash' || detected === 'auto') && !dashRegistered) {
      try {
        const mod = await import('@flux/engine-dash');
        core.registry.register(new mod.DashEngine());
        dashRegistered = true;
      } catch (error) {
        console.warn('Failed to lazy load DASH engine', error);
      }
    }
  };

  let destroyed = false;

  // Auto-load source if provided
  const bootstrapLoad = async () => {
    if (config.source) {
      try {
        await ensureEngineRegistered(config.source);
        await core.load(config.source);
      } catch (err: any) {
        console.error('Autoload failed', err);
      }
    }
  };
  void bootstrapLoad();

  // Wrap PlayerInstance for API surface
  const instance: PlayerInstance = {
    load: async (source: PlayerSource) => {
      await ensureEngineRegistered(source);
      return core.load(source);
    },
    play: () => core.play(),
    pause: () => core.pause(),
    destroy: async () => {
      if (destroyed) {
        return;
      }
      destroyed = true;
      if (ui) ui.destroy();
      if (keyboard) keyboard.destroy();
      if (analyticsObserver) analyticsObserver.destroy();
      if (devtools) devtools.destroy();
      await core.destroy();
      mountedTargets.delete(containerEl);
    },
    seek: (time: number) => core.seek(time),
    setVolume: (volume: number) => core.setVolume(volume),
    setMuted: (muted: boolean) => core.setMuted(muted),
    setPlaybackRate: (rate: number) => core.setPlaybackRate(rate),
    setTheme: (theme: any) => {
      if (containerEl) applyTheme(containerEl.querySelector('.flux-player-wrapper') || containerEl, theme);
    },
    setQuality: (level: any) => core.setQuality(level),
    setSubtitle: (trackId: any) => core.setSubtitle(trackId),
    setAudioTrack: (trackId: any) => core.setAudioTrack(trackId),
    getState: () => core.getState(),
    getStats: () => core.getStats(),
    on: (event: string, cb: (...args: any[]) => void) => core.on(event, cb)
  };

  instance.setDevtoolsVisible = (visible: boolean) => {
    devtools?.setVisible(visible);
  };

  instance.isDevtoolsVisible = () => {
    return devtools?.isVisible() ?? false;
  };

  instance.getSessionTrace = () => {
    return analyticsObserver?.getSessionTrace() ?? [];
  };

  return instance;
}
