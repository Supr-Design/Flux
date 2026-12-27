import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { earlyInit, initMatches } from './earlyInit';

const map = (name: string, size: number) => new Uint8Array(
  readFileSync(new URL('../../../apps/demo/public/films/sintel/' + name + '.mp4', import.meta.url)).subarray(0, size)
);
const video = map('v240', 876);
const audio = map('Stereo', 768);
const avc = 'avc1.640015';
const aac = 'mp4a.40.2';
afterEach(() => vi.unstubAllGlobals());

test('checks sample type, track count, codec and box bounds before initializing', () => {
  expect(initMatches(video, avc)).toBe(true);
  expect(initMatches(audio, aac)).toBe(true);
  expect(initMatches(video, 'avc1.640016')).toBe(false);
  expect(initMatches(audio, avc)).toBe(false);
  expect(initMatches(video.slice(0, -1), avc)).toBe(false);
  expect(initMatches(new Uint8Array([...video, ...audio]), avc)).toBe(false);
  const protectedMap = video.slice();
  protectedMap.set(new TextEncoder().encode('encv'), Buffer.from(video).lastIndexOf('avc1'));
  expect(initMatches(protectedMap, avc)).toBe(false);
});

test('only submits matching active maps once and respects cancellation', () => {
  vi.stubGlobal('MediaSource', { isTypeSupported: () => true });
  const a = {type:'audio'}, v = {type:'main'};
  const details = (initSegment: object) => ({fragments:[{initSegment, sn:0, level:0}]});
  const trigger = vi.fn();
  const engine: any = {
    media: {readyState:0}, loadLevel:0, audioTrack:0, trigger,
    constructor: {Events:{BUFFER_CODECS:'codecs', BUFFER_APPENDING:'append'}},
    levels:[{details:details(v), videoCodec:avc, audioCodec:aac}], audioTracks:[{details:details(a)}]
  };
  const init = earlyInit(class {} as any);
  init.receive(engine, {frag:v} as any, video);
  init.receive(engine, {frag:{...a}} as any, audio);
  expect(trigger).not.toHaveBeenCalled();
  init.receive(engine, {frag:a} as any, audio);
  init.receive(engine, {frag:v} as any, video);
  expect(trigger.mock.calls.map(c => c[0])).toEqual(['codecs','append','append']);
  expect(trigger.mock.calls[1][1].data).toEqual(video);
  expect(trigger.mock.calls[2][1].data).toEqual(audio);
  const stopped = earlyInit(class {} as any);
  stopped.receive(engine, {frag:v} as any, video);
  stopped.stop();
  stopped.receive(engine, {frag:a} as any, audio);
  expect(trigger).toHaveBeenCalledTimes(3);
});
