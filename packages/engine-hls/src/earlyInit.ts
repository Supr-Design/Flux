import type Hls from 'hls.js';
import type { FragmentLoaderContext } from 'hls.js';

// Only accept one clear AVC or AAC sample entry. Leave multiplexed, protected,
// extended-size and unfamiliar boxes to the normal hls.js demuxer.
function child(data: Uint8Array, type: string, skip = 0) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let result: Uint8Array | undefined;
  for (let i = skip; i < data.length;) {
    if (i + 8 > data.length) return;
    const size = view.getUint32(i);
    if (size < 8 || i + size > data.length) return;
    if (String.fromCharCode(...data.subarray(i + 4, i + 8)) === type) {
      if (result) return;
      result = data.subarray(i + 8, i + size);
    }
    i += size;
  }
  return result;
}

export function initMatches(data: Uint8Array, codec: string) {
  let box: Uint8Array | undefined = data;
  for (const name of ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd']) {
    box = child(box, name);
    if (!box) return false;
  }
  if (box.length < 16 || new DataView(box.buffer, box.byteOffset).getUint32(4) !== 1) return false;
  if (codec === 'mp4a.40.2') return !!child(box, 'mp4a', 8);
  if (!/^avc1\.[\da-f]{6}$/i.test(codec)) return false;
  const sample = child(box, 'avc1', 8);
  const avc = sample && child(sample, 'avcC', 78);
  return !!avc && avc.length >= 4 && avc[0] === 1 &&
    parseInt(codec.slice(5), 16) === avc[1] * 65536 + avc[2] * 256 + avc[3];
}

// Use the engine's own per-track append queues. The normal demuxer still owns
// media, discontinuities and codec switches. Never append directly to a SourceBuffer.
export function earlyInit(ChunkMetadata?: typeof import('hls.js').ChunkMetadata) {
  type MapData = { context: FragmentLoaderContext; data: Uint8Array; codec: string };
  let audio: MapData | undefined;
  let video: MapData | undefined;
  let finished = false;
  return {
    stop() { finished = true; audio = video = undefined; },
    receive(hls: Hls, context: FragmentLoaderContext, data: Uint8Array) {
      if (!ChunkMetadata || finished || !hls?.media || hls.media.readyState || typeof MediaSource === 'undefined') return;
      const frag = context.frag;
      const isAudio = frag.type === 'audio';
      const level = hls.levels[hls.loadLevel];
      const codec = isAudio ? level?.audioCodec : level?.videoCodec;
      if (!codec || !initMatches(data, codec) || !MediaSource.isTypeSupported(
          (isAudio ? 'audio' : 'video') + '/mp4; codecs="' + codec + '"')) return;
      if (isAudio) audio = { context, data, codec };
      else video = { context, data, codec };
      if (!audio || !video) return;
      const af = hls.audioTracks[hls.audioTrack]?.details?.fragments[0];
      const vf = level.details?.fragments[0];
      if (!af || !vf || af.initSegment !== audio.context.frag || vf.initSegment !== video.context.frag) return;
      finished = true;
      const tracks = { audio, video };
      const events = (hls.constructor as typeof Hls).Events;
      hls.trigger(events.BUFFER_CODECS, {
        video: { id: vf.type, container: 'video/mp4', codec: video.codec, levelCodec: video.codec, initSegment: video.data },
        audio: { id: af.type, container: 'audio/mp4', codec: audio.codec, levelCodec: audio.codec, initSegment: audio.data }
      } as any);
      for (const type of ['video', 'audio'] as const) {
        const { context: map, data: bytes } = tracks[type];
        const first = type === 'video' ? vf : af;
        hls.trigger(events.BUFFER_APPENDING, {
          type, data: new Uint8Array(bytes), frag: map.frag, parent: map.frag.type, part: null,
          chunkMeta: new ChunkMetadata(first.level, Number(first.sn), 0, bytes.byteLength)
        });
      }
      audio = video = undefined;
    }
  };
}
