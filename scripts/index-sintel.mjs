// Build SegmentList alternatives for the existing single-file Sintel fixtures.
// Validate the packager's simple version-0 SIDX layout before trusting offsets.
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('../apps/demo/public/films/sintel/', import.meta.url);
for (const name of ['matched', 'trailer']) {
  const input = readFileSync(new URL(name + '.mpd', root), 'utf8');
  const output = input.replace('isoff-on-demand', 'isoff-main').replace(
    /<BaseURL>(\w+\.mp4)<\/BaseURL>\s*<SegmentBase indexRange="(\d+)-(\d+)" timescale="(\d+)">\s*<Initialization range="(0-\d+)"\/>\s*<\/SegmentBase>/g,
    (_, file, start, end, scale, init) => {
      const media = readFileSync(new URL(file, root));
      const index = media.subarray(+start, +end + 1);
      const count = index.readUInt16BE(30);
      if (index.toString('ascii', 4, 8) !== 'sidx' || index.readUInt32BE(0) !== index.length ||
          index.length !== 32 + 12 * count || index[8] !== 0 || index.readUInt32BE(16) !== +scale ||
          index.readBigUInt64BE(20) !== 0n) throw new Error('Unsupported SIDX in ' + file);
      let offset = +end + 1;
      const timeline = [];
      const urls = [];
      for (let i = 32; i < index.length; i += 12) {
        const size = index.readUInt32BE(i);
        if (size === 0 || size >= 2 ** 31) throw new Error('Unsupported nested index');
        timeline.push('    <S d="' + index.readUInt32BE(i + 4) + '"/>');
        urls.push('  <SegmentURL media="' + file + '" mediaRange="' + offset + '-' + (offset + size - 1) + '"/>');
        offset += size;
      }
      if (offset !== media.length) throw new Error('Unexpected segment length in ' + file);
      return ['<SegmentList timescale="' + scale + '">', '  <Initialization sourceURL="' + file + '" range="' + init + '"/>',
        '  <SegmentTimeline>', ...timeline, '  </SegmentTimeline>', ...urls, '</SegmentList>'].join('\n        ');
    });
  if (output.includes('<SegmentBase') || !output.includes('<SegmentList')) throw new Error('Unexpected MPD structure');
  writeFileSync(new URL(name + '-indexed.mpd', root), output);
}
