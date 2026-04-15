# Flux Video Player

Modular web video player platform with native, HLS, and DASH playback engines, default UI, headless controls, theming, analytics hooks, and developer tooling.

> "One line to start, unlimited depth when needed."

## Features

- Headless core controller with normalized state and event bus.
- Playback engines: native, hls.js, dash.js.
- Default UI with timeline, quality/audio/subtitle menus, speed menu, PiP control, replay-end state, fullscreen, loading and error overlays.
- VTT thumbnail previews on seek bar hover and scrub.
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
import '@flux/ui-default/styles/player.css';

const player = createPlayer('#player-container', {
  source: {
    src: 'https://example.com/video.m3u8',
    poster: 'https://example.com/poster.jpg',
  },
  theme: 'dark',
});
```

## VTT Thumbnail Previews

Pass a `thumbnailVtt` URL on the source to enable image previews that appear when hovering or scrubbing the seek bar.

```ts
const player = createPlayer('#player-container', {
  source: {
    src: 'https://example.com/video.m3u8',
    thumbnailVtt: 'https://example.com/thumbnails.vtt',
  },
  theme: 'dark',
});
```

The VTT file must reference image URLs (absolute or relative) in each cue. Sprite sheets using `#xywh=` fragments are also supported.

**Individual image per cue:**

```
WEBVTT

00:00:00.000 --> 00:00:05.000
https://example.com/thumb001.jpg

00:00:05.000 --> 00:00:10.000
https://example.com/thumb002.jpg
```

**Sprite sheet with `#xywh` fragment:**

```
WEBVTT

00:00:00.000 --> 00:00:05.000
https://example.com/sprite.jpg#xywh=0,0,160,90

00:00:05.000 --> 00:00:10.000
https://example.com/sprite.jpg#xywh=160,0,160,90
```

The preview only appears once the image has loaded, so no empty box is ever shown — hover away to dismiss it at any time.

## Scripts

```bash
npm run dev
npm run build
npm run typecheck
npm run lint
npm run test
npm run test:e2e
```

## Release Tarballs via GitHub Actions

You can create local-installable tarballs for `@flux/player` and its internal `@flux/*` dependencies, then publish them in the GitHub Releases tab.

1. Open GitHub Actions and run `Release Player Bundle Tarballs`.
2. Provide:
  - `tag_name` (example: `v0.1.0`)
  - `release_name` (example: `Flux v0.1.0`)
  - optional `prerelease`
3. The workflow builds the workspace, packs `packages/player` and all internal dependencies required by `@flux/player`, and uploads all `.tgz` files plus `SHA256SUMS.txt` to the release.

Install from downloaded release artifacts:

```bash
npm i ./*.tgz
```

## Running Tests

```bash
npm run test
npm run test:e2e
```

## Notes

- Engine auto-detection uses MIME hints when available and URL/path heuristics otherwise.
- Default UI is enabled unless `ui.headless` is set.
- Thumbnail previews are hidden entirely when no `thumbnailVtt` is provided.
- DevTools and analytics are optional and can be enabled per instance.
