// @vitest-environment jsdom

import { describe, expect, test } from 'vitest';
import { defaultDarkTheme, applyTheme, mergeThemes } from './index';

describe('theme-engine', () => {
  test('merges override tokens on top of base theme', () => {
    const merged = mergeThemes(defaultDarkTheme, {
      colors: {
        brandPrimary: '#ff0000'
      }
    });

    const colors = merged.colors as Record<string, string>;
    expect(colors.brandPrimary).toBe('#ff0000');
    expect(colors.background).toBeDefined();
  });

  test('applies css variables to target element', () => {
    const element = document.createElement('div');
    applyTheme(element, 'light');

    expect(element.style.getPropertyValue('--flux-player-colors-background')).not.toBe('');
    expect(element.style.getPropertyValue('--flux-player-colors-brandPrimary')).not.toBe('');
  });
});
