# Verification Checklist

This document ensures the video player platform meets all required criteria.

## Basic Setup
- [x] Run `npm install` to install monorepo dependencies.
- [x] Run `npm run typecheck` successfully.
- [x] Run `npm run lint` successfully.
- [x] Run `npm run build` successfully.
- [x] Run `npm run dev` successfully.

## Demo Application (`npm run dev`)
- [x] Open `http://localhost:5173`
- [x] HLS verification: click "Load Sample HLS" and confirm DevTools shows `Engine: hls`.
- [x] DASH verification: click "Load Sample DASH" and confirm DevTools shows `Engine: dash`.
- [x] Native MP4 verification: click "Load Sample MP4" and confirm DevTools shows `Engine: native`.
- [x] DevTools toggle works using the "Toggle DevTools" button.
- [x] Theme switching updates variables and visuals at runtime.
- [x] Event log receives normalized analytics events.
- [x] State JSON updates continuously from player state changes.
- [x] UI controls present and wired: play/pause, seek, mute/volume, quality, audio, subtitles, speed, PiP (where supported), fullscreen, replay.
- [x] Keyboard shortcuts: Space/K, Arrow Left/Right, M, F, C.

## Testing Output
- [x] Unit/integration tests: `npm run test` (core detection, registry behavior, state/event behavior, theme merge/apply, player lifecycle).
- [x] E2E tests: `npm run test:e2e` (UI render, play flow, engine swap, DevTools toggle).

## Known Caveats
- Accessibility still needs deeper screen-reader semantics for time announcements and richer menu focus treatment.
- QoE analytics fields are best-effort and browser-dependent (e.g., dropped frame access).
- Chunk size warnings remain in demo build and can be reduced via code splitting.

## Browser Support Expectations
- Chrome/Edge: HLS and DASH via MSE, native MP4/WebM.
- Firefox: HLS and DASH via MSE, native MP4/WebM.
- Safari: native MP4/HLS behavior depends on device/runtime support and MSE availability.
