import { StreamingAdapter, BitmovinAdapter } from './streaming';
import { FluxBenchmarkAdapter } from './flux';
import { NativeBenchmarkAdapter } from './native';
import { ShakaBenchmarkAdapter } from './shaka';
import { VideoJsBenchmarkAdapter } from './videojs';
import { BenchmarkAdapter, BenchmarkPlayer } from './types';

export const createAdapter = (player: BenchmarkPlayer, studioDiagnostic = false): BenchmarkAdapter => {
  switch (player) {
    case 'hls.js':
    case 'dash.js': return new StreamingAdapter(player);
    case 'bitmovin': return new BitmovinAdapter();
    case 'flux':
      return new FluxBenchmarkAdapter(studioDiagnostic);
    case 'videojs':
      return new VideoJsBenchmarkAdapter();
    case 'shaka':
      return new ShakaBenchmarkAdapter();
    case 'native':
      return new NativeBenchmarkAdapter();
    default:
      throw new Error(`Unsupported adapter: ${player}`);
  }
};
