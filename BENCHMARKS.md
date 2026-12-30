# Flux performance lab

[Open the lab](https://supr-design.github.io/Flux/benchmarks/) or run it locally. The lab measures startup and playback on the device running the test. Results stay in that tab until you download them.

## Run a comparison

Use Node 22, install the locked dependencies and launch the dashboard.

```sh
npm ci
npm run dev:benchmark
```

Open [localhost on port 5180](http://localhost:5180/). Choose a film, set the number of runs and the playback window, then select **Run benchmark**. Keep the tab in the foreground. Download raw JSON for per-attempt measurements and the comparison for aggregate statistics. A new run replaces the previous results.

The dashboard defaults to **HLS · 240p stereo only**. Use this source for a startup comparison. The browser page shares the existing cache across players, so its results are descriptive only. A hidden tab invalidates a comparison. Keep the page visible until all attempts finish. The JSON includes every attempt, including slow starts and failures.

The studio build includes the same dashboard under `benchmarks/`. Run `npm run build` to generate both. The lab’s additional player libraries load only on the lab page.

## Controlled runs

Stop the development server on port 5180 before launching the automated runner.

```sh
npx playwright install chromium
BENCH_SCENARIO=hls-matched BENCH_ITERATIONS=30 BENCH_WINDOW_MS=1000 BENCH_SEED=20261227 npm run benchmark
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
| BENCH_SEED | Starting order seed, default 20261227. For balanced positions choose a multiple of the number of compatible players, e.g. 32 rounds for four players or 30 for five. |
| BENCH_BROWSER | chromium (default) or firefox. Use unthrottled networking and install the matching Playwright browser. |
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
- The lab preloads libraries and creates a new player for each attempt. The order is shuffled once per block and rotated within that block. The export records the order seed and zero-based slot. Playback is muted and inline, with no user controls. Each library keeps its default streaming settings. The streaming engines have different startup and buffering policies, even when the source is fixed. Each adapter calls play as soon as its setup API allows. The lab does not add a metadata wait for any player. The browser must report native format support for native tests.
- Time to first frame starts before adapter construction and ends at the first video frame callback. Browsers without that API use advancing media time. This excludes downloading the lab and its library code. A 30-second startup timeout counts as a failure. All players use browser resource timing for network milestones. Engine events, when available, are kept in diagnostics. The first-frame callback can precede the playing event. Compare `playingMs` and `advancedSeconds` to check whether playback actually progressed. The first media request may be initialization data.
- Compare initial video height, sampled quality, dropped frames, waiting events after startup and total waiting time alongside speed. Automated runs observe eight seconds after startup by default. CPU pressure applies during playback. Short clips cannot establish long-session reliability.
- Median describes a typical start. The interpolated 95th percentile describes slow starts. Failed attempts are listed separately and excluded from timing statistics.
- Pairwise ranking is limited to single-rendition sources on the audited protocol. It requires balanced positions, isolated caches, visible pages, matching browser and viewport, native frame callbacks, positive clock progress, at least a second of observation per attempt, equal counts of at least 20 valid attempts, no failures and matching source, starting height, network, cache and watch window. A win requires at least 3% lower median and p95, no higher mean stall count and at most 5% more mean long-task time. The same test applies in either direction before considering a tie. A tie requires both timing metrics, mean stall count and mean long-task duration within 5% of the smaller values. Browsers without long-task reporting contribute no long-task evidence. Mixed or incomparable results remain unranked. These are engineering thresholds, not statistical significance tests.
- Repeat on real devices, changing networks and longer content. Compare time to sustained HD and total bytes before making claims about playback quality or overall leadership.

## Playback behavior under test

Fast startup overlaps engine loading with manifest fetching. Playback manifest requests ask the browser for high priority. For a simple HLS master with a single variant, Flux can fetch its same-origin video and default audio playlists as soon as the master arrives. The loader consumes an exact URL once and delegates refreshes and failed reads to hls.js. By default, Flux overlaps the first video and selected audio segments with their initialization maps on clear HLS VOD. Set `performance.firstSegmentPrefetch` to `false` to turn this off. The benchmark uses the package defaults. Only a single-player diagnostic test uses the studio profile, and its output cannot be ranked. If the initialization data and first fragment occupy nearby ranges of the same file, Flux requests them together, with at most 4 KiB of intervening data and a 1 MiB total limit. Failed or unexpected responses fall back to the normal range requests. It matches the exact fragment, URL and byte range before reusing data. Live, encrypted and data-saver playback skip this extra request. Set `performance.manifestFastPath` to `false` to disable the separate early manifest hint.

When an on-demand DASH SegmentBase file stores its initialization data and segment index side by side, Flux requests both together and saves a round trip. The same `firstSegmentPrefetch` setting controls this. A rejected range falls back to the original request. For clear on-demand DASH, Flux also fetches the manifest and these ranges while dash.js is still downloading. Live manifests are fetched by dash.js itself. Set `performance.manifestFastPath` to `false` to turn this off.

HLS and DASH VOD estimate the next transfer time from recent video downloads. The player compares that estimate with contiguous buffered time adjusted for playback rate. It can request a lower automatic rendition when the buffer is at risk. The target grows under pressure and returns to normal after three healthy samples. Low, medium and high rebuffer safety use 10, 16 and 36 second targets and can grow to 20, 32 and 48 seconds. Actual buffered time depends on the engine, memory, stream and network. Larger targets may transfer more data. Look for `buffer_prediction` in the Flux session trace or raw lab results.

On adaptive VOD, the medium profile can raise its ordinary target to 32 seconds. DASH keeps the same target at all qualities. After a slowdown, a single recovery request can skip one intermediate level when three healthy transfers support the higher rate and the buffer covers at least 28 seconds and six segment durations. On the default DASH profile, a recovery can use fast switching for that request alone if at least 28 seconds and six segments are buffered, the recovery estimate exceeds the requested bitrate by at least 15%, and data saver is off. When a video download puts less than 12 seconds of reserve at risk, or the current transfer is projected to leave under 4 seconds out of less than 24, DASH temporarily caps automatic selection at the lowest video bitrate. It restores the prior ceiling after a healthy download with at least 12 seconds of playback buffered (or 75% of the buffer target at the current speed if shorter), on a seek or period switch, or when the user changes quality. The trace reports `abr_reserve_cap` and `abr_reserve_restored`. DASH asks its abandonment rule to evaluate slow transfers after 500 ms with four throughput samples. HLS may replace a contiguous lower-quality range after a successful upgrade. It charges the next requested automatic quality against its replacement budget to avoid refilling that interval twice at the same level. At normal speed it protects at least 16 seconds when transfers are three times faster than playback and 20 seconds otherwise. Replacements are limited to 16 seconds at a time and an estimated 4 MiB per 20-second window. Measure the extra traffic alongside image quality. Browsers reporting 2 GB of memory or less get a smaller forward byte budget and shorter back buffers.

During a video segment download, Flux compares estimated time remaining with playable seconds ahead. A silent download can also trigger an `inflight_risk` event. The player increases the buffer target and can lower automatic quality. The streaming engine decides whether to abandon the request. Manual quality stays selected. An empty buffer can still stall if the network cannot sustain the lowest rendition.

HLS startup fetches the master playlist while loading the streaming library. In `fast-first-frame` mode, simple playlists can hint the lowest variant and its preferred audio from the playlist origin. Compatible combined requests deliver initialization bytes as soon as they arrive. Inspect `metadataMs`, `loadedDataMs` and `metadataToFrameMs` in the raw data to separate startup stages. A fresh context can share an already running browser process. Use separate browser launches to measure first playback after a restart.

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

## First visit with player downloads

Run `npm run benchmark:visit` for matched HLS or `BENCH_SCENARIO=dash-matched npm run benchmark:visit` for DASH. Install Playwright Chromium first. Each player gets an isolated production bundle and a new Chromium process with HTTP caching disabled. The same Play button starts downloading the bundle for every player. The network profile matches fast-4g. The clock excludes process launch. Run this separately from the preloaded comparison.

The default is one balanced rotation. Use a multiple of the player count for `BENCH_ITERATIONS`, for example 100. The output in `benchmarks/results/benchmark-visit-*.json` includes navigation and click to first frame, main-thread task time across the click and frame checks, first media request, and decoded JavaScript and media body bytes received by the frame callback. These byte counts exclude response headers and compression savings. Inspect failures and individual attempts before interpreting medians.

To isolate Flux prefetch behavior, set `BENCH_PREFETCH_AB=1`. Each round compares the same player with prefetch enabled and disabled. Two rounds give one turn in each position. Choose a packaging variant with `BENCH_PACKAGING`.

| Variant | Media |
| --- | --- |
| original | Matched HLS byteranges or DASH SegmentBase |
| split | HLS with a separate fMP4 initialization file |
| ts | HLS MPEG-TS |
| template | DASH SegmentTemplate |
| redirect | HLS with a test query token and redirected media requests |
| ignore | Server ignores media range headers |

The split, ts and template cases use local FFmpeg to remux the original tracks. The redirect case checks URL handling only. It uses no CDN signing service. Keep all results separate by variant. A short rotation is a smoke test. Measure at least 100 starts per player before interpreting a p95 change.

## Paired adaptive playback across ten network patterns

Build the benchmark dashboard from the baseline and candidate source trees into separate directories using the same dependencies. For each build, run the following from its repository root, using a different absolute output path.

```sh
FLUX_PAGES=1 node_modules/.bin/vite build apps/benchmark-dashboard \
  --config apps/benchmark-dashboard/vite.config.ts --outDir "$PWD/dist/recheck/baseline"
```

Run this from the candidate tree, adjusting the paths if needed. The test requires Chromium and FFmpeg.

```sh
export BENCH_BASELINE="$PWD/dist/recheck/baseline"
export BENCH_CANDIDATE="$PWD/dist/recheck/candidate"
for order in 0 1; do
  for format in hls dash; do
    for batch in 0 1; do
      BENCH_REVERSE=$order BENCH_BATCH=$batch BENCH_SCENARIO=$format-vod \
        node scripts/benchmark-resilience.mjs || exit 1
    done
  done
done
```

Batch 0 runs patterns 0–4. Batch 1 runs 5–9. Pattern 0 is the original trace. The remaining nine preserve the original seeded variations in phase times (up to four seconds in either direction) and throughput (up to 25% in either direction). Each 180-second batch runs five pairs in isolated Chromium contexts on a shared host. The second pass reverses launch order. Both builds receive the same network changes relative to their first playing event, with their own media clocks. Actual scheduling can vary.

The output files in `benchmarks/results` include each pattern, build (`baseline` or `benchmarks` for the candidate), samples, requested and applied network changes, and received media body bytes. Report all attempts. Compare time at 480p alongside playback clock loss, stalls and bytes. A low stall count alone can hide a frozen clock. These sessions share CPU, so run separate first-visit and preloaded startup benchmarks after the adaptive tests finish.


### Auditing a comparison

For each format, check that each build has one session in each launch position for every pattern. That gives 80 total sessions across the two formats. Check all seven bandwidth and latency settings, then compare the elapsed time between the applied network changes. The first setting precedes playback, so exclude startup time when computing timing errors.

A half-second sample at the highest resolution counts toward the 480p share. Also compare stalls, dropped frames, wall time lost and media bytes per session. A sharp image can cost more bytes even when the player avoids redundant downloads. Compare startup separately with the same browser, player order, source, cold cache and first-frame callback. Retain slow outliers and failed attempts. Shared-machine timing, decoder scheduling and browser cache behavior can vary between runs.
