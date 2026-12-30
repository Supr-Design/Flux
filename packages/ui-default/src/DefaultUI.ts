import { PlayerIconName, PlayerIcons, PlayerPublicCore, PlayerStateSnapshot, ToolbarConfig, UIConfig } from '@flux/core';
import { icons } from './icons';
import { A11yHooks } from '@flux/ui-headless';
import { applyTheme } from '@flux/theme-engine';

interface ThumbnailCue {
  start: number;
  end: number;
  imageUrl: string;
  x: number | null;
  y: number | null;
  w: number | null;
  h: number | null;
}

export class DefaultUI {
  private player: PlayerPublicCore;
  private seekHint?: ReturnType<typeof setTimeout>;
  private container: HTMLElement;
  private videoEl: HTMLVideoElement;
  private wrapper!: HTMLElement;
  
  // UI Elements
  private overlay!: HTMLElement;
  private spinner!: HTMLElement;
  private bigPlay!: HTMLElement;
  private replayBtn!: HTMLElement;
  private errorPanel!: HTMLElement;
  private errorTextEl!: HTMLElement;
  private extraButtons!: HTMLElement;
  private playBtn!: HTMLElement;
  private muteBtn!: HTMLElement;
  private pipBtn!: HTMLElement;
  private fullscreenBtn!: HTMLElement;
  private timeDisplay!: HTMLElement;
  private liveBadge!: HTMLElement;
  private progressFill!: HTMLElement;
  private bufferedFill!: HTMLElement;
  private markerSignature = '';
  private timeline!: HTMLElement;
  private timelineThumbnailPreview!: HTMLElement;
  private timelineThumbnailImage!: HTMLImageElement;
  private volumeSlider!: HTMLInputElement;
  private settingsBtn!: HTMLElement;
  private settingsMenu!: HTMLElement;
  private menuOpen = false;
  private uiPaused = true;
  private isDragging = false;
  private uiConfig: UIConfig;
  private iconOverrides: PlayerIcons;
  private renderedIcons = new Map<HTMLElement, { name: PlayerIconName; url?: string }>();

  private cleans: Array<() => void> = [];
  private domCleans: Array<() => void> = [];
  private idleTimeout: any;
  private fullscreenChangeHandler: (() => void) | null = null;
  private pipSupported = false;
  private controlElements: HTMLElement[] = [];
  private controlFocusIndex = 0;
  private menuItems: HTMLElement[] = [];
  private menuFocusIndex = 0;
  private thumbnailVttUrl: string | null = null;
  private thumbnailCues: ThumbnailCue[] = [];
  private thumbnailFetchAbort: AbortController | null = null;
  private subtitleDisplay!: HTMLElement;
  private subtitleTrackListeners = new Map<TextTrack, EventListener>();
  private activeSourceToken: string | null = null;

  private resetUiForSourceChange(state: PlayerStateSnapshot): void {
    const nextSourceToken = `${state.source?.src || ''}|${this.resolveThumbnailVttUrl(state) || ''}`;
    if (nextSourceToken === this.activeSourceToken) {
      return;
    }
    this.activeSourceToken = nextSourceToken;

    // Cancel stale thumbnail fetch and clear old thumbnail artifacts.
    this.thumbnailFetchAbort?.abort();
    this.thumbnailFetchAbort = null;
    this.thumbnailVttUrl = null;
    this.thumbnailCues = [];
    this.hideTimelineThumbnail();
    this.timelineThumbnailImage.removeAttribute('src');

    // Clear subtitle overlay immediately to avoid stale text between sources.
    this.subtitleDisplay.innerHTML = '';

    // Remove old cue listeners and disable old tracks before rebinding.
    for (const [track, handler] of this.subtitleTrackListeners.entries()) {
      track.removeEventListener('cuechange', handler);
    }
    this.subtitleTrackListeners.clear();

    for (let i = 0; i < this.videoEl.textTracks.length; i++) {
      this.videoEl.textTracks[i].mode = 'disabled';
      this.bindSubtitleTrack(this.videoEl.textTracks[i]);
    }
  }

  constructor(
    player: PlayerPublicCore,
    target: HTMLElement | string,
    uiConfig: UIConfig = {},
    private readonly playback: Pick<PlayerPublicCore, 'play' | 'pause'> = player
  ) {
    this.player = player;
    this.uiConfig = uiConfig;
    this.iconOverrides = { ...uiConfig.icons };
    
    if (typeof target === 'string') {
      const el = document.querySelector(target);
      if (!el) throw new Error(`Target ${target} not found`);
      this.container = el as HTMLElement;
    } else {
      this.container = target;
    }

    this.videoEl = document.createElement('video');
    this.videoEl.className = 'flux-player-video';
    // Let core hook it up
    this.player.attachVideo(this.videoEl);

    this.render();
    this.bindEvents();
    
    // Initial state reflection
    this.updateState(this.player.getState());
  }

  private render() {
    this.container.innerHTML = '';
    
    this.wrapper = document.createElement('div');
    this.wrapper.className = 'flux-player-wrapper';
    
    this.wrapper.appendChild(this.videoEl);

    // Spinner
    this.spinner = document.createElement('div');
    this.spinner.className = 'flux-player-spinner';
    this.wrapper.appendChild(this.spinner);

    // Big play
    this.bigPlay = document.createElement('div');
    this.bigPlay.className = 'flux-player-big-play';
    this.bigPlay.setAttribute('aria-label', 'Play');
    this.renderIcon(this.bigPlay, 'play');
    this.wrapper.appendChild(this.bigPlay);
    A11yHooks.makeClickable(this.bigPlay, () => this.handlePrimaryAction());

    this.replayBtn = document.createElement('div');
    this.replayBtn.className = 'flux-player-replay flux-hidden';
    this.replayBtn.setAttribute('aria-label', 'Replay');
    this.renderIcon(this.replayBtn, 'replay');
    this.wrapper.appendChild(this.replayBtn);
    A11yHooks.makeClickable(this.replayBtn, () => this.replay());

    // Error
    this.errorPanel = document.createElement('div');
    this.errorPanel.className = 'flux-player-error flux-hidden';
    this.errorPanel.innerHTML = `<div class="flux-player-error-title">Playback Error</div>`;
    this.errorTextEl = document.createElement('div');
    this.errorTextEl.className = 'flux-player-error-text';
    this.errorPanel.appendChild(this.errorTextEl);
    this.wrapper.appendChild(this.errorPanel);

    // Overlay
    this.overlay = document.createElement('div');
    this.overlay.className = 'flux-player-overlay';

    // Controls
    const controls = document.createElement('div');
    controls.className = 'flux-player-controls';

    // Timeline
    this.timeline = document.createElement('div');
    this.timeline.className = 'flux-player-timeline';
    this.timeline.setAttribute('role', 'slider');
    this.timeline.setAttribute('aria-label', 'Seek timeline');
    this.timeline.tabIndex = -1;
    this.bufferedFill = document.createElement('div');
    this.bufferedFill.className = 'flux-player-timeline-buffered';
    this.progressFill = document.createElement('div');
    this.progressFill.className = 'flux-player-timeline-progress';

    this.timelineThumbnailPreview = document.createElement('div');
    this.timelineThumbnailPreview.className = 'flux-player-thumbnail-preview flux-hidden';
    this.timelineThumbnailImage = document.createElement('img');
    this.timelineThumbnailImage.className = 'flux-player-thumbnail-image';
    this.timelineThumbnailImage.alt = '';
    this.timelineThumbnailImage.setAttribute('aria-hidden', 'true');
    this.timelineThumbnailImage.onload = () => {
      if (this.thumbnailVttUrl) {
        this.timelineThumbnailPreview.classList.remove('flux-hidden');
      }
    };
    this.timelineThumbnailImage.onerror = () => {
      this.hideTimelineThumbnail();
    };
    this.timelineThumbnailPreview.appendChild(this.timelineThumbnailImage);

    this.timeline.appendChild(this.bufferedFill);
    this.timeline.appendChild(this.progressFill);
    this.timeline.appendChild(this.timelineThumbnailPreview);
    controls.appendChild(this.timeline);

    // Toolbar
    const toolbar = document.createElement('div');
    toolbar.className = 'flux-player-toolbar';
    
    const leftGroup = document.createElement('div');
    leftGroup.className = 'flux-player-toolbar-group';
    
    this.playBtn = this.createBtn('play', 'play', 'Play');
    this.muteBtn = this.createBtn('mute', 'volume', 'Mute');
    
    this.volumeSlider = document.createElement('input');
    this.volumeSlider.type = 'range';
    this.volumeSlider.min = '0';
    this.volumeSlider.max = '1';
    this.volumeSlider.step = '0.05';
    this.volumeSlider.className = 'flux-player-volume-slider';
    this.volumeSlider.setAttribute('role', 'slider');
    this.volumeSlider.setAttribute('aria-label', 'Volume');
    
    const volContainer = document.createElement('div');
    volContainer.className = 'flux-player-volume-container';
    volContainer.appendChild(this.muteBtn);
    volContainer.appendChild(this.volumeSlider);

    this.timeDisplay = document.createElement('div');
    this.timeDisplay.className = 'flux-player-time';
    this.timeDisplay.innerText = '0:00 / 0:00';
    this.timeDisplay.setAttribute('aria-live', 'polite');
    this.timeDisplay.setAttribute('aria-atomic', 'true');

    leftGroup.appendChild(this.playBtn);
    leftGroup.appendChild(volContainer);
    leftGroup.appendChild(this.timeDisplay);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'flux-player-toolbar-group';
    
    this.liveBadge = document.createElement('div');
    this.liveBadge.className = 'flux-player-live-badge flux-hidden';
    this.liveBadge.innerHTML = '<span></span>LIVE';
    this.liveBadge.setAttribute('aria-live', 'polite');
    this.liveBadge.setAttribute('aria-label', 'Live stream');
    
    this.pipBtn = this.createBtn('pip', 'pip', 'Picture in Picture');
    this.fullscreenBtn = this.createBtn('fullscreen', 'fullscreen', 'Fullscreen');
    this.settingsBtn = this.createBtn('settings', 'settings', 'Settings');
    this.settingsBtn.setAttribute('aria-haspopup', 'menu');
    this.settingsBtn.setAttribute('aria-expanded', 'false');

    rightGroup.appendChild(this.liveBadge);
    this.extraButtons = document.createElement('div');
    this.extraButtons.className = 'flux-player-toolbar-group';
    rightGroup.appendChild(this.extraButtons);
    rightGroup.appendChild(this.pipBtn);
    rightGroup.appendChild(this.settingsBtn);
    rightGroup.appendChild(this.fullscreenBtn);
    
    toolbar.appendChild(leftGroup);
    toolbar.appendChild(rightGroup);
    controls.appendChild(toolbar);

    // Settings Menu Element
    this.settingsMenu = document.createElement('div');
    this.settingsMenu.className = 'flux-player-settings-menu flux-hidden';
    this.settingsMenu.setAttribute('role', 'menu');
    this.settingsMenu.setAttribute('aria-label', 'Player settings');
    controls.appendChild(this.settingsMenu);

    this.overlay.appendChild(controls);
    // Subtitle display — appended after overlay so it's always at full opacity
    // (not affected by overlay opacity transitions when controls are idle)
    this.subtitleDisplay = document.createElement('div');
    this.subtitleDisplay.className = 'flux-player-subtitles flux-subs-raised';
    this.wrapper.appendChild(this.subtitleDisplay);
    this.wrapper.appendChild(this.overlay);

    this.container.appendChild(this.wrapper);
    this.setToolbar(this.uiConfig.toolbar ?? {});
    
    // Apply default dark theme initially if not styled
    applyTheme(this.wrapper, 'dark');
  }

  private setControlsIdle(idle: boolean) {
    if (idle) {
      this.overlay.classList.add('flux-idle');
      this.subtitleDisplay.classList.remove('flux-subs-raised');
    } else {
      this.overlay.classList.remove('flux-idle');
      this.subtitleDisplay.classList.add('flux-subs-raised');
    }
  }

  setIcons(overrides: PlayerIcons) {
    this.iconOverrides = { ...overrides };
    for (const [element, { name }] of this.renderedIcons) this.renderIcon(element, name);
  }

  private renderIcon(element: HTMLElement, name: PlayerIconName) {
    const url = this.iconOverrides[name];
    const previous = this.renderedIcons.get(element);
    if (previous?.name === name && previous.url === url) return;
    this.renderedIcons.set(element, { name, url });
    if (!url) {
      element.innerHTML = icons[name];
      return;
    }

    const image = document.createElement('img');
    image.alt = '';
    image.draggable = false;
    image.onerror = () => {
      if (image.parentElement === element) element.innerHTML = icons[name];
    };
    image.src = url;
    element.replaceChildren(image);
  }

  private createBtn(id: string, icon: PlayerIconName, label: string) {
    const btn = document.createElement('button');
    btn.className = `flux-player-icon-btn flux-btn-${id}`;
    this.renderIcon(btn, icon);
    btn.setAttribute('aria-label', label);
    return btn;
  }

  private formatTime(secs: number) {
    if (isNaN(secs)) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  private bindEvents() {
    this.cleans.push(
      this.player.on('state:change', (state: PlayerStateSnapshot) => this.updateState(state))
    );

    const togglePlay = (e?: Event) => {
      if (e) {
        e.stopPropagation();
      }
      this.handlePrimaryAction();
    };

    this.listen(this.playBtn, 'click', togglePlay);
    this.listen(this.videoEl, 'click', togglePlay);
    this.listen(this.videoEl, 'loadeddata', () => void this.syncThumbnailTrack(this.player.getState()));

    this.listen(this.muteBtn, 'click', () => {
      this.player.setMuted(!this.player.getState().muted);
    });
    
    this.listen(this.volumeSlider, 'input', (e: Event) => {
      this.player.setVolume(parseFloat((e.target as HTMLInputElement).value));
    });

    this.updatePipAvailability();
    this.setupControlRovingTabindex();

    this.listen(this.pipBtn, 'click', async () => {
      await this.togglePip();
    });

    this.listen(this.videoEl, 'enterpictureinpicture', () => {
      this.pipBtn.classList.add('flux-active');
      this.pipBtn.setAttribute('aria-label', 'Exit Picture in Picture');
    });

    this.listen(this.videoEl, 'leavepictureinpicture', () => {
      this.pipBtn.classList.remove('flux-active');
      this.pipBtn.setAttribute('aria-label', 'Picture in Picture');
    });

    this.listen(this.fullscreenBtn, 'click', () => {
      if (!document.fullscreenElement) {
        this.wrapper.requestFullscreen().catch(()=>{});
      } else {
        document.exitFullscreen().catch(()=>{});
      }
    });

    this.fullscreenChangeHandler = () => {
      const fullscreen = document.fullscreenElement === this.wrapper;
      this.renderIcon(this.fullscreenBtn, fullscreen ? 'fullscreenExit' : 'fullscreen');
      this.fullscreenBtn.setAttribute('aria-label', fullscreen ? 'Exit fullscreen' : 'Fullscreen');
    };
    this.listen(document, 'fullscreenchange', this.fullscreenChangeHandler);

    const handleDrag = (e: MouseEvent) => {
      const hover = this.getTimelineHoverData(e.clientX);
      if (!hover) {
        return;
      }
      const { position, duration, targetTime } = hover;

      this.progressFill.style.width = `${position * 100}%`;
      this.timeDisplay.innerText = `${this.formatTime(targetTime)} / ${this.formatTime(duration)}`;
      this.renderTimelineThumbnail(e);

      if (this.uiConfig.seekOnDrag && e.type !== 'mouseup') {
        this.player.seek(targetTime);
      } else if (e.type === 'mouseup' || e.type === 'click') {
        this.player.seek(targetTime);
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (this.isDragging) handleDrag(e);
    };

    const onMouseUp = (e: MouseEvent) => {
      if (this.isDragging) {
        this.isDragging = false;
        this.wrapper.classList.remove('flux-dragging');
        handleDrag(e);
        this.renderTimelineThumbnail(e);
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
      }
    };

    this.listen(this.timeline, 'mousedown', (e: Event) => {
      const mouseEvent = e as MouseEvent;
      this.isDragging = true;
      this.wrapper.classList.add('flux-dragging');
      handleDrag(mouseEvent);
      this.listen(document, 'mousemove', onMouseMove as EventListener, true);
      this.listen(document, 'mouseup', onMouseUp as EventListener, true);
    });

    this.listen(this.timeline, 'click', (e: Event) => {
      if (!this.isDragging) handleDrag(e as MouseEvent);
    });

    this.listen(this.timeline, 'mousemove', (e: Event) => {
      clearTimeout(this.seekHint);
      this.seekHint = setTimeout(() => {
        const hover = this.getTimelineHoverData((e as MouseEvent).clientX);
        if (hover && !this.isDragging) this.player.previewSeek?.(hover.targetTime);
      }, 250);
      this.renderTimelineThumbnail(e as MouseEvent);
    });

    this.listen(this.timeline, 'mouseenter', (e: Event) => {
      this.renderTimelineThumbnail(e as MouseEvent);
    });

    this.listen(this.timeline, 'mouseleave', () => {
      clearTimeout(this.seekHint);
      this.hideTimelineThumbnail();
    });

    this.listen(this.timeline, 'keydown', (e: Event) => {
      const keyEvent = e as KeyboardEvent;
      if (keyEvent.key === 'ArrowLeft') {
        keyEvent.preventDefault();
        this.player.seek(Math.max(0, this.player.getState().currentTime - 5));
      }
      if (keyEvent.key === 'ArrowRight') {
        keyEvent.preventDefault();
        const duration = this.player.getState().duration;
        const maxSeek = Number.isFinite(duration) ? duration : this.player.getState().currentTime + 5;
        this.player.seek(Math.min(maxSeek, this.player.getState().currentTime + 5));
      }
    });

    this.listen(this.settingsBtn, 'click', (e: Event) => {
      e.stopPropagation();
      this.toggleMenu();
    });

    this.listen(this.wrapper, 'click', () => {
      if (this.menuOpen) this.toggleMenu(false);
    });

    this.listen(this.settingsMenu, 'click', (e: Event) => e.stopPropagation());
    this.listen(this.settingsMenu, 'keydown', (e: Event) => this.handleSettingsKeyDown(e as KeyboardEvent));
    this.listen(this.wrapper, 'keydown', (e: Event) => this.handleControlBarKeyDown(e as KeyboardEvent));

    const resetIdle = () => {
      this.setControlsIdle(false);
      clearTimeout(this.idleTimeout);
      if (!this.player.getState().paused && !this.menuOpen) {
        this.idleTimeout = setTimeout(() => {
          this.setControlsIdle(true);
        }, 3000);
      }
    };

    this.listen(this.wrapper, 'mousemove', resetIdle);
    this.listen(this.wrapper, 'touchstart', resetIdle);
    for (const track of Array.from(this.videoEl.textTracks)) this.bindSubtitleTrack(track);
    const onAddTrack = (e: TrackEvent) => this.bindSubtitleTrack(e.track as TextTrack);
    this.videoEl.textTracks.addEventListener?.('addtrack', onAddTrack);
    this.domCleans.push(() => this.videoEl.textTracks.removeEventListener?.('addtrack', onAddTrack));
    this.listen(this.wrapper, 'mouseleave', () => {

      if (!this.player.getState().paused && !this.menuOpen) {
        this.setControlsIdle(true);
      }
    });
  }

  setToolbar(config: ToolbarConfig) {
    const hidden = new Set(config.hidden);
    const controls = { play: this.playBtn, volume: this.volumeSlider.parentElement!,
      settings: this.settingsBtn, pip: this.pipBtn, fullscreen: this.fullscreenBtn };
    for (const name of Object.keys(controls) as Array<keyof typeof controls>) {
      controls[name].classList.toggle('flux-hidden', hidden.has(name));
    }
    if (hidden.has('settings') && this.menuOpen) this.toggleMenu(false);
    this.extraButtons.replaceChildren(...(config.buttons ?? []).map(({ label, onClick }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'flux-player-icon-btn';
      button.textContent = label;
      button.onclick = () => onClick(this.player);
      return button;
    }));
    this.extraButtons.style.display = this.extraButtons.childElementCount ? '' : 'none';
    this.setupControlRovingTabindex();
  }

  private setupControlRovingTabindex() {
    this.controlElements = [
      this.playBtn,
      this.muteBtn,
      this.volumeSlider,
      this.timeline,
      ...Array.from(this.extraButtons.querySelectorAll('button')),
      this.settingsBtn,
      this.pipBtn,
      this.fullscreenBtn
    ].filter(element => !element.closest('.flux-hidden') && !element.hasAttribute('disabled'));

    this.controlElements.forEach((element, index) => {
      element.tabIndex = index === 0 ? 0 : -1;
    });
  }

  private moveControlFocus(nextIndex: number) {
    if (this.controlElements.length === 0) return;
    this.controlFocusIndex = (nextIndex + this.controlElements.length) % this.controlElements.length;
    this.controlElements.forEach((element, index) => {
      element.tabIndex = index === this.controlFocusIndex ? 0 : -1;
    });
    this.controlElements[this.controlFocusIndex].focus();
  }

  private handleControlBarKeyDown(e: KeyboardEvent) {
    if (this.menuOpen) return;
    const activeIndex = this.controlElements.findIndex((element) => element === document.activeElement);
    if (activeIndex === -1) return;

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      this.moveControlFocus(activeIndex + 1);
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      this.moveControlFocus(activeIndex - 1);
      return;
    }
    if (e.key === 'Home') {
      e.preventDefault();
      this.moveControlFocus(0);
      return;
    }
    if (e.key === 'End') {
      e.preventDefault();
      this.moveControlFocus(this.controlElements.length - 1);
    }
  }

  private updateMenuA11yState() {
    this.menuItems = Array.from(this.settingsMenu.querySelectorAll<HTMLElement>('.flux-player-menu-item'));
    this.menuItems.forEach((item, index) => {
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('tabindex', index === this.menuFocusIndex ? '0' : '-1');
      item.setAttribute('aria-checked', item.classList.contains('flux-active') ? 'true' : 'false');
    });
  }

  private focusMenuItem(index: number) {
    if (this.menuItems.length === 0) return;
    this.menuFocusIndex = (index + this.menuItems.length) % this.menuItems.length;
    this.menuItems.forEach((item, itemIndex) => {
      item.tabIndex = itemIndex === this.menuFocusIndex ? 0 : -1;
    });
    this.menuItems[this.menuFocusIndex].focus();
  }

  private handleSettingsKeyDown(e: KeyboardEvent) {
    if (!this.menuOpen || this.menuItems.length === 0) {
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.focusMenuItem(this.menuFocusIndex + 1);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      this.focusMenuItem(this.menuFocusIndex - 1);
      return;
    }
    if (e.key === 'Home') {
      e.preventDefault();
      this.focusMenuItem(0);
      return;
    }
    if (e.key === 'End') {
      e.preventDefault();
      this.focusMenuItem(this.menuItems.length - 1);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const delta = e.shiftKey ? -1 : 1;
      this.focusMenuItem(this.menuFocusIndex + delta);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      this.toggleMenu(false);
      this.settingsBtn.focus();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      this.menuItems[this.menuFocusIndex]?.click();
    }
  }

  private updatePipAvailability() {
    const doc = document as Document & {
      pictureInPictureEnabled?: boolean;
    };
    const video = this.videoEl as HTMLVideoElement & {
      webkitSupportsPresentationMode?: (mode: string) => boolean;
    };

    const supportsStandard = Boolean(doc.pictureInPictureEnabled && this.videoEl.requestPictureInPicture);
    const supportsWebkit = Boolean(video.webkitSupportsPresentationMode?.('picture-in-picture'));
    this.pipSupported = supportsStandard || supportsWebkit;

    if (!this.pipSupported) {
      this.pipBtn.setAttribute('disabled', 'true');
      this.pipBtn.setAttribute('aria-disabled', 'true');
      this.pipBtn.setAttribute('title', 'Picture in Picture not supported in this browser');
      this.pipBtn.classList.add('flux-disabled');
    } else {
      this.pipBtn.removeAttribute('disabled');
      this.pipBtn.removeAttribute('aria-disabled');
      this.pipBtn.removeAttribute('title');
      this.pipBtn.classList.remove('flux-disabled');
    }
  }

  private async togglePip() {
    if (!this.pipSupported) {
      return;
    }

    const doc = document as Document & {
      pictureInPictureElement?: Element | null;
      pictureInPictureEnabled?: boolean;
      exitPictureInPicture?: () => Promise<void>;
    };

    const video = this.videoEl as HTMLVideoElement & {
      webkitSupportsPresentationMode?: (mode: string) => boolean;
      webkitPresentationMode?: string;
      webkitSetPresentationMode?: (mode: string) => void;
    };

    if (doc.pictureInPictureEnabled && this.videoEl.requestPictureInPicture) {
      if (doc.pictureInPictureElement === this.videoEl && doc.exitPictureInPicture) {
        await doc.exitPictureInPicture().catch(() => {});
        return;
      }
      await this.videoEl.requestPictureInPicture().catch(() => {});
      return;
    }

    if (video.webkitSupportsPresentationMode?.('picture-in-picture') && video.webkitSetPresentationMode) {
      const nextMode = video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
      try {
        video.webkitSetPresentationMode(nextMode);
        this.pipBtn.classList.toggle('flux-active', nextMode === 'picture-in-picture');
      } catch {
        // no-op
      }
    }
  }

  private listen(target: EventTarget, event: string, handler: EventListenerOrEventListenerObject, once: boolean = false) {
    target.addEventListener(event, handler);
    this.domCleans.push(() => {
      target.removeEventListener(event, handler);
    });
    if (once) {
      const existing = this.domCleans[this.domCleans.length - 1];
      this.domCleans[this.domCleans.length - 1] = () => {
        existing();
      };
    }
  }

  private getTimelineHoverData(clientX: number): { position: number; duration: number; targetTime: number } | null {
    const rect = this.timeline.getBoundingClientRect();
    if (rect.width <= 0) {
      return null;
    }

    let position = (clientX - rect.left) / rect.width;
    position = Math.max(0, Math.min(1, position));

    const duration = this.player.getState().duration || 0;
    return {
      position,
      duration,
      targetTime: position * duration
    };
  }

  private resolveThumbnailVttUrl(state: PlayerStateSnapshot): string | null {
    const fromUiConfig = typeof this.uiConfig?.thumbnailVtt === 'string' ? this.uiConfig.thumbnailVtt.trim() : '';
    if (fromUiConfig.length > 0) {
      return fromUiConfig;
    }

    const fromSource = state.source?.thumbnailVtt?.trim() || '';
    return fromSource.length > 0 ? fromSource : null;
  }

  private async syncThumbnailTrack(state: PlayerStateSnapshot): Promise<void> {
    const nextThumbnailVttUrl = this.resolveThumbnailVttUrl(state);
    if (nextThumbnailVttUrl === this.thumbnailVttUrl) {
      return;
    }

    this.thumbnailVttUrl = nextThumbnailVttUrl;
    this.thumbnailCues = [];
    this.hideTimelineThumbnail();

    this.thumbnailFetchAbort?.abort();
    if (!nextThumbnailVttUrl || this.videoEl.readyState < 2) {
      this.thumbnailVttUrl = null;
      return;
    }

    const controller = this.thumbnailFetchAbort = new AbortController();

    try {
      const response = await fetch(nextThumbnailVttUrl, { signal: controller.signal });
      if (!response.ok) {
        throw new Error(`Failed to fetch thumbnail VTT: ${response.status}`);
      }
      const vttText = await response.text();
      if (controller.signal.aborted) return;
      this.thumbnailCues = this.parseThumbnailVtt(vttText, nextThumbnailVttUrl);
    } catch (error) {
      if (controller.signal.aborted) return;
      if ((error as Error).name !== 'AbortError') {
        console.warn('[DefaultUI] Unable to load thumbnail VTT', error);
      }
      this.thumbnailCues = [];
    }
  }

  private parseThumbnailVtt(vttText: string, vttUrl: string): ThumbnailCue[] {
    const lines = vttText.split(/\r?\n/);
    const cues: ThumbnailCue[] = [];

    let index = 0;
    while (index < lines.length) {
      const line = lines[index].trim();
      if (!line || line.toUpperCase() === 'WEBVTT' || line.startsWith('NOTE')) {
        index += 1;
        continue;
      }

      let timingLine = line;
      if (!timingLine.includes('-->') && index + 1 < lines.length) {
        timingLine = lines[index + 1].trim();
        index += 1;
      }

      if (!timingLine.includes('-->')) {
        index += 1;
        continue;
      }

      const [startRaw, endRawWithSettings] = timingLine.split('-->').map((part) => part.trim());
      const endRaw = endRawWithSettings.split(/\s+/)[0];
      const start = this.parseVttTime(startRaw);
      const end = this.parseVttTime(endRaw);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
        index += 1;
        continue;
      }

      index += 1;
      const textLines: string[] = [];
      while (index < lines.length && lines[index].trim() !== '') {
        textLines.push(lines[index].trim());
        index += 1;
      }

      const payload = textLines.find((entry) => this.isThumbnailPayload(entry)) || '';
      const parsedCue = this.parseThumbnailCuePayload(payload, vttUrl);
      if (parsedCue) {
        cues.push({
          start,
          end,
          ...parsedCue
        });
      }

      while (index < lines.length && lines[index].trim() === '') {
        index += 1;
      }
    }

    return cues;
  }

  private parseVttTime(value: string): number {
    const parts = value.split(':');
    if (parts.length < 2 || parts.length > 3) {
      return Number.NaN;
    }

    const secondsPart = Number(parts[parts.length - 1]);
    const minutesPart = Number(parts[parts.length - 2]);
    const hoursPart = parts.length === 3 ? Number(parts[0]) : 0;

    if (!Number.isFinite(hoursPart) || !Number.isFinite(minutesPart) || !Number.isFinite(secondsPart)) {
      return Number.NaN;
    }

    return (hoursPart * 3600) + (minutesPart * 60) + secondsPart;
  }

  private parseThumbnailCuePayload(
    payload: string,
    vttUrl: string
  ): Omit<ThumbnailCue, 'start' | 'end'> | null {
    if (!payload) {
      return null;
    }

    const [rawImageUrl, fragment = ''] = payload.split('#', 2);
    if (!rawImageUrl) {
      return null;
    }

    let imageUrl = rawImageUrl;
    try {
      imageUrl = new URL(rawImageUrl, vttUrl).toString();
    } catch {
      imageUrl = rawImageUrl;
    }

    let x: number | null = null;
    let y: number | null = null;
    let w: number | null = null;
    let h: number | null = null;

    const match = fragment.match(/xywh=(\d+),(\d+),(\d+),(\d+)/i);
    if (match) {
      x = Number(match[1]);
      y = Number(match[2]);
      w = Number(match[3]);
      h = Number(match[4]);
    }

    return { imageUrl, x, y, w, h };
  }

  private isThumbnailPayload(payload: string): boolean {
    const trimmed = payload.trim();
    if (!trimmed) {
      return false;
    }

    // Accept absolute URLs, root-relative URLs, and common image file paths.
    return /^(https?:\/\/|\/|\.\/|\.\.\/|[^\s]+\.(jpg|jpeg|png|webp|avif|gif|svg))(#xywh=\d+,\d+,\d+,\d+)?(\?.*)?$/i.test(trimmed);
  }

  private findThumbnailCue(time: number): ThumbnailCue | null {
    if (this.thumbnailCues.length === 0) {
      return null;
    }

    for (const cue of this.thumbnailCues) {
      if (time >= cue.start && time < cue.end) {
        return cue;
      }
    }

    const lastCue = this.thumbnailCues[this.thumbnailCues.length - 1];
    if (time >= lastCue.start) {
      return lastCue;
    }

    return null;
  }

  private renderTimelineThumbnail(event: MouseEvent): void {
    if (!this.thumbnailVttUrl || this.thumbnailCues.length === 0) {
      this.hideTimelineThumbnail();
      return;
    }

    const state = this.player.getState();
    if (state.isLive || !Number.isFinite(state.duration) || state.duration <= 0) {
      this.hideTimelineThumbnail();
      return;
    }

    const hover = this.getTimelineHoverData(event.clientX);
    if (!hover) {
      this.hideTimelineThumbnail();
      return;
    }

    const cue = this.findThumbnailCue(hover.targetTime);
    if (!cue) {
      this.hideTimelineThumbnail();
      return;
    }

    const isSpriteMode = cue.x !== null && cue.y !== null && cue.w !== null && cue.h !== null;
    this.timelineThumbnailImage.style.objectFit = isSpriteMode ? 'none' : 'cover';

    if (isSpriteMode) {
      this.timelineThumbnailImage.style.objectPosition = `-${cue.x}px -${cue.y}px`;
      this.timelineThumbnailImage.style.width = `${cue.w}px`;
      this.timelineThumbnailImage.style.height = `${cue.h}px`;
    } else {
      this.timelineThumbnailImage.style.objectPosition = '50% 50%';
      this.timelineThumbnailImage.style.width = '160px';
      this.timelineThumbnailImage.style.height = '90px';
    }

    const rect = this.timeline.getBoundingClientRect();
    const previewWidth = this.timelineThumbnailPreview.offsetWidth || 160;
    const leftPx = hover.position * rect.width;
    const clampedLeftPx = Math.max(previewWidth / 2, Math.min(rect.width - previewWidth / 2, leftPx));
    this.timelineThumbnailPreview.style.left = `${clampedLeftPx}px`;

    // Only update src if it changed — onload will reveal the preview.
    // If already loaded and cached, reveal immediately.
    if (this.timelineThumbnailImage.src !== cue.imageUrl) {
      // Hide while new image is in-flight so the dark box never flashes
      this.timelineThumbnailPreview.classList.add('flux-hidden');
      this.timelineThumbnailImage.src = cue.imageUrl;
    } else if (this.timelineThumbnailImage.complete && this.timelineThumbnailImage.naturalWidth > 0) {
      // Already in cache — show immediately
      this.timelineThumbnailPreview.classList.remove('flux-hidden');
    }
    // Otherwise wait for the onload callback to reveal it
  }

  private hideTimelineThumbnail(): void {
    this.timelineThumbnailPreview.classList.add('flux-hidden');
  }

  private bindSubtitleTrack(track: TextTrack) {
    if (this.subtitleTrackListeners.has(track)) return;
    const handler = () => {
      // Keep track in 'hidden' mode so the browser does not render natively;
      // cuechange still fires for hidden tracks, letting us render ourselves.
      if (track.mode === 'showing') track.mode = 'hidden';
      this.renderSubtitleCues();
    };
    track.addEventListener('cuechange', handler);
    this.subtitleTrackListeners.set(track, handler);
    this.domCleans.push(() => {
      track.removeEventListener('cuechange', handler);
      this.subtitleTrackListeners.delete(track);
    });
  }

  private renderSubtitleCues() {
    const lines: string[] = [];
    for (let i = 0; i < this.videoEl.textTracks.length; i++) {
      const track = this.videoEl.textTracks[i];
      if (track.mode === 'disabled' || !track.activeCues) continue;
      for (let j = 0; j < track.activeCues.length; j++) {
        const cue = track.activeCues[j] as VTTCue;
        // Strip VTT inline tags (<b>, <i>, <c.class>, ruby, etc.)
        const plain = (cue.text ?? '').trim().replace(/<[^>]+>/g, '').trim();
        if (plain) lines.push(plain);
      }
    }
    if (lines.length === 0) {
      this.subtitleDisplay.innerHTML = '';
      return;
    }
    this.subtitleDisplay.innerHTML = lines
      .map(l => `<span class="flux-player-subtitle-text">${this.htmlEscape(l)}</span>`)
      .join('<br>');
  }

  private htmlEscape(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private handlePrimaryAction() {
    const state = this.player.getState();
    if (state.ended) {
      this.replay();
      return;
    }
    if (state.paused) {
      this.playback.play().catch((err: unknown) => {
        console.error('[DefaultUI] Play failed:', err);
      });
      return;
    }
    this.playback.pause();
  }

  private replay() {
    this.player.seek(0);
    this.playback.play().catch((err: unknown) => {
      console.error('[DefaultUI] Replay failed:', err);
    });
  }

  private updateState(state: PlayerStateSnapshot) {
    this.resetUiForSourceChange(state);
    const times = state.source?.adBreakTimes || [];
    const signature = times.join(',') + '/' + state.duration;
    if (signature !== this.markerSignature) {
      this.markerSignature = signature;
      this.timeline.querySelectorAll('.flux-ad-marker').forEach(marker => marker.remove());
      for (const at of times) {
        if (!Number.isFinite(state.duration) || at >= state.duration) continue;
        const marker = document.createElement('span');
        marker.className = 'flux-ad-marker';
        marker.title = at === 0 ? 'Pre-roll ad' : 'Ad at ' + this.formatTime(at);
        marker.style.cssText = 'position:absolute;top:-2px;height:8px;width:4px;border-radius:1px;background:#ffd45e;z-index:2';
        marker.style.left = (100 * at / state.duration) + '%';
        this.timeline.append(marker);
      }
    }
    if (state.selectedSubtitle === null && !state.availableSubtitles.some(track => track.selected)) {
      this.subtitleDisplay.replaceChildren();
    }
    if (this.thumbnailVttUrl || this.videoEl.readyState >= 2) this.syncThumbnailTrack(state).catch((error) => {
      console.warn('[DefaultUI] Thumbnail sync failed', error);
    });

    const action = state.ended && !state.error ? 'replay' : state.paused ? 'play' : 'pause';
    this.renderIcon(this.playBtn, action);
    const playLabel = action === 'replay' ? 'Replay' : state.paused ? 'Play' : 'Pause';
    if (this.playBtn.ariaLabel !== playLabel) this.playBtn.ariaLabel = playLabel;
    if (state.paused) {
      if (!this.uiPaused) {
        this.uiPaused = true;
        if (!state.error && !state.ended) {
          this.bigPlay.classList.remove('flux-hidden');
        }
        this.setControlsIdle(false);
        clearTimeout(this.idleTimeout);
      }
    } else {
      if (this.uiPaused) {
        this.uiPaused = false;
        this.bigPlay.classList.add('flux-hidden');
        this.replayBtn.classList.add('flux-hidden');
        this.setControlsIdle(false);
        clearTimeout(this.idleTimeout);
        if (!this.menuOpen) {
          this.idleTimeout = setTimeout(() => {
            this.setControlsIdle(true);
          }, 3000);
        }
      }
    }

    if (state.buffering) {
      this.spinner.classList.remove('flux-hidden');
    } else {
      this.spinner.classList.add('flux-hidden');
    }

    if (state.error) {
      this.errorPanel.classList.remove('flux-hidden');
      this.errorTextEl.innerText = state.error.message;
      this.spinner.classList.add('flux-hidden');
      this.bigPlay.classList.add('flux-hidden');
      this.replayBtn.classList.add('flux-hidden');
    } else {
      this.errorPanel.classList.add('flux-hidden');
    }

    if (state.ended && !state.error) {
      this.bigPlay.classList.add('flux-hidden');
      this.replayBtn.classList.remove('flux-hidden');
      this.setControlsIdle(false);
    } else {
      this.replayBtn.classList.add('flux-hidden');
    }

    // Live Stream overrides
    if (state.isLive) {
      this.liveBadge.classList.remove('flux-hidden');
      this.timeline.classList.add('flux-disabled');
      this.timeDisplay.classList.add('flux-hidden');
    } else {
      this.liveBadge.classList.add('flux-hidden');
      this.timeline.classList.remove('flux-disabled');
      this.timeDisplay.classList.remove('flux-hidden');
    }

    // Progress
    const duration = state.duration || 0;
    if (!this.isDragging) {
      this.timeDisplay.innerText = `${this.formatTime(state.currentTime)} / ${this.formatTime(duration)}`;
      this.timeDisplay.setAttribute(
        'aria-label',
        state.isLive ? `Live stream, current position ${this.formatTime(state.currentTime)}` : `Current time ${this.formatTime(state.currentTime)} of ${this.formatTime(duration)}`
      );
      this.timeline.setAttribute('aria-valuemin', '0');
      this.timeline.setAttribute('aria-valuenow', String(Math.round(state.currentTime)));
      this.timeline.setAttribute('aria-valuemax', String(Number.isFinite(duration) ? Math.round(duration) : 0));
      this.timeline.setAttribute('aria-valuetext', `${this.formatTime(state.currentTime)} of ${this.formatTime(duration)}`);
      if (duration > 0) {
        this.progressFill.style.width = `${(state.currentTime / duration) * 100}%`;
        
        if (state.buffered.length > 0) {
          const last = state.buffered[state.buffered.length - 1];
          this.bufferedFill.style.width = `${(last.end / duration) * 100}%`;
        } else {
          this.bufferedFill.style.width = '0%';
        }
      }
    }

    // Volume
    const muteLabel = state.muted ? 'Unmute' : 'Mute';
    if (this.muteBtn.ariaLabel !== muteLabel) this.muteBtn.ariaLabel = muteLabel;
    if (state.muted || state.volume === 0) {
      this.renderIcon(this.muteBtn, 'mute');
      this.volumeSlider.value = '0';
    } else {
      this.renderIcon(this.muteBtn, 'volume');
      this.volumeSlider.value = String(state.volume);
    }
  }

  private toggleMenu(force?: boolean) {
    this.menuOpen = typeof force === 'boolean' ? force : !this.menuOpen;
    if (this.menuOpen) {
      this.renderMenu();
      this.settingsMenu.classList.remove('flux-hidden');
      this.settingsBtn.setAttribute('aria-expanded', 'true');
      this.menuFocusIndex = 0;
      this.updateMenuA11yState();
      this.focusMenuItem(this.menuFocusIndex);
      clearTimeout(this.idleTimeout); // prevent idle while menu is open
    } else {
      this.settingsMenu.classList.add('flux-hidden');
      this.settingsBtn.setAttribute('aria-expanded', 'false');
      this.wrapper.dispatchEvent(new Event('mousemove')); // restart idle timer
    }
  }

  private renderMenu() {
    const state = this.player.getState();
    this.settingsMenu.innerHTML = '';
    const resolvedSelectedSubtitleId = state.selectedSubtitle ?? state.availableSubtitles.find((track: any) => track.selected)?.id ?? null;

    // Qualities
    this.addMenuSection('Quality', state.availableQualities.map((q: any) => ({
      id: String(q.id),
      label: q.label,
      active: state.selectedQuality === q.id,
      onClick: () => this.player.setQuality(q.id)
    })).concat(state.availableQualities.length > 0 ? [{
      id: 'auto',
      label: 'Auto',
      active: state.selectedQuality === 'auto',
      onClick: () => this.player.setQuality('auto')
    }] : []));

    // Audio
    this.addMenuSection('Audio', state.availableAudioTracks.map((t: any) => ({
      id: t.id,
      label: t.label,
      active: t.selected,
      onClick: () => this.player.setAudioTrack(t.id)
    })));

    // Subtitles
    this.addMenuSection('Captions', state.availableSubtitles.map((t: any) => ({
      id: t.id,
      label: t.label,
      active: resolvedSelectedSubtitleId === t.id,
      onClick: () => this.player.setSubtitle(t.id)
    })).concat(state.availableSubtitles.length > 0 ? [{
      id: 'off',
      label: 'Off',
      active: resolvedSelectedSubtitleId === null,
      onClick: () => this.player.setSubtitle(null)
    }] : []));
    const speedOptions = [0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => ({
      id: String(value),
      label: value === 1 ? 'Normal (1x)' : `${value}x`,
      active: state.playbackRate === value,
      onClick: () => this.player.setPlaybackRate(value)
    }));

    this.addMenuSection('Speed', speedOptions);
    this.updateMenuA11yState();
  }

  private addMenuSection(title: string, items: any[]) {
    const section = document.createElement('div');
    section.className = 'flux-player-menu-section';
    
    const header = document.createElement('div');
    header.className = 'flux-player-menu-header';
    header.innerText = title;
    section.appendChild(header);

    if (items.length === 0) {
      const placeholder = document.createElement('div');
      placeholder.className = 'flux-player-menu-placeholder';
      placeholder.innerText = 'Not available';
      section.appendChild(placeholder);
    } else {
      items.forEach(item => {
        const el = document.createElement('div');
        el.className = `flux-player-menu-item ${item.active ? 'flux-active' : ''}`;
        el.innerText = item.label;
        el.setAttribute('role', 'menuitemradio');
        el.setAttribute('aria-checked', item.active ? 'true' : 'false');
        el.tabIndex = -1;
        el.addEventListener('click', () => {
          item.onClick();
          this.toggleMenu(false);
        });
        section.appendChild(el);
      });
    }

    this.settingsMenu.appendChild(section);
  }

  destroy() {
    clearTimeout(this.seekHint);
    this.renderedIcons.clear();
    this.thumbnailFetchAbort?.abort();
    this.cleans.forEach(c => c());
    this.domCleans.forEach(c => c());
    this.domCleans = [];
    clearTimeout(this.idleTimeout);
    this.container.innerHTML = '';
  }
}
