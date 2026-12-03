/* ==========================================================================
   Walkie-Talkie Pro — Application Bootstrap & Main Controller
   ========================================================================== */

import { APP_VERSION, DEFAULT_CHANNEL_ID } from './config.js';
import { setLanguage, t } from './i18n.js';
import { storage } from './storage.js';
import { soundEngine } from './sound-engine.js';
import { notifications } from './notifications.js';
import { firebaseService } from './firebase-service.js';
import { channelsService } from './channels-service.js';
import { FloorControl } from './floor-control.js';
import { webrtcManager } from './webrtc-manager.js';
import { socialService } from './social-service.js';
import { escapeHtml, formatDuration } from './utils.js';
import { ICONS, renderAvatar } from './ui/modal.js';
import { PttView } from './ui/ptt-view.js';
import { ChannelsView, openPasscodePromptModal } from './ui/channels-view.js';
import { ContactsView } from './ui/contacts-view.js';
import { SettingsView } from './ui/settings-view.js';

class WalkieApp {
  constructor() {
    this.activeNav = 'radio'; // 'radio' | 'channels' | 'contacts' | 'settings'
    this.panelOpen = window.innerWidth >= 1120;
    this.floorControl = new FloorControl();
    this.deferredInstallPrompt = null;
    this.wakeLockSentinel = null;
    this.activeCallTimer = null;
    this.preCallChannelId = null;
    this.lastMsgCount = 0;

    this.pttView = new PttView({
      floorControl: this.floorControl,
      onSwitchToDefault: () => this.joinChannel(DEFAULT_CHANNEL_ID)
    });

    this.channelsView = new ChannelsView({
      onJoinChannel: (channelId, opts) => this.joinChannel(channelId, opts)
    });

    this.contactsView = new ContactsView({
      onStartCall: (targetUser) => this.startDirectCall(targetUser)
    });

    this.settingsView = new SettingsView({
      onThemeChange: (theme) => this.applyTheme(theme),
      onLanguageChange: () => {
        this.renderNavigationChrome();
        this.renderActiveView();
      },
      onAudioReinit: async () => {
        if (webrtcManager.micReady) {
          const res = await webrtcManager.initMicrophone(true);
          if (res.ok) notifications.toast('Audio Pipeline Updated', '', 'success', 2000);
          else notifications.toast('Microphone Error', res.error, 'error');
        }
      }
    });
  }

  async boot() {
    // 1. Apply persisted theme & language immediately
    const prefs = storage.get();
    this.applyTheme(prefs.theme);
    setLanguage(prefs.language);

    notifications.init(document.getElementById('toast-container'));
    this.renderNavigationChrome();
    this.bindGlobalEvents();
    this.registerServiceWorker();
    this.manageWakeLock();

    // 2. Wire WebRTC callbacks
    webrtcManager.setCallbacks({
      onStats: () => {
        if (this.activeNav === 'radio') this.pttView.renderMain();
      },
      onMicState: () => {
        if (this.activeNav === 'radio') this.pttView.renderMain();
      },
      onPeerCount: () => {
        if (this.activeNav === 'radio') this.pttView.renderMain();
      },
      onVadChange: async (speaking) => {
        if (this.activeNav !== 'radio' && !socialService.activeCall) return;
        if (speaking) {
          await this.pttView.startTransmit();
        } else {
          await this.pttView.stopTransmit();
        }
      },
      onWarning: (msg) => notifications.toast('Audio Playback', msg, 'info', 3000)
    });

    // 3. Initialize Firebase & sign in (anonymous guest preserved by default!)
    try {
      firebaseService.init();

      firebaseService.onConnectionChange((connected) => {
        this.updateStatusBanner(connected);
        if (this.activeNav === 'radio') this.pttView.renderMain();
      });

      firebaseService.onProfileChange(() => {
        this.renderSidebarProfile();
      });

      await firebaseService.ensureSignedIn();
      this.renderSidebarProfile();

      // Bootstrap CH-01 & start directory/social watchers
      await channelsService.ensureDefaultChannel();
      channelsService.startWatchingDirectory();
      socialService.start();

      // Subscribe to real-time stores
      this.subscribeStores();

      // 4. Handle deep links (?join=CODE or ?channel=ID) or auto-join CH-01
      const params = new URLSearchParams(window.location.search);
      const joinCode = params.get('join');
      const channelParam = params.get('channel');

      if (joinCode) {
        try {
          const { channelId } = await channelsService.resolveChannelByCode(joinCode);
          await this.joinChannel(channelId);
          window.history.replaceState({}, '', window.location.pathname);
        } catch (err) {
          notifications.toast('Invite Code Error', err.message, 'warning');
          await this.joinChannel(DEFAULT_CHANNEL_ID);
        }
      } else if (channelParam) {
        await this.joinChannel(channelParam);
      } else {
        await this.joinChannel(DEFAULT_CHANNEL_ID);
      }
    } catch (err) {
      console.error('[Boot Error]', err);
      this.updateStatusBanner(false, `Connection error: ${err.message}`);
      notifications.toast('Firebase Connection Issue', err.message, 'error', 7000);
      this.renderActiveView();
    }
  }

  subscribeStores() {
    channelsService.subscribeChannels(() => {
      this.renderSidebarChannels();
      if (this.activeNav === 'channels') this.channelsView.render();
    });

    channelsService.subscribeActive(({ channelId, meta, members }) => {
      this.updateTopbar();
      this.renderSidebarChannels();

      // Sync WebRTC peer mesh with online members in active channel
      if (channelId && members) {
        const onlineUids = Object.values(members)
          .filter((m) => m.online)
          .map((m) => m.uid);
        webrtcManager.syncPeers(onlineUids);
      }

      if (this.activeNav === 'radio') {
        this.pttView.renderMain();
        this.pttView.renderPanel();
      }
      void meta;
    });

    channelsService.subscribeMessages((msgs) => {
      if (this.lastMsgCount > 0 && msgs.length > this.lastMsgCount) {
        const latest = msgs[msgs.length - 1];
        if (latest && latest.uid !== firebaseService.user?.uid) {
          notifications.notify({
            title: `${channelsService.activeMeta?.name || 'Channel'} • ${latest.displayName}`,
            body: latest.text,
            category: 'channelMessages',
            tag: `msg-${channelsService.activeChannelId}`
          });
        }
      }
      this.lastMsgCount = msgs.length;
      if (this.activeNav === 'radio' && this.pttView.panelTab === 'chat') {
        this.pttView.renderPanel();
      }
    });

    this.floorControl.onChange((floor) => {
      const myUid = firebaseService.user?.uid;
      const isReceiving = Boolean(floor && floor.uid && floor.uid !== myUid);
      webrtcManager.setReceivingMode(isReceiving);
      if (this.activeNav === 'radio') {
        this.pttView.renderMain();
        if (this.pttView.panelTab === 'members') this.pttView.renderPanel();
      }
    });

    socialService.subscribeSocial((snap) => {
      const reqCount = snap.friendRequests.length;
      document.querySelectorAll('[data-contacts-badge]').forEach((el) => {
        el.textContent = reqCount > 0 ? String(reqCount) : '';
        el.classList.toggle('hidden', reqCount === 0);
      });
      if (this.activeNav === 'contacts') this.contactsView.render();
    });

    socialService.subscribeIncomingCall((call) => this.renderCallOverlay(call, socialService.activeCall));
    socialService.subscribeActiveCall((call) => this.renderCallOverlay(socialService.incomingCall, call));

    storage.subscribe((prefs) => {
      this.renderSidebarChannels();
      if (prefs.keepAwake) this.manageWakeLock();
      else this.releaseWakeLock();
    });
  }

  async joinChannel(channelId, { passcode = '', switchOnly = false } = {}) {
    if (switchOnly) {
      this.setView('radio');
      return;
    }

    try {
      // Stop any active transmission before switching
      if (this.pttView.transmitting) {
        await this.pttView.stopTransmit();
      }

      this.lastMsgCount = 0;
      const meta = await channelsService.joinChannel(channelId, passcode);

      // Attach floor arbitration & WebRTC mesh for this channel
      this.floorControl.attach(channelId, (reason) => {
        this.pttView.transmitting = false;
        webrtcManager.setTransmitting(false);
        notifications.toast('Transmission Ended', reason, 'warning');
        if (this.activeNav === 'radio') this.pttView.renderMain();
      });

      await webrtcManager.joinChannelSession(channelId);
      const onlineUids = Object.values(channelsService.activeMembers || {})
        .filter((m) => m.online)
        .map((m) => m.uid);
      webrtcManager.syncPeers(onlineUids);

      this.setView('radio');
      notifications.toast('Tuned In', `${meta.name} (${meta.code})`, 'success', 2400);
    } catch (err) {
      if (err.code === 'PASSCODE_REQUIRED' && err.channelMeta) {
        openPasscodePromptModal(err.channelMeta, async (enteredPass) => {
          await this.joinChannel(channelId, { passcode: enteredPass });
        });
        return;
      }
      notifications.toast('Could Not Join Channel', err.message, 'error');
    }
  }

  async startDirectCall(targetUser) {
    try {
      this.preCallChannelId = channelsService.activeChannelId || DEFAULT_CHANNEL_ID;
      const call = await socialService.startDirectCall(targetUser);
      await this.joinChannel(call.channelId);
      await webrtcManager.initMicrophone();
      notifications.toast('Calling...', `Ringing ${targetUser.displayName}`, 'info');
    } catch (err) {
      notifications.toast('Call Failed', err.message, 'error');
    }
  }

  renderCallOverlay(incoming, active) {
    const root = document.getElementById('call-overlay-root');
    if (!root) return;

    if (this.activeCallTimer) {
      clearInterval(this.activeCallTimer);
      this.activeCallTimer = null;
    }

    if (!incoming && !active) {
      root.innerHTML = '';
      return;
    }

    // Incoming ringing call
    if (incoming && !active) {
      root.innerHTML = `
        <div class="call-overlay" role="alertdialog" aria-label="Incoming voice call">
          <div class="call-ring-icon">
            ${renderAvatar({ avatar: incoming.callerAvatar, displayName: incoming.callerName, size: 'xl' })}
          </div>
          <div>
            <span class="pill success" style="margin-bottom:8px">Incoming Private Voice Call</span>
            <h2 style="font-size:26px;font-weight:800">${escapeHtml(incoming.callerName)}</h2>
            <p style="color:var(--text-secondary);font-size:14px">Encrypted WebRTC 1-to-1 voice room</p>
          </div>
          <div class="call-actions">
            <button class="call-circle-btn reject" id="btn-call-reject" aria-label="Reject call">${ICONS.phoneOff}</button>
            <button class="call-circle-btn accept" id="btn-call-accept" aria-label="Accept call">${ICONS.phone}</button>
          </div>
        </div>
      `;

      root.querySelector('#btn-call-reject')?.addEventListener('click', () => {
        socialService.rejectIncomingCall(incoming);
      });

      root.querySelector('#btn-call-accept')?.addEventListener('click', async () => {
        this.preCallChannelId = channelsService.activeChannelId || DEFAULT_CHANNEL_ID;
        const accepted = await socialService.acceptIncomingCall(incoming);
        if (accepted?.channelId) {
          await this.joinChannel(accepted.channelId);
          await webrtcManager.initMicrophone();
          webrtcManager.setTransmitting(true); // Full-duplex private voice call!
        }
      });
      return;
    }

    // Active / Outgoing ringing direct call
    if (active) {
      const myUid = firebaseService.user?.uid;
      const isCaller = active.callerUid === myUid;
      const peerName = isCaller ? active.calleeName : active.callerName;
      const peerAvatar = isCaller ? active.calleeAvatar : active.callerAvatar;
      const statusText =
        active.status === 'ringing'
          ? 'Ringing...'
          : active.status === 'active'
            ? 'Connected • Private Voice'
            : active.status === 'rejected'
              ? 'Call Declined'
              : 'Call Ended';

      if (active.status === 'active') {
        webrtcManager.setTransmitting(!this.pttView.micMuted);
      }

      root.innerHTML = `
        <div class="call-overlay" role="dialog" aria-label="Active private voice call">
          ${renderAvatar({ avatar: peerAvatar, displayName: peerName, size: 'xl', speaking: active.status === 'active' })}
          <div>
            <span class="pill ${active.status === 'active' ? 'success' : 'warning'}" style="margin-bottom:8px">${escapeHtml(statusText)}</span>
            <h2 style="font-size:26px;font-weight:800">${escapeHtml(peerName)}</h2>
            <p class="mono" id="active-call-timer" style="font-size:18px;color:var(--accent);margin-top:6px">
              ${active.answeredAt ? formatDuration(Date.now() - active.answeredAt) : '00:00'}
            </p>
          </div>
          <div class="call-actions">
            <button class="call-circle-btn neutral" id="btn-call-mute" aria-label="Mute microphone">
              ${this.pttView.micMuted ? ICONS.micOff : ICONS.mic}
            </button>
            <button class="call-circle-btn reject" id="btn-call-hangup" aria-label="End call">
              ${ICONS.phoneOff}
            </button>
          </div>
        </div>
      `;

      if (active.status === 'active' && active.answeredAt) {
        this.activeCallTimer = setInterval(() => {
          const tEl = root.querySelector('#active-call-timer');
          if (tEl) tEl.textContent = formatDuration(Date.now() - active.answeredAt);
        }, 500);
      }

      root.querySelector('#btn-call-mute')?.addEventListener('click', () => {
        this.pttView.micMuted = !this.pttView.micMuted;
        webrtcManager.setTransmitting(!this.pttView.micMuted);
        this.renderCallOverlay(null, active);
      });

      root.querySelector('#btn-call-hangup')?.addEventListener('click', async () => {
        webrtcManager.setTransmitting(false);
        await socialService.endActiveCall();
        const returnTo = this.preCallChannelId || DEFAULT_CHANNEL_ID;
        this.preCallChannelId = null;
        await this.joinChannel(returnTo);
      });
    }
  }

  setView(viewId) {
    this.activeNav = viewId;
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === viewId);
    });
    this.updateTopbar();
    this.renderActiveView();
  }

  renderActiveView() {
    const viewEl = document.getElementById('view-container');
    const panelEl = document.getElementById('channel-panel');
    if (!viewEl || !panelEl) return;

    const showPanel = this.activeNav === 'radio' && this.panelOpen;
    panelEl.classList.toggle('collapsed', !showPanel);
    viewEl.classList.toggle('ptt-mode', this.activeNav === 'radio');

    if (this.activeNav === 'radio') {
      this.pttView.mount(viewEl, panelEl);
    } else if (this.activeNav === 'channels') {
      soundEngine.destroyVisualizer();
      this.channelsView.mount(viewEl);
    } else if (this.activeNav === 'contacts') {
      soundEngine.destroyVisualizer();
      this.contactsView.mount(viewEl);
    } else if (this.activeNav === 'settings') {
      soundEngine.destroyVisualizer();
      this.settingsView.mount(viewEl);
    }
  }

  renderNavigationChrome() {
    const labels = {
      radio: t('nav_radio'),
      channels: t('nav_channels'),
      contacts: t('nav_contacts'),
      settings: t('nav_settings')
    };
    document.querySelectorAll('[data-nav-label]').forEach((el) => {
      el.textContent = labels[el.dataset.navLabel] || el.textContent;
    });
    this.updateTopbar();
    this.renderSidebarProfile();
    this.renderSidebarChannels();
  }

  updateTopbar() {
    const titleEl = document.getElementById('topbar-title');
    const subEl = document.getElementById('topbar-subtitle');
    const panelToggleBtn = document.getElementById('btn-toggle-panel');
    if (!titleEl || !subEl) return;

    if (this.activeNav === 'radio') {
      const meta = channelsService.activeMeta;
      const online = Object.values(channelsService.activeMembers || {}).filter((m) => m.online).length;
      titleEl.textContent = meta?.name || 'CH-01 — Open Frequency';
      subEl.textContent = meta
        ? `Code ${meta.code} • ${online} online`
        : 'Push-to-Talk Radio';
      panelToggleBtn?.classList.remove('hidden');
      panelToggleBtn?.classList.toggle('active', this.panelOpen);
    } else {
      panelToggleBtn?.classList.add('hidden');
      const map = {
        channels: [t('channels_title'), t('channels_sub')],
        contacts: [t('contacts_title'), t('contacts_sub')],
        settings: [t('settings_title'), `Walkie-Talkie Pro v${APP_VERSION}`]
      };
      const [title, sub] = map[this.activeNav] || ['Walkie-Talkie', ''];
      titleEl.textContent = title;
      subEl.textContent = sub;
    }
  }

  renderSidebarProfile() {
    const el = document.getElementById('sidebar-profile');
    if (!el) return;
    const prof = firebaseService.profile;
    if (!prof) {
      el.innerHTML = '<div class="skeleton" style="width:100%;height:42px"></div>';
      return;
    }
    el.innerHTML = `
      ${renderAvatar({ avatar: prof.avatar, displayName: prof.displayName, size: 'sm', status: prof.status || 'online' })}
      <div style="flex:1;min-width:0">
        <div style="font-size:13.5px;font-weight:700" class="truncate">${escapeHtml(prof.displayName)}</div>
        <div style="font-size:11.5px;color:var(--text-muted)" class="truncate">
          ${prof.username ? `@${escapeHtml(prof.username)}` : prof.isAnonymous ? 'Guest Operator' : 'Online'}
        </div>
      </div>
      <button class="btn-icon" id="sidebar-profile-settings" title="Account & Profile" style="width:32px;height:32px">
        ${ICONS.settings}
      </button>
    `;
    el.querySelector('#sidebar-profile-settings')?.addEventListener('click', () => this.setView('settings'));
  }

  renderSidebarChannels() {
    const el = document.getElementById('sidebar-channel-list');
    if (!el) return;
    const all = channelsService.getAllChannels();
    const favs = new Set(storage.get('favoriteChannels') || []);
    const activeId = channelsService.activeChannelId;

    const sorted = [...all]
      .sort((a, b) => (favs.has(b.id) ? 1 : 0) - (favs.has(a.id) ? 1 : 0))
      .slice(0, 12);

    if (sorted.length === 0) {
      el.innerHTML = '<div class="skeleton" style="height:34px;margin-bottom:6px"></div><div class="skeleton" style="height:34px"></div>';
      return;
    }

    el.innerHTML = sorted
      .map(
        (ch) => `
      <button class="sidebar-channel-btn ${ch.id === activeId ? 'active' : ''}" data-quick-ch="${escapeHtml(ch.id)}">
        <span class="sidebar-channel-dot"></span>
        <span class="truncate" style="flex:1">${escapeHtml(ch.name)}</span>
        <span class="mono" style="font-size:11px;color:var(--text-muted)">${ch.onlineCount || 0}</span>
      </button>
    `
      )
      .join('');

    el.querySelectorAll('[data-quick-ch]').forEach((btn) => {
      btn.addEventListener('click', () => this.joinChannel(btn.dataset.quickCh));
    });
  }

  updateStatusBanner(connected, customError = null) {
    const banner = document.getElementById('status-banner');
    if (!banner) return;
    if (customError) {
      banner.className = 'status-banner error';
      banner.textContent = customError;
      banner.classList.remove('hidden');
      return;
    }
    if (!navigator.onLine || !connected) {
      banner.className = 'status-banner';
      banner.textContent = !navigator.onLine
        ? t('offline_banner')
        : 'Reconnecting to real-time voice signaling...';
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme || 'dark');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.content = theme === 'light' ? '#f1f5f9' : theme === 'midnight' ? '#000000' : '#0b1120';
    }
  }

  bindGlobalEvents() {
    // Navigation buttons (sidebar + mobile bottom nav)
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => this.setView(btn.dataset.nav));
    });

    // Side panel toggle
    document.getElementById('btn-toggle-panel')?.addEventListener('click', () => {
      this.panelOpen = !this.panelOpen;
      this.updateTopbar();
      document.getElementById('channel-panel')?.classList.toggle('collapsed', !this.panelOpen);
      if (this.panelOpen && this.activeNav === 'radio') this.pttView.renderPanel();
    });

    // Quick theme toggle button in top bar
    document.getElementById('btn-quick-theme')?.addEventListener('click', () => {
      const next = storage.get('theme') === 'light' ? 'dark' : 'light';
      storage.update({ theme: next });
      this.applyTheme(next);
      if (this.activeNav === 'settings') this.settingsView.render();
    });

    // PWA Install prompt handling
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e;
      document.getElementById('btn-install-pwa')?.classList.remove('hidden');
    });

    document.getElementById('btn-install-pwa')?.addEventListener('click', async () => {
      if (!this.deferredInstallPrompt) return;
      this.deferredInstallPrompt.prompt();
      const { outcome } = await this.deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') {
        notifications.toast('App Installed', 'Walkie-Talkie Pro added to your home screen!', 'success');
      }
      this.deferredInstallPrompt = null;
      document.getElementById('btn-install-pwa')?.classList.add('hidden');
    });

    // Keyboard shortcuts (Spacebar hold-to-talk, M mute, S speaker, 1-4 views)
    window.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) {
        return;
      }
      if (e.code === 'Space' && !e.repeat && this.activeNav === 'radio') {
        e.preventDefault();
        soundEngine.unlock();
        this.pttView.startTransmit();
      } else if (e.key.toLowerCase() === 'm') {
        this.pttView.toggleMicMute();
      } else if (e.key.toLowerCase() === 's') {
        this.pttView.toggleSpeakerMute();
      } else if (e.key === '1') {
        this.setView('radio');
      } else if (e.key === '2') {
        this.setView('channels');
      } else if (e.key === '3') {
        this.setView('contacts');
      } else if (e.key === '4') {
        this.setView('settings');
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space' && this.pttView.transmitting && !storage.get('latchMode')) {
        e.preventDefault();
        this.pttView.stopTransmit();
      }
    });

    // Unlock audio autoplay on first user gesture
    window.addEventListener(
      'pointerdown',
      () => {
        soundEngine.unlock();
        webrtcManager.unlockRemoteAudioPlayback();
      },
      { once: true }
    );

    // Network online/offline listeners
    window.addEventListener('online', () => {
      this.updateStatusBanner(firebaseService.connected);
      notifications.toast('Back Online', 'Restoring real-time voice connections...', 'success', 2500);
    });
    window.addEventListener('offline', () => {
      this.updateStatusBanner(false);
    });

    // Bluetooth / audio device hot-plug detection
    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        notifications.toast('Audio Device Changed', 'Bluetooth or audio hardware updated.', 'info', 2500);
        if (this.activeNav === 'settings') this.settingsView.mount(document.getElementById('view-container'));
      });
    }

    // Visibility changes: clear unread badge & re-acquire Wake Lock
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        notifications.clearUnread();
        if (storage.get('keepAwake')) this.manageWakeLock();
      }
    });

    // Clean teardown on page unload
    window.addEventListener('beforeunload', () => {
      this.floorControl.detach();
      webrtcManager.destroy();
      socialService.stop();
    });
  }

  async manageWakeLock() {
    if (!storage.get('keepAwake') || !('wakeLock' in navigator) || document.hidden) return;
    try {
      if (!this.wakeLockSentinel) {
        this.wakeLockSentinel = await navigator.wakeLock.request('screen');
        this.wakeLockSentinel.addEventListener('release', () => {
          this.wakeLockSentinel = null;
        });
      }
    } catch {
      // Wake lock denied or unsupported
    }
  }

  async releaseWakeLock() {
    if (this.wakeLockSentinel) {
      try {
        await this.wakeLockSentinel.release();
      } catch {}
      this.wakeLockSentinel = null;
    }
  }

  registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js')
        .catch((err) => console.warn('[SW] Registration skipped:', err.message));
    });
  }
}

const app = new WalkieApp();
app.boot();
