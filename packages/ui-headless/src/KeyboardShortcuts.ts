import { PlayerPublicCore } from '@flux/core';

export class KeyboardShortcuts {
  private player: PlayerPublicCore;
  private target: HTMLElement;
  private handler: (e: KeyboardEvent) => void;

  constructor(
    player: PlayerPublicCore,
    target: HTMLElement,
    private readonly playback: Pick<PlayerPublicCore, 'play' | 'pause'> = player
  ) {
    this.player = player;
    this.target = target;
    
    this.handler = this.handleKey.bind(this);
    this.target.addEventListener('keydown', this.handler);
    this.target.tabIndex = 0; // Make focusable if not already
  }

  private handleKey(e: KeyboardEvent) {
    const tagName = document.activeElement?.tagName.toLowerCase();
    if (e.defaultPrevented || tagName === 'input' || tagName === 'textarea') return;
    if (tagName === 'button' && e.key === ' ') return;

    let handled = false;

    switch (e.key) {
      case ' ':
      case 'k':
      case 'K':
        handled = true;
        this.togglePlay();
        break;
      case 'ArrowLeft':
        handled = true;
        this.seekRelative(-5);
        break;
      case 'ArrowRight':
        handled = true;
        this.seekRelative(5);
        break;
      case 'm':
      case 'M':
        handled = true;
        this.toggleMute();
        break;
      case 'f':
      case 'F':
        handled = true;
        this.toggleFullscreen();
        break;
      case 'c':
      case 'C':
        handled = true;
        this.toggleCaptions();
        break;
    }

    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  private togglePlay() {
    const state = this.player.getState();
    if (state.paused) {
      this.playback.play().catch(() => {});
    } else {
      this.playback.pause();
    }
  }

  private seekRelative(offset: number) {
    const state = this.player.getState();
    this.player.seek(Math.max(0, Math.min(state.duration || 0, state.currentTime + offset)));
  }

  private toggleMute() {
    const state = this.player.getState();
    this.player.setMuted(!state.muted);
  }

  private toggleFullscreen() {
    if (!document.fullscreenElement) {
      this.target.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }

  private toggleCaptions() {
    const state = this.player.getState();
    if (state.selectedSubtitle) {
      this.player.setSubtitle(null);
    } else {
      // Very naive toggle, custom logic can override
      this.player.setSubtitle('0'); 
    }
  }

  destroy() {
    this.target.removeEventListener('keydown', this.handler);
  }
}
