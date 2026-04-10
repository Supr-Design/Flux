import { ThemeOverrideConfig } from '@flux/core';

export const defaultDarkTheme: ThemeOverrideConfig = {
  colors: {
    background: '#09090b',
    surface: 'rgba(9, 9, 11, 0.7)',
    surfaceElevated: 'rgba(39, 39, 42, 0.8)',
    overlayGradientEnd: 'rgba(0, 0, 0, 0.7)',
    overlayError: 'rgba(0, 0, 0, 0.8)',
    menuBackground: 'rgba(15, 15, 15, 0.9)',
    menuBorder: 'rgba(255, 255, 255, 0.1)',
    menuHover: 'rgba(255, 255, 255, 0.1)',
    menuActive: 'rgba(59, 130, 246, 0.1)',
    buffered: 'rgba(255, 255, 255, 0.4)',
    textPrimary: '#fafafa',
    textSecondary: '#a1a1aa',
    brandPrimary: '#3b82f6',
    danger: '#ef4444',
    focus: 'rgba(59, 130, 246, 0.5)',
  },
  radius: {
    sm: '4px',
    md: '8px',
    lg: '12px',
    pill: '9999px',
  },
  spacing: {
    xs: '4px',
    sm: '8px',
    md: '16px',
    lg: '24px',
  },
  typography: {
    fontFamily: '"Inter", "Roboto", "Outfit", sans-serif',
    fontSizeSm: '12px',
    fontSizeMd: '14px',
    fontSizeLg: '16px',
    fontWeightMedium: '500',
    fontWeightBold: '700',
  },
  control: {
    height: '40px',
    iconSize: '24px',
  }
};

export const defaultLightTheme: ThemeOverrideConfig = {
  colors: {
    background: '#ffffff',
    surface: 'rgba(255, 255, 255, 0.8)',
    surfaceElevated: 'rgba(244, 244, 245, 0.9)',
    overlayGradientEnd: 'rgba(0, 0, 0, 0.35)',
    overlayError: 'rgba(255, 255, 255, 0.95)',
    menuBackground: 'rgba(255, 255, 255, 0.95)',
    menuBorder: 'rgba(9, 9, 11, 0.1)',
    menuHover: 'rgba(9, 9, 11, 0.06)',
    menuActive: 'rgba(37, 99, 235, 0.12)',
    buffered: 'rgba(9, 9, 11, 0.25)',
    textPrimary: '#09090b',
    textSecondary: '#71717a',
    brandPrimary: '#2563eb',
    danger: '#dc2626',
    focus: 'rgba(37, 99, 235, 0.4)',
  },
  radius: defaultDarkTheme.radius as Record<string, string>,
  spacing: defaultDarkTheme.spacing as Record<string, string>,
  typography: defaultDarkTheme.typography as Record<string, string>,
  control: defaultDarkTheme.control as Record<string, string>,
};

export function mergeThemes(preset: ThemeOverrideConfig, override?: ThemeOverrideConfig): ThemeOverrideConfig {
  if (!override) return preset;
  
  const merged: ThemeOverrideConfig = JSON.parse(JSON.stringify(preset));
  for (const category of Object.keys(override)) {
    if (typeof override[category] === 'object') {
      merged[category] = { ...(merged[category] as Record<string, string>), ...(override[category] as Record<string, string>) };
    } else {
      merged[category] = override[category];
    }
  }
  return merged;
}

export function generateCssVariables(theme: ThemeOverrideConfig, prefix: string = 'flux-player'): string {
  let css = '';
  for (const [category, values] of Object.entries(theme)) {
    if (typeof values === 'object') {
      for (const [key, value] of Object.entries(values as Record<string, string>)) {
        // e.g. --flux-player-colors-background
        css += `--${prefix}-${category}-${key}: ${value};\n`;
      }
    }
  }
  return css;
}

export function applyTheme(element: HTMLElement, themeStr: string | ThemeOverrideConfig) {
  let finalTheme = defaultDarkTheme;
  
  if (typeof themeStr === 'string') {
    if (themeStr === 'light') finalTheme = defaultLightTheme;
  } else {
    // If it has custom base
    const base = (themeStr as any).base === 'light' ? defaultLightTheme : defaultDarkTheme;
    finalTheme = mergeThemes(base, themeStr);
  }
  
  const cssVars = generateCssVariables(finalTheme);

  // Keep generated variable string available for debugging/tooling integration.
  void cssVars;
  element.setAttribute('style', element.getAttribute('style') || '');
  
  for (const [category, values] of Object.entries(finalTheme)) {
    if (typeof values === 'object') {
      for (const [key, value] of Object.entries(values as Record<string, string>)) {
        element.style.setProperty(`--flux-player-${category}-${key}`, value);
      }
    }
  }
}
