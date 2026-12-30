# Flux Player

Play HLS, MPEG-DASH, MP4 and WebM with a themeable web player. The ESM build loads the adaptive streaming engines on demand. [Try the playback studio](https://supr-design.github.io/Flux/).

## Install

```sh
npm install @supr-design/flux-player
```

Add a mount element to your page:

```html
<div id="player" style="width:100%; aspect-ratio:16/9"></div>
```

In your app's browser entry point:

```js
import { createPlayer } from '@supr-design/flux-player';
import '@supr-design/flux-player/styles.css';

const player = createPlayer('#player', {
  source: { src: 'https://supr-design.github.io/Flux/films/sintel/master.m3u8' },
  theme: 'dark'
});
```

Click Play to start. Call `await player.destroy()` when removing the player. TypeScript declarations are included. For script-tag integration, serve `flux-player.umd.js` and `styles.css` from the package and call `window.Flux.createPlayer()`.

## Playback only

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

## Custom icons

Pass image URLs under `ui.icons` when creating a player. To change the artwork
during playback, call `player.setIcons({ play: '/icons/play.svg', pause: '/icons/pause.svg' })`.
Pass `{}` to restore the default icons. [Theme and icon guide](https://supr-design.github.io/Flux/#docs-icons).

## Playback performance

For clear HLS on demand, try these options in the configuration passed to `createPlayer`.

```js
performance: {
  startupMode: 'fast-first-frame',
  manifestFastPath: true,
  firstSegmentPrefetch: true
}
```

First-segment prefetch is on by default for eligible clear streams. Test it on your CDN and compare startup time, quality and stalls in the [performance lab](https://supr-design.github.io/Flux/benchmarks/). For HLS and DASH on demand, `abr: { rebufferSafetyBias: 'high' }` keeps a larger buffer and can use more data.

## Reading playback performance

Check `player.getSessionTrace()` for `buffer_prediction` and `abr_recovery`. A target is the desired buffer length, and an upgrade request is a suggested quality change. Neither measures the resolution on screen. Read the video element’s `videoHeight` for that. HLS accounts for scheduled upgrades when budgeting replacement downloads.

## Switching channels and preparing a seek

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

## Licensing

Flux is source-available under the included PolyForm Noncommercial License 1.0.0. Commercial use outside its grant requires a separate agreement. [Request commercial terms](https://github.com/Supr-Design/Flux/issues/new?title=Commercial%20licensing%20inquiry).
