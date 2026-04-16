import { FluxBenchmarkAdapter } from './flux';
import { NativeBenchmarkAdapter } from './native';
import { ShakaBenchmarkAdapter } from './shaka';
import { VideoJsBenchmarkAdapter } from './videojs';
import { BenchmarkAdapter, BenchmarkPlayer } from './types';

export const createAdapter = (player: BenchmarkPlayer): BenchmarkAdapter => {
  switch (player) {
    case 'flux':
      return new FluxBenchmarkAdapter();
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
