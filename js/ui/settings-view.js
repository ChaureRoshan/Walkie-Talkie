/* ==========================================================================
   Walkie-Talkie Pro — Settings, Auth Upgrade, Audio, TURN, Diagnostics & Help
   ========================================================================== */

import { APP_VERSION, AUDIO_PROFILES, THEMES, LANGUAGES } from '../config.js';
import { t, setLanguage } from '../i18n.js';
import { firebaseService } from '../firebase-service.js';
import { webrtcManager } from '../webrtc-manager.js';
import { storage } from '../storage.js';
import { notifications } from '../notifications.js';
import { runConnectionDiagnostics } from '../diagnostics.js';
import { escapeHtml, compressAvatarFile } from '../utils.js';
import { ICONS, openModal, renderAvatar } from './modal.js';

export class SettingsView {
  constructor({ onThemeChange, onLanguageChange, onAudioReinit }) {
    this.onThemeChange = onThemeChange;
    this.onLanguageChange = onLanguageChange;
    this.onAudioReinit = onAudioReinit;
    this.container = null;
    this.devices = { inputs: [], outputs: [], sinkIdSupported: false };
    this.diagResults = null;
  }

  async mount(container) {
    this.container = container;
    this.devices = await webrtcManager.listAudioDevices();
    this.render();
  }

  render() {
    if (!this.container) return;
    const prefs = storage.get();
    const user = firebaseService.user;
    const prof = firebaseService.profile || {};
    const isGuest = Boolean(user?.isAnonymous);
    const notifPerm = notifications.getPermission();

    this.container.innerHTML = `
      <div class="settings-grid" style="margin:0 auto">
        <div class="page-header">
          <div>
            <h1 class="page-title">${t('settings_title')}</h1>
            <p class="page-subtitle">${t('settings_sub')}</p>
          </div>
          <span class="pill mono">v${APP_VERSION}</span>
        </div>

        <!-- 1. User Profile & Account -->
        <section class="card">
          <div class="settings-card-header">
            <h2 class="settings-card-title">👤 Profile & Account</h2>
            <span class="pill ${isGuest ? 'warning' : 'success'}">${isGuest ? 'Guest (Anonymous)' : 'Registered Account'}</span>
          </div>

          <div style="display:flex;align-items:center;gap:16px;margin-bottom:16px;flex-wrap:wrap">
            ${renderAvatar({ avatar: prof.avatar, displayName: prof.displayName, size: 'lg', status: prof.status || 'online' })}
            <div style="flex:1;min-width:180px">
              <div style="font-size:17px;font-weight:800">${escapeHtml(prof.displayName || 'Operator')}</div>
              <div style="font-size:12.5px;color:var(--text-secondary)">
                ${prof.username ? `@${escapeHtml(prof.username)}` : 'No @username set'} • UID: <span class="mono">${escapeHtml((user?.uid || '').slice(0, 10))}…</span>
              </div>
              <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
                <label class="btn btn-secondary btn-sm" style="cursor:pointer">
                  Upload Avatar
                  <input id="avatar-file-input" type="file" accept="image/*" class="hidden">
                </label>
                ${isGuest
                  ? `<button class="btn btn-primary btn-sm" id="btn-auth-modal">Upgrade / Sign In</button>`
                  : `<button class="btn btn-danger btn-sm" id="btn-sign-out">Sign Out</button>`}
              </div>
            </div>
          </div>

          <form id="profile-form">
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
              <div class="field">
                <label for="prof-name">Display Name</label>
                <input id="prof-name" class="input" value="${escapeHtml(prof.displayName || '')}" maxlength="48" required>
              </div>
              <div class="field">
                <label for="prof-username">Unique Username</label>
                <input id="prof-username" class="input mono" value="${escapeHtml(prof.username || '')}" placeholder="e.g. alpha_01" maxlength="24">
                <span class="field-hint">3–24 chars: lowercase letters, numbers, underscores</span>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
              <div class="field">
                <label for="prof-status">Availability Status</label>
                <select id="prof-status" class="select">
                  <option value="online" ${prof.status === 'online' ? 'selected' : ''}>🟢 Online</option>
                  <option value="away" ${prof.status === 'away' ? 'selected' : ''}>🟡 Away</option>
                  <option value="busy" ${prof.status === 'busy' ? 'selected' : ''}>🔴 Busy / Do Not Disturb</option>
                </select>
              </div>
              <div class="field">
                <label for="prof-msg">Custom Status Message</label>
                <input id="prof-msg" class="input" value="${escapeHtml(prof.statusMessage || '')}" maxlength="120" placeholder="e.g. On channel CH-01">
              </div>
            </div>
            <button type="submit" class="btn btn-primary btn-sm">Save Profile</button>
          </form>
        </section>

        <!-- 2. Audio, Microphone & Quality -->
        <section class="card">
          <div class="settings-card-header">
            <h2 class="settings-card-title">🎙️ Audio, Microphone & WebRTC Quality</h2>
            <button class="btn btn-secondary btn-sm" id="btn-refresh-devices">Refresh Devices</button>
          </div>

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px">
            <div class="field">
              <label for="sel-input-device">Microphone Input (Supports Bluetooth Headsets)</label>
              <select id="sel-input-device" class="select">
                <option value="">System Default Microphone</option>
                ${this.devices.inputs
                  .map(
                    (d, i) =>
                      `<option value="${escapeHtml(d.deviceId)}" ${prefs.inputDeviceId === d.deviceId ? 'selected' : ''}>${escapeHtml(d.label || `Microphone ${i + 1}`)}</option>`
                  )
                  .join('')}
              </select>
            </div>

            <div class="field">
              <label for="sel-output-device">Speaker Output ${this.devices.sinkIdSupported ? '' : '(OS-managed on this browser)'}</label>
              <select id="sel-output-device" class="select" ${this.devices.sinkIdSupported ? '' : 'disabled'}>
                <option value="">System Default Speaker</option>
                ${this.devices.outputs
                  .map(
                    (d, i) =>
                      `<option value="${escapeHtml(d.deviceId)}" ${prefs.outputDeviceId === d.deviceId ? 'selected' : ''}>${escapeHtml(d.label || `Speaker ${i + 1}`)}</option>`
                  )
                  .join('')}
              </select>
            </div>
          </div>

          <div class="field">
            <label for="sel-audio-quality">Audio Bitrate & Bandwidth Mode</label>
            <select id="sel-audio-quality" class="select">
              ${Object.values(AUDIO_PROFILES)
                .map(
                  (p) =>
                    `<option value="${p.id}" ${prefs.audioQuality === p.id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`
                )
                .join('')}
            </select>
            <span class="field-hint">Low Bandwidth (16 kbps + DTX) is ideal for weak 3G/4G cellular links.</span>
          </div>

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;margin-bottom:12px">
            <div class="field" style="margin-bottom:0">
              <label for="rng-mic-gain">Microphone Sensitivity (Gain): <span class="mono" id="lbl-mic-gain">${Math.round(prefs.micGain * 100)}%</span></label>
              <input id="rng-mic-gain" class="range" type="range" min="0.3" max="2.2" step="0.05" value="${prefs.micGain}">
            </div>
            <div class="field" style="margin-bottom:0">
              <label for="rng-vad-thresh">VAD Voice Trigger Threshold: <span class="mono" id="lbl-vad-thresh">${Math.round(prefs.vadThreshold * 100)}%</span></label>
              <input id="rng-vad-thresh" class="range" type="range" min="0.05" max="0.45" step="0.01" value="${prefs.vadThreshold}">
            </div>
          </div>

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-bottom:8px">
            <div class="field" style="margin-bottom:0">
              <label for="sel-ptt-sound">Push-to-Talk Sound Effect</label>
              <select id="sel-ptt-sound" class="select">
                <option value="roger" ${prefs.pttSound === 'roger' ? 'selected' : ''}>Classic Roger Beep + Squelch</option>
                <option value="chirp" ${prefs.pttSound === 'chirp' ? 'selected' : ''}>Tactical Chirp</option>
                <option value="click" ${prefs.pttSound === 'click' ? 'selected' : ''}>Subtle Click</option>
                <option value="off" ${prefs.pttSound === 'off' ? 'selected' : ''}>Silent (Off)</option>
              </select>
            </div>
            <div class="field" style="margin-bottom:0">
              <label for="sel-notif-sound">Notification Sound</label>
              <select id="sel-notif-sound" class="select">
                <option value="chime" ${prefs.notificationSound === 'chime' ? 'selected' : ''}>Soft Chime</option>
                <option value="beep" ${prefs.notificationSound === 'beep' ? 'selected' : ''}>Radio Beep</option>
                <option value="off" ${prefs.notificationSound === 'off' ? 'selected' : ''}>Silent (Off)</option>
              </select>
            </div>
          </div>

          ${this._toggleRow('chk-ns', 'Noise Suppression', 'Reduces wind, fan, and background traffic noise', prefs.noiseSuppression)}
          ${this._toggleRow('chk-ec', 'Echo Cancellation', 'Prevents speaker feedback loops when using phone speaker', prefs.echoCancellation)}
          ${this._toggleRow('chk-agc', 'Automatic Gain Control', 'Normalizes quiet and loud speakers automatically', prefs.autoGainControl)}
          ${this._toggleRow('chk-haptics', 'Haptic Vibration Feedback', 'Tactile feedback on PTT press/release (Android)', prefs.haptics)}
          ${this._toggleRow('chk-wakelock', 'Keep Screen Awake While Active', 'Uses Screen Wake Lock API so Android does not suspend audio mid-session', prefs.keepAwake)}
        </section>

        <!-- 3. Network & Custom TURN Relay -->
        <section class="card">
          <div class="settings-card-header">
            <h2 class="settings-card-title">🌐 Network & TURN Relay Configuration</h2>
            <span class="pill ${prefs.turnConfig?.enabled ? 'success' : 'info'}">${prefs.turnConfig?.enabled ? 'TURN Enabled' : 'STUN Only'}</span>
          </div>
          <p style="font-size:13px;color:var(--text-secondary);margin-bottom:12px">
            Public STUN servers work on most Wi-Fi networks, but restrictive corporate firewalls and symmetric 4G/5G NATs require a TURN relay.
            Credentials are stored <strong>only locally in your browser</strong> and never committed to GitHub.
          </p>
          <form id="turn-form">
            ${this._toggleRow('chk-turn-enabled', 'Enable Custom TURN Server', 'Use your own coturn, Metered, Cloudflare Calls, or Twilio TURN credentials', prefs.turnConfig?.enabled)}
            <div class="field" style="margin-top:10px">
              <label for="turn-endpoint">Ephemeral ICE Credential Endpoint (Recommended HTTPS URL)</label>
              <input id="turn-endpoint" class="input mono" value="${escapeHtml(prefs.turnConfig?.credentialEndpoint || '')}" placeholder="https://your-worker.example.com/ice-servers">
              <span class="field-hint">Optional: JSON endpoint returning short-lived <code>{ "iceServers": [...] }</code> tokens.</span>
            </div>
            <div class="field">
              <label for="turn-urls">Or Static TURN URL(s) (comma-separated)</label>
              <input id="turn-urls" class="input mono" value="${escapeHtml(prefs.turnConfig?.urls || '')}" placeholder="turn:turn.example.com:3478?transport=udp, turns:turn.example.com:5349">
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
              <div class="field">
                <label for="turn-user">TURN Username</label>
                <input id="turn-user" class="input mono" value="${escapeHtml(prefs.turnConfig?.username || '')}" autocomplete="off">
              </div>
              <div class="field">
                <label for="turn-pass">TURN Credential</label>
                <input id="turn-pass" class="input mono" type="password" value="${escapeHtml(prefs.turnConfig?.credential || '')}" autocomplete="off">
              </div>
            </div>
            <button type="submit" class="btn btn-secondary btn-sm">Save TURN Settings</button>
          </form>
        </section>

        <!-- 4. Notifications -->
        <section class="card">
          <div class="settings-card-header">
            <h2 class="settings-card-title">🔔 Notifications</h2>
            <button class="btn btn-secondary btn-sm" id="btn-req-notif">
              ${notifPerm === 'granted' ? 'Permission Granted ✓' : 'Enable Browser Notifications'}
            </button>
          </div>
          ${this._toggleRow('chk-notif-calls', 'Incoming Private Calls', 'Alert when a contact calls you directly', prefs.notifications?.incomingCalls)}
          ${this._toggleRow('chk-notif-fr', 'Friend Requests', 'Alert when someone sends a contact request', prefs.notifications?.friendRequests)}
          ${this._toggleRow('chk-notif-chat', 'Channel Text Messages', 'Alert on new channel chat messages when app is in background', prefs.notifications?.channelMessages)}
        </section>

        <!-- 5. Appearance, Language & Data -->
        <section class="card">
          <div class="settings-card-header">
            <h2 class="settings-card-title">🎨 Appearance, Language & Preferences</h2>
          </div>
          <div class="field">
            <label>Color Theme</label>
            <div class="theme-swatches">
              ${THEMES.map(
                (th) => `
                <button type="button" class="theme-swatch ${prefs.theme === th.id ? 'active' : ''}" data-theme-pick="${th.id}">
                  <span class="swatch-preview" style="background:${th.preview}"></span>
                  <span>${escapeHtml(th.name)}</span>
                </button>
              `
              ).join('')}
            </div>
          </div>

          <div class="field" style="margin-top:14px">
            <label for="sel-lang">Interface Language</label>
            <select id="sel-lang" class="select">
              ${LANGUAGES.map(
                (l) => `<option value="${l.code}" ${prefs.language === l.code ? 'selected' : ''}>${escapeHtml(l.label)}</option>`
              ).join('')}
            </select>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
            <button class="btn btn-secondary btn-sm" id="btn-export-settings">${ICONS.download} Export Settings JSON</button>
            <label class="btn btn-secondary btn-sm" style="cursor:pointer">
              Import Settings JSON
              <input id="import-settings-input" type="file" accept="application/json" class="hidden">
            </label>
          </div>
        </section>

        <!-- 6. Connection Diagnostics -->
        <section class="card">
          <div class="settings-card-header">
            <h2 class="settings-card-title">🩺 Connection Diagnostics</h2>
            <button class="btn btn-primary btn-sm" id="btn-run-diag">Run Diagnostics</button>
          </div>
          <div id="diag-output" style="display:flex;flex-direction:column;gap:8px">
            ${this.diagResults
              ? this.diagResults
                  .map(
                    (r) => `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;background:var(--bg-surface-2)">
                  <div>
                    <div style="font-weight:700;font-size:13.5px">${escapeHtml(r.name)}</div>
                    <div style="font-size:12px;color:var(--text-secondary)">${escapeHtml(r.detail)}</div>
                  </div>
                  <span class="pill ${r.status === 'pass' ? 'success' : r.status === 'warn' ? 'warning' : 'danger'}">
                    ${r.status.toUpperCase()}
                  </span>
                </div>
              `
                  )
                  .join('')
              : '<p style="font-size:13px;color:var(--text-muted)">Click "Run Diagnostics" to test Firebase latency, WebRTC STUN/TURN candidates, microphone hardware, and PWA APIs.</p>'}
          </div>
        </section>

        <!-- 7. About, Android Background Guide & Help -->
        <section class="card">
          <div class="settings-card-header">
            <h2 class="settings-card-title">ℹ️ About, Keyboard Shortcuts & Android Background Guide</h2>
          </div>
          <div style="font-size:13px;color:var(--text-secondary);display:flex;flex-direction:column;gap:10px">
            <p><strong>Walkie-Talkie Pro v${APP_VERSION}</strong> — Open-source real-time WebRTC + Firebase Push-to-Talk PWA. Preserves compatibility with default frequency <span class="mono">CH-01</span>.</p>
            <div style="padding:12px;border-radius:12px;background:var(--warning-soft);border:1px solid rgba(245,158,11,0.28);color:var(--text-primary)">
              <strong>Important Android & Mobile Browser Limitation:</strong>
              <p style="margin-top:4px;font-size:12.5px;color:var(--text-secondary)">
                Chrome, Samsung Internet, and iOS Safari suspend web pages and release microphone capture when the screen locks or the browser moves to the background.
                Enable <em>"Keep Screen Awake"</em> above while actively monitoring a channel. True locked-screen background PTT requires a native Android foreground service (e.g., Capacitor/Kotlin wrapper).
              </p>
            </div>
            <p><strong>Keyboard Shortcuts:</strong> Hold <kbd>Space</kbd> to transmit • <kbd>M</kbd> toggle mic mute • <kbd>S</kbd> toggle speaker mute • <kbd>1–4</kbd> switch views.</p>
          </div>
        </section>
      </div>
    `;

    this._bindEvents();
  }

  _toggleRow(id, title, subtitle, checked) {
    return `
      <div class="toggle-row">
        <div class="toggle-info">
          <strong>${escapeHtml(title)}</strong>
          <span>${escapeHtml(subtitle)}</span>
        </div>
        <label class="switch">
          <input type="checkbox" id="${id}" ${checked ? 'checked' : ''}>
          <span class="switch-slider"></span>
        </label>
      </div>
    `;
  }

  _bindEvents() {
    // Avatar upload
    this.container.querySelector('#avatar-file-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await compressAvatarFile(file);
        await firebaseService.updateProfile({ avatar: dataUrl });
        notifications.toast('Avatar Updated', '', 'success');
        this.render();
      } catch (err) {
        notifications.toast('Avatar Error', err.message, 'error');
      }
    });

    // Profile save
    this.container.querySelector('#profile-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await firebaseService.updateProfile({
          displayName: this.container.querySelector('#prof-name').value,
          username: this.container.querySelector('#prof-username').value,
          statusMessage: this.container.querySelector('#prof-msg').value
        });
        await firebaseService.setUserStatus(this.container.querySelector('#prof-status').value);
        notifications.toast('Profile Saved', 'Your profile is synced across channels.', 'success');
        this.render();
      } catch (err) {
        notifications.toast('Profile Error', err.message, 'error');
      }
    });

    this.container.querySelector('#btn-auth-modal')?.addEventListener('click', () => this.openAuthModal());
    this.container.querySelector('#btn-sign-out')?.addEventListener('click', async () => {
      await firebaseService.signOutAndFallbackGuest();
      notifications.toast('Signed Out', 'Switched to anonymous guest session.', 'info');
      this.render();
    });

    // Audio settings
    this.container.querySelector('#btn-refresh-devices')?.addEventListener('click', async () => {
      this.devices = await webrtcManager.listAudioDevices();
      notifications.toast('Devices Refreshed', `${this.devices.inputs.length} mic(s) found.`, 'info');
      this.render();
    });

    this.container.querySelector('#sel-input-device')?.addEventListener('change', async (e) => {
      storage.update({ inputDeviceId: e.target.value });
      if (this.onAudioReinit) await this.onAudioReinit();
    });

    this.container.querySelector('#sel-output-device')?.addEventListener('change', async (e) => {
      storage.update({ outputDeviceId: e.target.value });
      await webrtcManager.setOutputDevice(e.target.value);
      notifications.toast('Speaker Output Updated', '', 'info');
    });

    this.container.querySelector('#sel-audio-quality')?.addEventListener('change', async (e) => {
      storage.update({ audioQuality: e.target.value });
      await webrtcManager.applyAudioQuality(e.target.value);
      notifications.toast('Audio Quality Updated', AUDIO_PROFILES[e.target.value]?.label || '', 'success');
    });

    const micGain = this.container.querySelector('#rng-mic-gain');
    micGain?.addEventListener('input', () => {
      const v = parseFloat(micGain.value);
      storage.update({ micGain: v });
      webrtcManager.setMicGain(v);
      const lbl = this.container.querySelector('#lbl-mic-gain');
      if (lbl) lbl.textContent = `${Math.round(v * 100)}%`;
    });

    const vadThresh = this.container.querySelector('#rng-vad-thresh');
    vadThresh?.addEventListener('input', () => {
      const v = parseFloat(vadThresh.value);
      storage.update({ vadThreshold: v });
      const lbl = this.container.querySelector('#lbl-vad-thresh');
      if (lbl) lbl.textContent = `${Math.round(v * 100)}%`;
    });

    this.container.querySelector('#sel-ptt-sound')?.addEventListener('change', (e) => {
      storage.update({ pttSound: e.target.value });
    });

    this.container.querySelector('#sel-notif-sound')?.addEventListener('change', (e) => {
      storage.update({ notificationSound: e.target.value });
    });

    const audioConstraintToggles = [
      ['#chk-ns', 'noiseSuppression'],
      ['#chk-ec', 'echoCancellation'],
      ['#chk-agc', 'autoGainControl']
    ];
    audioConstraintToggles.forEach(([sel, key]) => {
      this.container.querySelector(sel)?.addEventListener('change', async (e) => {
        storage.update({ [key]: e.target.checked });
        if (this.onAudioReinit) await this.onAudioReinit();
      });
    });

    this.container.querySelector('#chk-haptics')?.addEventListener('change', (e) => {
      storage.update({ haptics: e.target.checked });
    });

    this.container.querySelector('#chk-wakelock')?.addEventListener('change', (e) => {
      storage.update({ keepAwake: e.target.checked });
    });

    // TURN save
    this.container.querySelector('#turn-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      storage.update({
        turnConfig: {
          enabled: this.container.querySelector('#chk-turn-enabled').checked,
          credentialEndpoint: this.container.querySelector('#turn-endpoint').value.trim(),
          urls: this.container.querySelector('#turn-urls').value.trim(),
          username: this.container.querySelector('#turn-user').value.trim(),
          credential: this.container.querySelector('#turn-pass').value
        }
      });
      await webrtcManager.resolveIceServers();
      notifications.toast('TURN Settings Saved', 'Applies to new peer connections & diagnostics.', 'success');
      this.render();
    });

    // Notifications
    this.container.querySelector('#btn-req-notif')?.addEventListener('click', async () => {
      const perm = await notifications.requestPermission();
      notifications.toast('Notification Permission', `Current status: ${perm}`, perm === 'granted' ? 'success' : 'warning');
      this.render();
    });

    this.container.querySelector('#chk-notif-calls')?.addEventListener('change', (e) => {
      storage.update({ notifications: { incomingCalls: e.target.checked } });
    });
    this.container.querySelector('#chk-notif-fr')?.addEventListener('change', (e) => {
      storage.update({ notifications: { friendRequests: e.target.checked } });
    });
    this.container.querySelector('#chk-notif-chat')?.addEventListener('change', (e) => {
      storage.update({ notifications: { channelMessages: e.target.checked } });
    });

    // Themes & Language
    this.container.querySelectorAll('[data-theme-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const theme = btn.dataset.themePick;
        storage.update({ theme });
        if (this.onThemeChange) this.onThemeChange(theme);
        this.render();
      });
    });

    this.container.querySelector('#sel-lang')?.addEventListener('change', (e) => {
      const lang = e.target.value;
      storage.update({ language: lang });
      setLanguage(lang);
      if (this.onLanguageChange) this.onLanguageChange(lang);
      this.render();
    });

    // Export / Import
    this.container.querySelector('#btn-export-settings')?.addEventListener('click', () => {
      const json = storage.exportSettingsJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `walkie-talkie-settings-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notifications.toast('Settings Exported', 'TURN credentials omitted for security.', 'success');
    });

    this.container.querySelector('#import-settings-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const prefs = storage.importSettingsJson(text);
        if (this.onThemeChange) this.onThemeChange(prefs.theme);
        setLanguage(prefs.language);
        if (this.onLanguageChange) this.onLanguageChange(prefs.language);
        notifications.toast('Settings Imported', 'Preferences restored successfully.', 'success');
        this.render();
      } catch (err) {
        notifications.toast('Import Failed', err.message, 'error');
      }
    });

    // Diagnostics
    this.container.querySelector('#btn-run-diag')?.addEventListener('click', async () => {
      const btn = this.container.querySelector('#btn-run-diag');
      btn.disabled = true;
      btn.textContent = 'Running...';
      this.diagResults = await runConnectionDiagnostics();
      this.render();
    });
  }

  openAuthModal() {
    let mode = 'upgrade'; // 'upgrade' | 'signin'
    openModal({
      title: 'Account Sign In & Guest Upgrade',
      contentHtml: `
        <p style="font-size:13px;color:var(--text-secondary);margin-bottom:14px">
          Upgrading your guest session preserves your existing UID, friends, and channel ownership.
        </p>
        <div class="filter-chips" style="margin-bottom:14px">
          <button type="button" class="chip active" id="auth-tab-up">Create / Upgrade Account</button>
          <button type="button" class="chip" id="auth-tab-in">Existing Account Sign In</button>
        </div>

        <form id="auth-email-form">
          <div class="field" id="auth-name-wrap">
            <label for="auth-name">Display Name</label>
            <input id="auth-name" class="input" value="${escapeHtml(firebaseService.profile?.displayName || '')}" maxlength="48">
          </div>
          <div class="field">
            <label for="auth-email">Email</label>
            <input id="auth-email" class="input" type="email" required autocomplete="email">
          </div>
          <div class="field">
            <label for="auth-pass">Password (min 6 chars)</label>
            <input id="auth-pass" class="input" type="password" required minlength="6" autocomplete="current-password">
          </div>
          <button type="submit" class="btn btn-primary" id="auth-submit-btn" style="width:100%">Upgrade Guest Account</button>
        </form>

        <div style="margin-top:12px;display:flex;flex-direction:column;gap:8px">
          <button type="button" class="btn btn-secondary" id="btn-google-auth" style="width:100%">Continue with Google</button>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-reset-pass">Forgot Password?</button>
        </div>
      `,
      onMount: (el, close) => {
        const tabUp = el.querySelector('#auth-tab-up');
        const tabIn = el.querySelector('#auth-tab-in');
        const nameWrap = el.querySelector('#auth-name-wrap');
        const submitBtn = el.querySelector('#auth-submit-btn');

        const setMode = (next) => {
          mode = next;
          tabUp.classList.toggle('active', mode === 'upgrade');
          tabIn.classList.toggle('active', mode === 'signin');
          nameWrap.classList.toggle('hidden', mode === 'signin');
          submitBtn.textContent = mode === 'upgrade' ? 'Upgrade Guest Account' : 'Sign In';
        };

        tabUp.addEventListener('click', () => setMode('upgrade'));
        tabIn.addEventListener('click', () => setMode('signin'));

        el.querySelector('#auth-email-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const email = el.querySelector('#auth-email').value;
          const pass = el.querySelector('#auth-pass').value;
          const name = el.querySelector('#auth-name').value;
          submitBtn.disabled = true;
          try {
            if (mode === 'upgrade') {
              await firebaseService.registerWithEmail(email, pass, name);
              notifications.toast('Account Upgraded!', 'Your profile & contacts have been preserved.', 'success');
            } else {
              await firebaseService.signInWithEmail(email, pass);
              notifications.toast('Signed In', 'Welcome back!', 'success');
            }
            close();
            this.render();
          } catch (err) {
            notifications.toast('Authentication Error', err.message, 'error');
            submitBtn.disabled = false;
          }
        });

        el.querySelector('#btn-google-auth').addEventListener('click', async () => {
          try {
            await firebaseService.signInWithGoogle();
            notifications.toast('Signed in with Google', '', 'success');
            close();
            this.render();
          } catch (err) {
            notifications.toast('Google Sign-In Notice', err.message, 'warning');
          }
        });

        el.querySelector('#btn-reset-pass').addEventListener('click', async () => {
          const email = el.querySelector('#auth-email').value;
          try {
            await firebaseService.sendPasswordReset(email);
            notifications.toast('Reset Email Sent', `Check ${email} for reset instructions.`, 'success');
          } catch (err) {
            notifications.toast('Reset Failed', err.message, 'warning');
          }
        });
      }
    });
  }
}
