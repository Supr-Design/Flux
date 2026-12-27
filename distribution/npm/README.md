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

First-segment prefetch is off by default. Test it on your CDN and compare startup time, quality and stalls in the [performance lab](https://supr-design.github.io/Flux/benchmarks/). For HLS and DASH on demand, `abr: { rebufferSafetyBias: 'high' }` keeps a larger buffer and can use more data.

## Licensing

Flux is source-available under the included PolyForm Noncommercial License 1.0.0. Commercial use outside its grant requires a separate agreement. [Request commercial terms](https://github.com/Supr-Design/Flux/issues/new?title=Commercial%20licensing%20inquiry).
