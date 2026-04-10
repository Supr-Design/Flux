import { describe, expect, test } from 'vitest';
import { detectSourceType } from './SourceDetector';

describe('detectSourceType advanced cases', () => {
  test('detects by mime type when URL extension is ambiguous', () => {
    expect(detectSourceType('https://cdn.example.com/stream?id=1', 'application/vnd.apple.mpegurl')).toBe('hls');
    expect(detectSourceType('https://cdn.example.com/v?id=2', 'application/dash+xml')).toBe('dash');
  });

  test('detects hls and dash from query params', () => {
    expect(detectSourceType('https://cdn.example.com/video?format=hls')).toBe('hls');
    expect(detectSourceType('https://cdn.example.com/video?type=mpd')).toBe('dash');
  });

  test('prefers mime type over extension when both exist', () => {
    expect(detectSourceType('https://cdn.example.com/asset.mp4', 'application/vnd.apple.mpegurl')).toBe('hls');
  });
});
