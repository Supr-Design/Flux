import { BenchmarkCacheMode, BenchmarkEnvironment, BenchmarkNetworkProfile } from '../adapters/types';

export const readEnvironment = (
  networkProfile: BenchmarkNetworkProfile,
  cacheMode: BenchmarkCacheMode
): BenchmarkEnvironment => {
  const ua = navigator.userAgent;
  const browser = ua;
  const nav = navigator as Navigator & {
    connection?: { effectiveType?: string };
  };

  return {
    browser,
    os: navigator.platform,
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight
    },
    networkProfile,
    cacheMode,
    hardwareConcurrency: navigator.hardwareConcurrency,
    effectiveType: nav.connection?.effectiveType
  };
};
