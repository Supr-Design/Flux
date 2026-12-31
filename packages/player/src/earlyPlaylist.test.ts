import { expect, test } from 'vitest';
import { firstPlaylistRange, startupPlaylists } from './earlyPlaylist';

const url = 'https://cdn.example.test/show/master.m3u8';
const master = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",AUTOSELECT=YES,URI="alternative.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",DEFAULT=YES,URI="en.m3u8?token=abc"
#EXT-X-STREAM-INF:BANDWIDTH=900000
hi.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=350000,AUDIO="a"
../low.m3u8`;

test('hints one low variant and its default audio, relative to the final response', () => {
  expect(startupPlaylists(master, url)).toEqual([
    'https://cdn.example.test/low.m3u8', 'https://cdn.example.test/show/en.m3u8?token=abc'
  ]);
});

test('avoids extra requests for unrelated hosts, keys and media playlists', () => {
  expect(startupPlaylists(master.replace('../low.m3u8', 'https://another.test/x'), url)).toHaveLength(1);
  expect(startupPlaylists(master + '\n#EXT-X-SESSION-KEY:METHOD=AES-128', url)).toEqual([]);
  expect(startupPlaylists('#EXTM3U\n#EXTINF:4,\na.ts', url)).toEqual([]);
});

test('limits early media to clear same-origin VOD with exact byte ranges', () => {
  const media = `#EXTM3U
#EXT-X-MAP:URI="movie.mp4",BYTERANGE="876@0"
#EXTINF:4.000,
#EXT-X-BYTERANGE:58597@1076
movie.mp4
#EXT-X-ENDLIST`;
  expect(firstPlaylistRange(media, url)).toEqual({ url: 'https://cdn.example.test/show/movie.mp4', end: 59673 });
  for (const other of [media.replace('#EXT-X-ENDLIST', ''), media.replace('58597', '1048576'),
    media.replace('1076', '5000'), media.replace('1076', '875'), media.replace('movie', 'init'),
    media.replaceAll('movie', 'https://other.test/movie'), media.replace('#EXTINF', '#EXT-X-KEY:METHOD=AES-128\n#EXTINF')]) {
    expect(firstPlaylistRange(other, url)).toBeUndefined();
  }
});
