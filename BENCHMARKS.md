# Flux performance lab

[Open the lab](https://supr-design.github.io/Flux/benchmarks/) or run it locally. The lab measures startup and playback on the device running the test. Results stay in that tab until you download them.

## Run a comparison

Use Node 22, install the locked dependencies and launch the dashboard.

```sh
npm ci
npm run dev:benchmark
```

Open [localhost on port 5180](http://localhost:5180/). Choose a film, set the number of runs and the playback window, then select **Run benchmark**. Keep the tab in the foreground. Download raw JSON for per-attempt measurements and the comparison for aggregate statistics. A new run replaces the previous results.

The studio build includes the same dashboard under `benchmarks/`. Run `npm run build` to generate both. The lab’s additional player libraries load only on the lab page.

## Controlled runs

Stop the development server on port 5180 before launching the automated runner.

```sh
npx playwright install chromium
BENCH_ITERATIONS=1 npm run benchmark:hls
BENCH_SCENARIO=hls-matched BENCH_WINDOW_MS=100 BENCH_NETWORK=fast-4g npm run benchmark
BENCH_SCENARIO=dash-matched BENCH_WINDOW_MS=100 BENCH_NETWORK=fast-4g npm run benchmark
BENCH_SCENARIO=dash-indexed-matched BENCH_WINDOW_MS=100 BENCH_NETWORK=fast-4g npm run benchmark
BENCH_RESTART=1 BENCH_ITERATIONS=5 BENCH_PLAYERS=flux,shaka,hls.js BENCH_SCENARIO=hls-matched BENCH_WINDOW_MS=100 BENCH_NETWORK=fast-4g npm run benchmark
BENCH_ITERATIONS=20 BENCH_NETWORK=fast-4g BENCH_CACHE=cold npm run benchmark:hls
BENCH_ITERATIONS=20 BENCH_NETWORK=slow-4g BENCH_CACHE=warm npm run benchmark:dash
npm run benchmark:report
```

The runner writes results and reports into `benchmarks/results/`. Failed attempts remain in the JSON and fail the automated run. The report command recomputes the latest summary. Keep the commit, lockfile, device details, browser version and run settings with any shared results.

| Setting | Choices |
| --- | --- |
| BENCH_SCENARIO | hls-vod (default), dash-vod, hls-matched, dash-matched, dash-indexed, dash-indexed-matched, mp4-progressive, hls-live, throttled-network, cpu-pressure |
| BENCH_ITERATIONS | 1–100 per player, default 20 |
| BENCH_CACHE | cold (default) clears the new session's HTTP cache. Warm primes the same player once in the new session. |
| BENCH_RESTART | Set to 1 to launch a fresh Chromium process for every trial. Browser launch and lab download are outside the timer. |
| BENCH_WINDOW_MS | 100–60000, default 8000. Use 100 for startup timing only. Frame counters are sampled every 500 ms. |
| BENCH_PLAYERS | Comma-separated subset of flux, videojs, shaka, native, hls.js, dash.js. All applicable defaults run. |
| BENCH_NETWORK | unthrottled, fast-4g, slow-4g, poor. The throttled-network scenario defaults to slow-4g. |

| Chromium preset | Latency | Download | Upload |
| --- | ---: | ---: | ---: |
| fast-4g | 60 ms | 9 Mibit/s | 3 Mibit/s |
| slow-4g | 150 ms | 1.6 Mibit/s | 750 Kibit/s |
| poor | 400 ms | 700 Kibit/s | 300 Kibit/s |

The interactive browser uses the existing session cache and actual network. Only automated Chromium runs apply emulation. Each automated attempt gets a fresh browser context to isolate media caches, storage and player state. The dashboard loads before timing starts. Chromium can reuse process-level resources. In the interactive lab, keep in mind that media can remain cached between attempts.

### Optional Bitmovin comparison

Supply a licensed browser SDK bundle through `BENCH_BITMOVIN_SDK` (local file path) and a key authorized for localhost through `BENCH_BITMOVIN_KEY`. Set both in your local environment. Run `BENCH_PLAYERS=flux,bitmovin npm run benchmark:hls`. The adapter expects the browser global `bitmovin.player.Player`. The public dashboard bundles neither the SDK nor the key. Avoid sharing browser traces or credentials.

## Reading results

- The matched HLS and DASH manifests restrict Sintel to 240p video and stereo audio. They reference the original media files. Use these sources to isolate player overhead and the full adaptive sources to evaluate quality changes.
- HLS and DASH use the same bundled Sintel trailer. Progressive MP4 uses Big Buck Bunny. Live HLS uses an external Akamai stream whose availability and content can vary. [Media credits](apps/demo/public/films/credits.txt).
- The lab loads player libraries first, rotates the starting player each round and creates a new player for each attempt. All players use muted playback. Flux uses headless UI, fast startup and high rebuffer safety. Standalone hls.js and dash.js use their defaults. Video.js uses its built-in streaming stack with low initial playlist enabled. Shaka uses a one-second rebuffer goal. The browser must report native format support for native tests.
- Time to first frame starts before adapter setup and ends at the first video frame callback. Browsers without that API use advancing media time. This excludes downloading the lab and its library code. A 30-second startup timeout counts as a failure. Internal manifest, parse, segment and append events vary by engine. The first media request may be initialization data.
- Compare initial video height, sampled quality, dropped frames, waiting events after startup and total waiting time alongside speed. Automated runs observe eight seconds after startup by default. CPU pressure applies during playback. Short clips cannot establish long-session reliability.
- Median describes a typical start. The interpolated 95th percentile describes slow starts. Failed attempts are listed separately and excluded from timing statistics.
- Pairwise ranking requires at least a second of observation per attempt, equal counts of at least 20 valid attempts, no failures and matching source, starting height, network, cache and watch window. A win requires at least 3% lower median and p95, no higher mean stall count and at most 5% more mean long-task time. Close timings within 5% may tie. Mixed or incomparable results remain unranked. These are engineering thresholds, not statistical significance tests.
- Repeat on real devices, changing networks and longer content. Compare time to sustained HD and total bytes before making claims about playback quality or overall leadership.

## Playback behavior under test

Fast startup overlaps engine loading with manifest fetching. Enable `performance.firstSegmentPrefetch` to overlap the first video and selected audio segments with their initialization maps on clear HLS VOD. The studio and Flux lab adapter enable this option. The package leaves it off by default. If the initialization data and first fragment occupy nearby ranges of the same file, Flux requests them together, with at most 4 KiB of intervening data and a 1 MiB total limit. Failed or unexpected responses fall back to the normal range requests. It matches the exact fragment, URL and byte range before reusing data. Live, encrypted and data-saver playback skip this extra request. Set `performance.manifestFastPath` to `false` to disable the separate early manifest hint. DASH retains its own segment scheduler.

HLS and DASH VOD estimate the next transfer time from recent video downloads. The player compares that estimate with contiguous buffered time adjusted for playback rate. It can request a lower automatic rendition when the buffer is at risk. The target grows under pressure and returns to normal after three healthy samples. Low, medium and high rebuffer safety use 10, 16 and 36 second targets and can grow to 20, 32 and 48 seconds. Actual buffered time depends on the engine, memory, stream and network. Larger targets may transfer more data. Look for `buffer_prediction` in the Flux session trace or raw lab results.

During a video segment download, Flux compares estimated time remaining with playable seconds ahead. A silent download can also trigger an `inflight_risk` event. The player increases the buffer target and can lower automatic quality. The streaming engine decides whether to abandon the request. Manual quality stays selected. An empty buffer can still stall if the network cannot sustain the lowest rendition.

Fast HLS startup fetches the master playlist while loading the streaming library. Simple playlists can hint the lowest variant and its preferred audio from the playlist origin. Compatible combined requests deliver initialization bytes as soon as they arrive. Inspect `metadataMs`, `loadedDataMs` and `metadataToFrameMs` in the raw data to separate startup stages. A fresh context can share an already running browser process. Use separate browser launches to measure first playback after a restart.

## Compare DASH packaging

Run `node scripts/index-sintel.mjs` to regenerate the two indexed Sintel manifests from the bundled files. Compare `dash-matched` with `dash-indexed-matched` for single-quality playback or `dash-vod` with `dash-indexed` for automatic quality. The indexed versions list byte ranges in the manifest so a player can skip separate index requests. This requires a packaging change at the origin. Give all players the same manifest when comparing speeds.

## Check a change before release

```sh
npm run benchmark:check
BENCH_SCENARIO=dash-matched npm run benchmark:check
BENCH_SCENARIO=mp4-progressive npm run benchmark:check
```

The performance workflow runs these checks on relevant pull requests and on manual dispatch. Each uses seven cold sessions per player on simulated fast 4G with one second of observation. See [the limits](benchmarks/utils/regression.ts) for median and p95 budgets. The check also rejects incomplete runs, wrong initial quality, Flux stalls, and a Flux median above 115% of the reference median plus 10 ms. This catches large changes. For a ranking use the longer comparison described above.

## Test changing bandwidth

Install FFmpeg and Playwright Chromium, then run `npm run benchmark:resilience`. FFmpeg loops the bundled Sintel tracks without re-encoding. Each session plays for three minutes. The local test starts at 3500 kbit/s and switches to 360, 1800, 150, 3200, 420 and 2500 kbit/s at 6, 36, 58, 88, 115 and 145 seconds. Latency varies from 60 to 300 ms.

The sessions run concurrently with separately throttled connections on a shared host. To repeat one case in isolation use `BENCH_SCENARIO=dash-vod BENCH_PLAYERS=flux npm run benchmark:resilience`. Compare playback position against elapsed time, browser waiting events, dropped frames and the fraction of half-second samples at 480p in `benchmarks/results/benchmark-resilience-*.json`. Internal pauses can stop the media clock without a waiting event. A single run is diagnostic, and a smooth run at lower resolution can conceal a quality tradeoff.
