/// <reference types="vite/client" />

declare const __FLUX_BUILD__: {
  sha: string; date: string; message: string; version: string;
  /** Commits since the npm version's tag, or null when the tag is missing. */
  ahead: number | null;
  dirty: boolean;
};

declare module '*.css';
declare module '@flux/ui-default/styles/player.css';
