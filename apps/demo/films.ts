import type { PlayerSource } from "@flux/core";

const film = (file: string) => new URL("films/" + file, document.baseURI).href;
const sintel = {
  title: "Sintel",
  poster: film("sintel/poster.jpg"),
  thumbnailVtt: film("sintel/preview.vtt"),
};
const bunny = { title: "Big Buck Bunny", poster: film("bunny/poster.jpg") };
const creative = film("bunny/preroll.mp4");

export interface Example {
  label: string;
  detail: string;
  guide: string;
  source: PlayerSource;
}

export const examples: Record<string, Example> = {
  hls: {
    label: "HLS streaming",
    detail: "Quality, audio & captions",
    guide:
      "Switch between 240p, 360p and 480p. Compare the original stereo mix with a mono downmix, or select English or Spanish scene captions. Hover or drag across the seek bar to preview frames.",
    source: { ...sintel, src: film("sintel/master.m3u8") },
  },
  dash: {
    label: "MPEG-DASH",
    detail: "Adaptive streaming",
    guide:
      "Choose a resolution or return to Auto. The picture-size readout shows the decoded frame size. Seek across the trailer to see how the preview changes.",
    source: { ...sintel, src: film("sintel/trailer.mpd") },
  },
  mp4: {
    label: "Progressive MP4",
    detail: "H.264 + AAC",
    guide:
      "Play the Big Buck Bunny trailer excerpt with the native engine. Try playback speed, seeking, mute and fullscreen.",
    source: { ...bunny, src: film("bunny/trailer.mp4") },
  },
  webm: {
    label: "Progressive WebM",
    detail: "VP9 + Opus",
    guide:
      "Compare the same Big Buck Bunny excerpt encoded as VP9 video and Opus audio. Picture-in-picture is available on browsers that expose it.",
    source: { ...bunny, src: film("bunny/trailer.webm") },
  },
  av1: {
    label: "AV1 in MP4",
    detail: "AV1 + AAC",
    guide:
      "Play the same Big Buck Bunny excerpt encoded with AV1. Compare it with the H.264 and VP9 presets on this device.",
    source: { ...bunny, src: film("bunny/av1.mp4") },
  },
  ad: {
    label: "Pre-roll advertising & mid-roll",
    detail: "Two marked ad breaks",
    guide:
      "Yellow marks on the timeline indicate the pre-roll and the 12-second break. Each plays a three-second Big Buck Bunny promo, then resumes Sintel. Seek past 0:12 during playback to trigger the mid-roll.",
    source: {
      ...sintel,
      src: film("sintel/master.m3u8"),
      preroll: { src: creative },
      midrolls: [{ at: 12, src: creative }],
    },
  },
  drm: {
    label: "Encrypted DASH",
    detail: "ClearKey · public test key",
    guide:
      "Play to decrypt the encrypted audio and video with your browser’s ClearKey module. This example uses a deliberately public demo key. The inspector reports the MediaKeys attachment and decoded frames.",
    source: {
      ...sintel,
      src: film("sintel/encrypted.mpd"),
      drm: {
        "org.w3.clearkey": {
          clearkeys: { ABEiM0RVZneImaq7zN3u_w: "ESIzRFVmd4iZqrvM3e7_AA" },
        },
      },
    },
  },
  widevine: {
    label: "Widevine DRM",
    detail: "External license service",
    guide:
      "Use a Widevine-enabled browser with protected content enabled. This full-length Sintel stream uses the public Shaka demo manifest and Widevine test license service.",
    source: {
      title: "Sintel",
      src: "https://storage.googleapis.com/shaka-demo-assets/sintel-widevine/dash.mpd",
      drm: {
        "com.widevine.alpha": {
          serverURL: "https://proxy.uat.widevine.com/proxy",
        },
      },
    },
  },
  languages: {
    label: "Multilingual DASH",
    detail: "Tears of Steel · Alternate tracks",
    guide:
      "This example prefers H.264 video. Switch audio between English, Australian English and Estonian. Compare the English, Chinese, Dutch, Russian and Spanish subtitle tracks in Axinom’s public DASH test vector.",
    source: {
      title: "Tears of Steel",
      src: "https://media.axprod.net/TestVectors/v7-Clear/Manifest.mpd",
      preferredVideoCodec: "avc",
    },
  },
  playready: {
    label: "PlayReady DRM",
    detail: "Axinom public test vector",
    guide:
      "Try the Tears of Steel multi-DRM test vector in PlayReady-enabled Edge on Windows. License requests use Axinom’s published sample entitlement.",
    source: {
      title: "Tears of Steel",
      src: "https://media.axprod.net/TestVectors/v7-MultiDRM-SingleKey/Manifest.mpd",
      drm: {
        "com.microsoft.playready": {
          serverURL:
            "https://drm-playready-licensing.axtest.net/AcquireLicense",
          httpRequestHeaders: {
            // Public Axinom single-key test entitlement from the Shaka demonstration catalog.
            "X-AxDRM-Message":
              "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ2ZXJzaW9uIjoxLCJjb21fa2V5X2lkIjoiYjMzNjRlYjUtNTFmNi00YWUzLThjOTgtMzNjZWQ1ZTMxYzc4IiwibWVzc2FnZSI6eyJ0eXBlIjoiZW50aXRsZW1lbnRfbWVzc2FnZSIsImtleXMiOlt7ImlkIjoiOWViNDA1MGQtZTQ0Yi00ODAyLTkzMmUtMjdkNzUwODNlMjY2IiwiZW5jcnlwdGVkX2tleSI6ImxLM09qSExZVzI0Y3Iya3RSNzRmbnc9PSJ9XX19.4lWwW46k-oWcah8oN18LPj5OLS5ZU-_AQv7fe0JhNjA",
          },
        },
      },
    },
  },
  live: {
    label: "Live stream",
    detail: "DASH-IF live simulator",
    guide:
      "Watch the DASH-IF simulator loop its Croatia reference footage in a moving live window. This preset depends on the external DASH-IF service.",
    source: {
      title: "Croatia · DASH-IF live simulator",
      src: "https://livesim2.dashif.org/livesim2/WAVE/av/combined.mpd",
    },
  },
};
