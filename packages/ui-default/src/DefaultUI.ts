import { PlayerPublicCore, PlayerStateSnapshot } from '@flux/core';
import { icons } from './icons';
import { A11yHooks } from '@flux/ui-headless';
import { applyTheme } from '@flux/theme-engine';

export class DefaultUI {
  private player: PlayerPublicCore;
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
  private playBtn!: HTMLElement;
  private muteBtn!: HTMLElement;
  private pipBtn!: HTMLElement;
  private fullscreenBtn!: HTMLElement;
  private timeDisplay!: HTMLElement;
  private liveBadge!: HTMLElement;
  private progressFill!: HTMLElement;
  private bufferedFill!: HTMLElement;
  private timeline!: HTMLElement;
  private volumeSlider!: HTMLInputElement;
  private settingsBtn!: HTMLElement;
  private settingsMenu!: HTMLElement;
  private menuOpen = false;
  private uiPaused = true;
  private isDragging = false;
  private uiConfig: any;

  private cleans: Array<() => void> = [];
  private domCleans: Array<() => void> = [];
  private idleTimeout: any;
  private fullscreenChangeHandler: (() => void) | null = null;
  private pipSupported = false;
  private controlElements: HTMLElement[] = [];
  private controlFocusIndex = 0;
  private menuItems: HTMLElement[] = [];
  private menuFocusIndex = 0;

  constructor(player: PlayerPublicCore, target: HTMLElement | string, uiConfig: any = {}) {
    this.player = player;
    this.uiConfig = uiConfig;
    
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
    this.bigPlay.innerHTML = icons.play;
    this.wrapper.appendChild(this.bigPlay);
    A11yHooks.makeClickable(this.bigPlay, () => this.handlePrimaryAction());

    this.replayBtn = document.createElement('div');
    this.replayBtn.className = 'flux-player-replay flux-hidden';
    this.replayBtn.innerHTML = icons.replay;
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
    this.timeline.appendChild(this.bufferedFill);
    this.timeline.appendChild(this.progressFill);
    controls.appendChild(this.timeline);

    // Toolbar
    const toolbar = document.createElement('div');
    toolbar.className = 'flux-player-toolbar';
    
    const leftGroup = document.createElement('div');
    leftGroup.className = 'flux-player-toolbar-group';
    
    this.playBtn = this.createBtn('play', icons.play, 'Play');
    this.muteBtn = this.createBtn('mute', icons.mute, 'Mute');
    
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
    
    this.pipBtn = this.createBtn('pip', icons.pip, 'Picture in Picture');
    this.fullscreenBtn = this.createBtn('fullscreen', icons.fullscreen, 'Fullscreen');
    this.settingsBtn = this.createBtn('settings', icons.settings, 'Settings');
    this.settingsBtn.setAttribute('aria-haspopup', 'menu');
    this.settingsBtn.setAttribute('aria-expanded', 'false');

    rightGroup.appendChild(this.liveBadge);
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
    this.wrapper.appendChild(this.overlay);

    this.container.appendChild(this.wrapper);
    this.setupControlRovingTabindex();
    
    // Apply default dark theme initially if not styled
    applyTheme(this.wrapper, 'dark');
  }

  private createBtn(id: string, icon: string, label: string) {
    const btn = document.createElement('button');
    btn.className = `flux-player-icon-btn flux-btn-${id}`;
    btn.innerHTML = icon;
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
    this.listen(this.bigPlay, 'click', togglePlay);
    this.listen(this.videoEl, 'click', togglePlay);
    this.listen(this.replayBtn, 'click', () => this.replay());

    this.listen(this.muteBtn, 'click', () => {
      this.player.setMuted(!this.player.getState().muted);
    });
    
    this.listen(this.volumeSlider, 'input', (e: Event) => {
      this.player.setVolume(parseFloat((e.target as HTMLInputElement).value));
    });

    this.updatePipAvailability();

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
      if (document.fullscreenElement) {
        this.fullscreenBtn.innerHTML = icons.fullscreenExit;
      } else {
        this.fullscreenBtn.innerHTML = icons.fullscreen;
      }
    };
    this.listen(document, 'fullscreenchange', this.fullscreenChangeHandler);

    const handleDrag = (e: MouseEvent) => {
      const rect = this.timeline.getBoundingClientRect();
      let pos = (e.clientX - rect.left) / rect.width;
      pos = Math.max(0, Math.min(1, pos));
      const duration = this.player.getState().duration || 0;
      const targetTime = pos * duration;

      this.progressFill.style.width = `${pos * 100}%`;
      this.timeDisplay.innerText = `${this.formatTime(targetTime)} / ${this.formatTime(duration)}`;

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
      this.overlay.classList.remove('flux-idle');
      clearTimeout(this.idleTimeout);
      if (!this.player.getState().paused && !this.menuOpen) {
        this.idleTimeout = setTimeout(() => {
          this.overlay.classList.add('flux-idle');
        }, 3000);
      }
    };

    this.listen(this.wrapper, 'mousemove', resetIdle);
    this.listen(this.wrapper, 'touchstart', resetIdle);
    this.listen(this.wrapper, 'mouseleave', () => {
      if (!this.player.getState().paused && !this.menuOpen) {
        this.overlay.classList.add('flux-idle');
      }
    });
  }

  private setupControlRovingTabindex() {
    this.controlElements = [
      this.playBtn,
      this.muteBtn,
      this.volumeSlider,
      this.timeline,
      this.settingsBtn,
      this.pipBtn,
      this.fullscreenBtn
    ];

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

  private handlePrimaryAction() {
    const state = this.player.getState();
    if (state.ended) {
      this.replay();
      return;
    }
    if (state.paused) {
      this.player.play().catch((err: unknown) => {
        console.error('[DefaultUI] Play failed:', err);
      });
      return;
    }
    this.player.pause();
  }

  private replay() {
    this.player.seek(0);
    this.player.play().catch((err: unknown) => {
      console.error('[DefaultUI] Replay failed:', err);
    });
  }

  private updateState(state: PlayerStateSnapshot) {
    if (state.paused) {
      if (!this.uiPaused) {
        this.uiPaused = true;
        this.playBtn.innerHTML = icons.play;
        if (!state.error && !state.ended) {
          this.bigPlay.classList.remove('flux-hidden');
        }
        this.overlay.classList.remove('flux-idle');
        clearTimeout(this.idleTimeout);
      }
    } else {
      if (this.uiPaused) {
        this.uiPaused = false;
        this.playBtn.innerHTML = icons.pause;
        this.bigPlay.classList.add('flux-hidden');
        this.replayBtn.classList.add('flux-hidden');
        this.overlay.classList.remove('flux-idle');
        clearTimeout(this.idleTimeout);
        if (!this.menuOpen) {
          this.idleTimeout = setTimeout(() => {
            this.overlay.classList.add('flux-idle');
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
      this.overlay.classList.remove('flux-idle');
      this.playBtn.innerHTML = icons.replay;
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
    if (state.muted || state.volume === 0) {
      this.muteBtn.innerHTML = icons.mute; // Can add a mute-off icon if desired
      this.volumeSlider.value = '0';
    } else {
      this.muteBtn.innerHTML = icons.volume;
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
    this.cleans.forEach(c => c());
    this.domCleans.forEach(c => c());
    this.domCleans = [];
    clearTimeout(this.idleTimeout);
    this.container.innerHTML = '';
  }
}
