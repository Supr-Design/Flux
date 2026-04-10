# Flux Video Player

Modular web video player platform with native, HLS, and DASH playback engines, default UI, headless controls, theming, analytics hooks, and developer tooling.

> "One line to start, unlimited depth when needed."

## Features

- Headless core controller with normalized state and event bus.
- Playback engines: native, hls.js, dash.js.
- Default UI with timeline, quality/audio/subtitle menus, speed menu, PiP control, replay-end state, fullscreen, loading and error overlays.
- Token-driven theming with light/dark presets and runtime overrides.
- Analytics observer with normalized event taxonomy and QoE fields.
- Instance-scoped DevTools overlay with state and recent event timeline.
- Monorepo package boundaries with export maps and dist entrypoints.

## Setup

```bash
npm install
npm run dev
```

## Quick Start

```ts
import { createPlayer } from '@flux/player';
import '@flux/ui-default/styles/player.css'; // Add default styles if needed

const player = createPlayer('#player-container', {
  source: {
    src: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    poster: 'https://image.mux.com/placeholder/thumbnail.jpg',
  },
  theme: 'dark',
  devtools: true,
  analytics: {
    adapter: (event, payload) => {
      console.log('[analytics]', event, payload);
    }
  }
});

// Optional runtime controls
player.setTheme('light');
player.setDevtoolsVisible?.(false);
```

## Scripts

```bash
npm run dev
npm run build
npm run typecheck
npm run lint
npm run test
npm run test:e2e
```

## Running Tests

```bash
npm run test
npm run test:e2e
```

## Notes

- Engine auto-detection uses MIME hints when available and URL/path heuristics otherwise.
- Default UI is enabled unless `ui.headless` is set.
- DevTools and analytics are optional and can be enabled per instance.
