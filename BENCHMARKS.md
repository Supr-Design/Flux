# Flux Benchmark Harness

This repository includes a repeatable benchmark harness for comparing:

- Flux
- Video.js
- Shaka Player
- Native HTML video

The harness measures startup performance, QoE stability, and browser main-thread overhead.

## Scope

Scenarios:

- `mp4-progressive`
- `hls-vod`
- `dash-vod`
- `hls-live`
- `throttled-network`
- `cpu-pressure`

Primary metrics:

- `timeToFirstFrameMs` (primary startup metric)
- manifest fetch timing
- manifest parse timing (when available)
- first segment timing
- startup complete timing
- rebuffer count and duration
- time to first rebuffer
- dropped/total video frames
- long task count, total long-task duration, largest long task

## Fairness Rules Enforced

The harness enforces comparability by using:

- same browser context for all players in a run
- same scenario source URL per run
- same autoplay/muted behavior
- same iteration count per player
- same playback observation window
- same selected network profile for all players
- same cache mode for all players

Cold cache mode uses URL cache-busting per run. Warm mode reuses the source URL.

## First Frame Measurement

First frame timing uses `requestVideoFrameCallback()` when available.

Fallback logic:

- `timeupdate` and `playing` with readyState/currentTime checks.

This is intentionally frame-render-oriented, not just event-based (`playing` only).

## Long Task Measurement

Long tasks are measured using `PerformanceObserver` with `longtask` entries.

Collected fields:

- long task count
- long task total duration
- largest long task duration

## How To Run

Install dependencies first:

```bash
npm install
```

Manual dashboard:

```bash
npm run dev:benchmark
```

Open `http://localhost:5180`.

Automated Playwright benchmark run:

```bash
npm run benchmark
```

Scenario-specific runs:

```bash
npm run benchmark:mp4
npm run benchmark:hls
npm run benchmark:dash
npm run benchmark:live
```

Custom run controls via env vars:

```bash
BENCH_SCENARIO=hls-vod \
BENCH_NETWORK=fast-4g \
BENCH_CACHE=cold \
BENCH_ITERATIONS=20 \
BENCH_PLAYERS=flux,videojs,shaka,native \
npm run benchmark
```

Generate report from latest result file:

```bash
npm run benchmark:report
```

## Results Artifacts

Artifacts are saved under:

- `benchmarks/results/benchmark-*.json`
- `benchmarks/results/benchmark-report-*.json`

Each run output includes normalized per-iteration rows with startup, playback, and main-thread fields.

## Statistical Method

For each player/scenario grouping, the harness computes:

- min
- max
- mean
- median
- p90
- p95
- standard deviation

Primary decision metrics are median and p95 time-to-first-frame.

## Verdict Logic

Flux vs each baseline (`videojs`, `shaka`, `native`) is labeled:

- `WIN`
- `TIE`
- `LOSE`

Decision considers startup median/p95 first, then rebuffer and long-task characteristics.

## Caveats

- Not all players expose equivalent internal manifest parse telemetry; browser-level resource timings are used where needed.
- Network emulation in Playwright is Chromium/CDP-based and may differ across environments.
- Native adapter is meaningful for MP4 and can be less representative for adaptive scenarios.
- Source CDN variability can influence tails; use enough iterations and compare medians/p95.

## Adding New Scenarios

1. Add source/scenario mapping in `benchmarks/scenarios/index.ts`.
2. Select it in dashboard UI (`apps/benchmark-dashboard/index.html`).
3. Optionally add scenario-specific script wrappers.

## How To Determine If Flux Is Truly Fastest

Use scenario-level median and p95 first-frame comparisons plus QoE and long-task checks:

1. Flux must win both median and p95 startup in the scenario.
2. Flux should not regress rebuffer count/duration.
3. Flux should not regress long-task overhead materially.
4. Validate across at least 20 iterations and both cold/warm cache.

Do not rely on single best runs.
