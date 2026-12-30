# Flux Video Player

Modular web video player platform with native, HLS, and DASH playback engines, default UI, headless controls, theming, analytics hooks, and developer tooling.

[Try the playback studio](https://supr-design.github.io/Flux/). Explore the Blender Foundation’s Sintel and Big Buck Bunny trailers. The studio includes three HLS/DASH renditions, alternate audio, two descriptive caption tracks, seek thumbnails, native MP4/WebM, marked video ads and encrypted playback. [Media credits](apps/demo/public/films/credits.txt).

## Install from npm

Run this in your web app's directory. The package includes TypeScript declarations and loads the HLS or DASH engine when the source needs it. [View @supr-design/flux-player on npm](https://www.npmjs.com/package/@supr-design/flux-player).

```sh
npm install @supr-design/flux-player
```

Add the player container to your page:

```html
<div id="player" style="width: 100%; aspect-ratio: 16 / 9"></div>
```

In your app's browser entry point, import the player and its controls stylesheet:

```js
import { createPlayer } from '@supr-design/flux-player';
import '@supr-design/flux-player/styles.css';

const player = createPlayer('#player', {
  source: { src: 'https://supr-design.github.io/Flux/films/sintel/master.m3u8' }
});
```

Click **Play** to watch the sample, or replace `src` with your own stream URL.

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

## Build the standalone npm package

From the checkout, run `npm ci` and `npm run pack:npm`. The latter builds the
browser player and writes `dist/supr-design-flux-player-1.3.0.tgz`. Copy the
tarball into your app's `vendor/` directory and install it from the app root:

```sh
npm install ./vendor/supr-design-flux-player-1.3.0.tgz
```

This tarball contains the streaming engines, stylesheet, TypeScript declarations
and license notices. The existing v1.3.0 GitHub release assets use the
`@flux/player` import described below.

## Use a GitHub release in your website

### JavaScript app with npm and a bundler

1. In your app, create a directory named `vendor/flux/v1.3.0/`. Under **Assets**, download **all ten** `flux-*-1.3.0.tgz` files and `SHA256SUMS.txt` into that directory. The player imports the other nine packages. [Flux v1.3.0 downloads](https://github.com/Supr-Design/Flux/releases/tag/v1.3.0)
2. From the app directory containing your `package.json`, verify and install the archives together. Keep the tarballs at that path so collaborators and CI can reproduce the install.

   ```sh
   (cd vendor/flux/v1.3.0 && shasum -a 256 -c SHA256SUMS.txt)
   npm install ./vendor/flux/v1.3.0/*.tgz
   ```

3. In a Vite app, put the player container in `index.html` and load the JavaScript entry point.

   ```html
   <div id="player" style="width: 100%; aspect-ratio: 16 / 9"></div>
   <script type="module" src="/src/main.js"></script>
   ```

4. In `src/main.js`, import the player and its stylesheet. This example plays the Big Buck Bunny excerpt from the Flux demo. Replace `src` with your own MP4, HLS manifest (`.m3u8`), or DASH manifest (`.mpd`). For media on another origin, enable CORS on that server.

   ```js
   import { createPlayer } from '@flux/player';
   import '@flux/player/styles.css';

   const player = createPlayer('#player', {
     source: { src: 'https://supr-design.github.io/Flux/films/bunny/trailer.mp4' },
     theme: 'dark'
   });
   ```

   Start your app and click **Play**. In a component-based app, call `createPlayer` after the container mounts and `player.destroy()` when the component unmounts.

### Plain HTML without npm

Download `flux-player-1.3.0.tgz` and `flux-ui-default-1.3.0.tgz` from the same release. Extract `package/dist/flux-player.umd.js` from the player archive and `package/src/styles/player.css` from the UI archive. Serve both files under `vendor/flux/` in your website. Keep the license and third-party notices from the archives with your distribution.

```html
<link rel="stylesheet" href="./vendor/flux/player.css">
<div id="player" style="width: 100%; aspect-ratio: 16 / 9"></div>
<script src="./vendor/flux/flux-player.umd.js"></script>
<script>
  const player = Flux.createPlayer('#player', {
    source: { src: 'https://supr-design.github.io/Flux/films/bunny/trailer.mp4' }
  });
</script>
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

`player.play()` starts as soon as the browser has playable data. To hold playback until a cushion is buffered, set `performance.startupStrategy` to `'safe'` or `'balanced'`, or set `performance.startupBufferSeconds`. An explicit duration takes precedence. Zero starts immediately. Positive values are adjusted for network conditions and capped at 1.5 seconds of media. An explicit strategy still applies with `startupMode: 'fast-first-frame'`. Built-in play controls and source autoplay request playback directly so a browser can act on a user gesture.

## Switching channels and preparing a seek

These APIs and the playback-only entry require the source build. They are unavailable in npm v1.3.0. Run `npm ci` and `npm run dev` in this checkout to try them. Start HLS streaming in the studio, then focus MPEG-DASH for a moment before selecting it. Analytics shows the continuous buffer in seconds, the requested target and the number of recovery requests. The decoded picture readout shows the result.

Use `prepareChannel` when someone highlights a channel and `switchChannel` when they select it. Replace these example URLs with your own. Keep using `load` if you want to load without starting playback.

```js
const player = createPlayer('#player', {
  source: { src: '/movies/current.m3u8', muted: true },
  performance: { seekPrefetch: true }
});

const next = {
  src: '/movies/next.mpd',
  fallbackSrcs: ['https://backup.example.com/movies/next.mpd']
};

document.querySelector('#next').onmouseenter = () => player.prepareChannel(next);
document.querySelector('#next').onclick = () => player.switchChannel(next);
```

- Preparation keeps the current video playing. Flux can reuse one HLS master playlist or static DASH manifest for five seconds. It skips preparation on hidden pages, data saver and reported 3G or slower connections. Switching works without preparation. Browser autoplay rules still apply.
- For clear HLS or DASH, list equivalent HTTPS streams in `fallbackSrcs`. Supply the full URL for each backup, including any required signature. Match the format, content and timeline and enable CORS. Flux tries the mirrors in order after eligible network failures. If the browser reports an outage, Flux can wait for the online event before retrying. A long outage can exhaust the buffer.
- `seekPrefetch` is off by default. After a quarter-second hover on the built-in timeline, Flux can request one unbuffered clear HLS fMP4 byte range of up to 1 MiB. It requires a healthy buffer, first-segment prefetch and a compatible VOD playlist. Extra requests can cost data. For your own timeline call `player.previewSeek?.(seconds)` after the pointer settles. Call `player.seek(seconds)` only when the viewer selects that position.

## Playback only

This entry is available in the local npm build. The published 1.3.0 package predates it.

If you already have your own controls, use the smaller ESM entry. It mounts a video element and loads the streaming engine on demand. It leaves out the default interface, keyboard shortcuts, theme, analytics adapter and developer overlay. Keep the regular entry if you need those features.

```html
<div id="player"></div>
<button id="play">Play</button>
```

```js
import { createPlayer } from '@supr-design/flux-player/playback';

const player = createPlayer('#player', {
  source: { src: '/films/sintel/master.m3u8' }
});
document.querySelector('#play').addEventListener('click', () => player.play());
```

Replace the URL with your stream. Provide your own accessible controls, and call `await player.destroy()` when the page removes the player. Both entries expose `getStartupMetrics()` and `getSessionTrace()`.

## Startup Metrics API

The session trace includes `video_metadata_ready`, `video_data_ready` and, where the browser supports frame callbacks, `frame_presented`. The last event includes frame dimensions and the browser's `processingDuration` in milliseconds as `decodeMs` when available. A missing value means the browser supplied no measurement. This is a frame processing estimate, not a measurement of all decoder initialization work.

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
import { autoInitFluxPlayers } from '@supr-design/flux-player';

autoInitFluxPlayers();
```

## Browser Global Entry

The npm package also exports the `Flux` namespace:

```ts
import { Flux } from '@supr-design/flux-player';

Flux.createPlayer('#player-container', {
  source: { src: 'https://example.com/video.m3u8' }
});
```

For plain HTML, copy `flux-player.umd.js` and `styles.css` from `node_modules/@supr-design/flux-player/` into your site's `vendor/flux/` directory:

```html
<link rel="stylesheet" href="./vendor/flux/styles.css" />
<div id="player" style="width: 100%; aspect-ratio: 16 / 9"></div>
<script src="./vendor/flux/flux-player.umd.js"></script>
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
npm install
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
  - `tag_name` (example: `v1.3.0`)
  - `release_name` (example: `Flux v1.3.0`)
  - optional `prerelease`
3. Use a new tag. The workflow stamps the tarballs and internal dependency versions from that tag, builds the workspace, packs `packages/player` and all internal dependencies required by `@flux/player`, and uploads all `.tgz` files plus `SHA256SUMS.txt` to the release.

## Running Tests

```bash
npm run test
npm run test:e2e
```

## Startup and buffering

For a fast start, pass these options when creating the player. Replace the sample path with your HLS playlist URL.

```js
const player = createPlayer('#player', {
  source: { src: '/films/master.m3u8' },
  performance: {
    startupMode: 'fast-first-frame',
    firstSegmentPrefetch: true
  },
  abr: { rebufferSafetyBias: 'high' }
});
```

The `firstSegmentPrefetch` setting defaults to `true`. For clear HLS VOD, Flux can combine nearby initialization and media ranges. With separate AVC video and AAC audio it can start decoder setup while the same response is still downloading. On slow connections it avoids racing separate media files against initialization. DASH SegmentBase can combine nearby initialization and index ranges. If your CDN hides `Content-Range`, Flux retries the original DASH index request. Expose that header for cross-origin requests to avoid the extra trip.

Configured DRM and data-saver mode disable these optimizations. To compare behavior on your CDN, try `performance: { firstSegmentPrefetch: false }`. Compare startup time, downloaded bytes, and stalled seconds on the same source and connection.

For adaptive video on demand, the default medium safety setting can grow its forward buffer target from 16 to 32 seconds after playback starts. That gives the player more time to ride out network drops and can use more data if viewers leave early. Data-saver mode skips this increase. Flux also estimates forward video size from recent segment size and advertised bitrate. The time target uses a 32 MiB budget, reduced to 12 MiB on constrained connections, with room for two segments and an upper limit of 48 seconds. These are estimates and the browser may retain more data.

After a slowdown, DASH can receive one quality suggestion and HLS up to two, spaced at least three healthy video downloads apart. HLS leaves the engine's pending downgrades alone. It counts a pending automatic upgrade against the replacement budget so it can avoid refilling the same interval again at that quality. Each refill stays beyond the safety cushion, limited to 16 seconds and an estimated 4 MiB per 20-second window. If a slow request threatens to exhaust the reserve, DASH can temporarily hold automatic playback at the lowest quality. A healthy refill releases the limit. Manual quality choices take priority. DASH can also switch earlier on a well-supported recovery with a deep reserve. A change in the requested quality can precede a visible improvement by several segments. Set `abr.rebufferSafetyBias` to `'low'` for a smaller target or `'high'` for a larger one.

HLS and DASH on-demand playback adjust the forward buffer using recent download speed and playback rate. A higher safety bias can use more data. High safety targets 36 seconds ahead and can grow to 48 seconds under pressure. Flux also watches active video requests for a slowdown before the buffer empties. To inspect decisions, run `player.getSessionTrace().filter(e => ['inflight_risk', 'buffer_prediction'].includes(e.event))` in your app. See the [performance lab guide](BENCHMARKS.md) for startup checks and the three-minute changing-network test.

## Benchmark Harness

[Open the performance lab](https://supr-design.github.io/Flux/benchmarks/) to compare Flux with hls.js, dash.js, Video.js, Shaka and native playback. The local runner also supports a separately licensed Bitmovin SDK.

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

### Custom control icons

Available since v1.2.0. Set `ui.icons` to a map of image URLs
when you create a player. SVG, PNG and other browser-supported images work.
Relative URLs resolve against the page. Each player has its own overrides.

```js
const player = createPlayer('#player', {
  source: { src: '/films/movie.mp4' },
  ui: {
    icons: {
      play: '/icons/play.svg',
      pause: '/icons/pause.svg',
      settings: '/icons/settings.svg'
    }
  }
});
```

Supported keys are `play`, `pause`, `replay`, `volume` (sound on), `mute`
(sound off), `pip`, `settings`, `fullscreen` and `fullscreenExit`. Play and
replay apply to both the center overlay and toolbar. Missing overrides or failed
image loads use the built-in artwork. To replace the whole map during playback,
call `player.setIcons({ play: '/icons/alternate-play.svg' })`. Restore all
defaults with `player.setIcons({})`.
