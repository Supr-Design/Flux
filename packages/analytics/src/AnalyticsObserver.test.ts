import { expect, test, vi } from 'vitest';
import { AnalyticsObserver } from './AnalyticsObserver';

test('records startup tracks immediately and delivers them in order before errors and destroy', () => {
  const sent: string[] = [];
  const listeners = new Map<string, Array<(value: unknown) => void>>();
  const observer = new AnalyticsObserver({
    on(name: string, listener: (value: unknown) => void) {
      listeners.set(name, [...listeners.get(name) ?? [], listener]);
      return () => listeners.delete(name);
    },
    getState: () => ({ availableQualities: [] })
  } as any, vi.fn(name => sent.push(name)));

  function emit(name: string) {
    listeners.get(name)?.forEach(cb => cb({}));
  }
  emit('source_loading');
  emit('state:selectedQuality');
  expect(observer.getSessionTrace().at(-1)?.event).toBe('track.quality_changed');
  expect(sent.at(-1)).toBe('source.loading');
  emit('error');
  expect(sent.slice(-3)).toEqual(['track.quality_changed','playback.error','error.classified']);
  emit('state:selectedSubtitle');
  observer.destroy();
  expect(sent.at(-1)).toBe('track.subtitle_changed');
});
