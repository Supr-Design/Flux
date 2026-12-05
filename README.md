# Flux Video Player

Modular web video player platform with native, HLS, and DASH playback engines, default UI, headless controls, theming, analytics hooks, and developer tooling.

[Try the playback studio](https://supr-design.github.io/Flux/). Explore the Blender Foundation’s Sintel and Big Buck Bunny trailers. The studio includes three HLS/DASH renditions, alternate audio, two descriptive caption tracks, seek thumbnails, native MP4/WebM, marked video ads and encrypted playback. [Media credits](apps/demo/public/films/credits.txt).

## Licensing

Flux is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). Its permitted uses are free. Commercial uses outside that grant require a separate paid agreement from the rights holder. [Request commercial terms from the repository maintainer](https://github.com/Supr-Design/Flux/issues/new?title=Commercial%20licensing%20inquiry). Third-party components retain their respective licenses.

## Protected streams and advertising

The studio includes a CENC-encrypted DASH sample with a public ClearKey test key. Separate Widevine and PlayReady examples use external license services.

For a protected DASH stream, pass a Widevine or PlayReady license endpoint on the source. The viewer needs HTTPS, a compatible browser and device, and authorization from the license provider. Configure CORS on the manifest, media, and license endpoints. Supply short-lived client authorization at runtime if your provider requires it.

```ts
await player.load({
  type: 'dash',
  src: manifestUrl,
  drm: { 'com.widevine.alpha': { serverURL: licenseUrl } }
});
```

To play a direct-sold video ad once before a source, pass a browser-playable creative URL. Flux resumes content when the creative ends or fails and emits `ad:ended` or `ad:failed`. Set `midrolls: [{ at: 12, src: creativeUrl }]` for a timed break. The timeline marks scheduled breaks and the player resumes the film after each creative. VAST, VMAP, ad-server tracking, and FairPlay are future integrations.

```ts
await player.load({ src: movieUrl, preroll: { src: creativeUrl } });
await player.play();
```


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

## Fast Startup Configuration

```ts
const player = createPlayer('#player-container', {
  source: {
    src: 'https://example.com/video.m3u8'
  },
  performance: {
    startupMode: 'fast-first-frame'
  },
  abr: {
    startupProfile: 'fast',
    upgradeAggression: 'medium',
    rebufferSafetyBias: 'high'
  }
});
```

## Startup Metrics API

```ts
const startup = player.getStartupMetrics?.();
const trace = player.getSessionTrace?.();
player.printStartupReport?.();
```

## HTML Data Attribute Auto Init

```html
<div
  data-flux-player
  data-src="https://example.com/video.m3u8"
  data-type="hls"
  data-theme="dark"
></div>
```

Importing Flux in the browser can auto-scan and initialize all `[data-flux-player]` nodes.

You can also trigger this manually:

```ts
import { autoInitFluxPlayers } from '@flux/player';

autoInitFluxPlayers();
```

## Browser Global Entry

For script-tag integrations, use the browser entry so Flux is available on `window.Flux`:

```ts
import { Flux } from '@flux/player/browser';

Flux.createPlayer('#player-container', {
  source: { src: 'https://example.com/video.m3u8' }
});
```

For plain HTML distribution builds, ship the generated player bundle and styles:

```html
<div id="player"></div>
<script src="/dist/flux-player.umd.js"></script>
<link rel="stylesheet" href="/dist/styles.css" />
<script>
  const player = window.Flux.createPlayer('#player', {
    source: { src: 'https://example.com/video.m3u8' }
  });
</script>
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
  - `tag_name` (example: `v1.1.0`)
  - `release_name` (example: `Flux v1.1.0`)
  - optional `prerelease`
3. Use a new tag. The workflow stamps the tarballs and internal dependency versions from that tag, builds the workspace, packs `packages/player` and all internal dependencies required by `@flux/player`, and uploads all `.tgz` files plus `SHA256SUMS.txt` to the release.

Install from downloaded release artifacts:

```bash
npm i ./*.tgz
```

## Running Tests

```bash
npm run test
npm run test:e2e
```

## Benchmark Harness

Flux includes a repeatable benchmark harness for Flux vs Video.js vs Shaka vs native HTML video.

- Dashboard: `npm run dev:benchmark` (open `http://localhost:5180`)
- Automated run: `npm run benchmark`
- Scenario scripts: `npm run benchmark:mp4`, `npm run benchmark:hls`, `npm run benchmark:dash`, `npm run benchmark:live`
- Report generation: `npm run benchmark:report`

Full benchmark architecture, fairness rules, metrics definitions, and caveats are documented in [BENCHMARKS.md](BENCHMARKS.md).

## Notes

- Engine auto-detection uses MIME hints when available and URL/path heuristics otherwise.
- Default UI is enabled unless `ui.headless` is set.
- Thumbnail previews are hidden entirely when no `thumbnailVtt` is provided.
- DevTools and analytics are optional and can be enabled per instance.

### Customize a running player

Pass a toolbar configuration as `ui.toolbar` at creation or replace it with
`setToolbar` during playback. Pass an empty object to restore the standard
toolbar. Custom buttons use the supplied label as their accessible name.

```ts
player.setTheme({ base: 'dark', colors: { brandPrimary: '#ff8800' } });
player.setToolbar({
  hidden: ['pip', 'volume'],
  buttons: [{
    label: '+10s',
    onClick: p => p.seek(Math.min(p.getState().duration, p.getState().currentTime + 10))
  }]
});
```
