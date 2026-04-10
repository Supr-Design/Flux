import { ThemeOverrideConfig } from '@flux/core';
export declare const defaultDarkTheme: ThemeOverrideConfig;
export declare const defaultLightTheme: ThemeOverrideConfig;
export declare function mergeThemes(preset: ThemeOverrideConfig, override?: ThemeOverrideConfig): ThemeOverrideConfig;
export declare function generateCssVariables(theme: ThemeOverrideConfig, prefix?: string): string;
export declare function applyTheme(element: HTMLElement, themeStr: string | ThemeOverrideConfig): void;
//# sourceMappingURL=index.d.ts.map