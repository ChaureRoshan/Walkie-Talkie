/* ==========================================================================
   Walkie-Talkie Pro — Push-to-Talk Radio View & Side Channel Panel
   ========================================================================== */

import { DEFAULT_CHANNEL_ID } from '../config.js';
import { t } from '../i18n.js';
import { firebaseService } from '../firebase-service.js';
import { channelsService } from '../channels-service.js';
import { webrtcManager } from '../webrtc-manager.js';
import { storage } from '../storage.js';
import { soundEngine } from '../sound-engine.js';
import { notifications } from '../notifications.js';
import {
  escapeHtml,
  formatClockTime,
  formatDuration,
  vibrate
} from '../utils.js';
import { ICONS, renderAvatar } from './modal.js';
import { openChannelAdminModal, openReportModal } from './admin-view.js';
import { openShareChannelModal } from './channels-view.js';

const QUICK_EMOJIS = ['👍', '🔥', '✅', '😂', '👏', '📻'];

export class PttView {
  constructor({ floorControl, onSwitchToDefault }) {
    this.floorControl = floorControl;
    this.onSwitchToDefault = onSwitchToDefault;
    this.micMuted = false;
    this.transmitting = false;
    this.txTimer = null;
    this.txStartTs = 0;
    this.panelTab = 'members'; // 'members' | 'chat'
    this.container = null;
    this.panelContainer = null;
  }

  mount(container, panelContainer) {
    this.container = container;
    this.panelContainer = panelContainer;
    this.renderMain();
    this.renderPanel();
  }

  renderMain() {
    if (!this.container) return;
    const meta = channelsService.activeMeta;
    const members = Object.values(channelsService.activeMembers || {});
    const onlineCount = members.filter((m) => m.online).length;
    const floor = this.floorControl.currentFloor;
    const myUid = firebaseService.user?.uid;
    const isMyTx = this.transmitting || (floor && floor.uid === myUid);
    const isReceiving = Boolean(floor && floor.uid && floor.uid !== myUid);
    const isServerMuted = channelsService.isMyUserMuted();
    const prefs = storage.get();
    const stats = webrtcManager.stats;

    let displayStateClass = '';
    if (isMyTx) displayStateClass = 'state-tx';
    else if (isReceiving) displayStateClass = 'state-rx';

    let pttClass = '';
    let pttLabel = prefs.latchMode ? t('ptt_tap_latch') : t('ptt_press');
    let pttSub = prefs.latchMode ? 'Hands-free latch' : 'Hold button or Space';
    let ringClass = '';

    if (!webrtcManager.micReady) {
      pttLabel = t('ptt_listen_only');
      pttSub = 'Grant mic permission to talk';
    } else if (this.micMuted || isServerMuted) {
      pttClass = 'muted';
      pttLabel = t('ptt_muted');
      pttSub = isServerMuted ? 'Muted by channel moderator' : 'Tap Mic button to unmute';
    } else if (isMyTx) {
      pttClass = 'transmitting';
      ringClass = 'transmitting';
      pttLabel = t('ptt_talking');
      pttSub = prefs.latchMode ? t('ptt_tap_stop') : t('ptt_release');
    } else if (isReceiving) {
      pttClass = channelsService.canAdmin() ? 'receiving' : 'busy';
      ringClass = 'receiving';
      pttLabel = t('ptt_receiving');
      pttSub = channelsService.canAdmin()
        ? `${floor.displayName} (Priority override available)`
        : `${floor.displayName} is speaking`;
    }

    const isFav = meta && prefs.favoriteChannels.includes(meta.id);
    const qualityBars = `q-${Math.max(0, Math.min(4, stats.qualityScore || 0))}`;
    const rttLabel = stats.rttMs !== null ? `${stats.rttMs} ms` : (firebaseService.connected ? 'LIVE' : 'OFFLINE');

    this.container.innerHTML = `
      <div class="ptt-layout">
        ${meta?.announcement ? `
          <div class="announcement-bar" role="region" aria-label="Channel announcement">
            <span style="color:var(--accent);flex-shrink:0">${ICONS.bell}</span>
            <span class="truncate" style="flex:1">${escapeHtml(meta.announcement)}</span>
          </div>
        ` : ''}

        <section class="radio-display ${displayStateClass}" aria-label="Active channel readout">
          <div class="radio-header">
            <div style="min-width:0">
              <div class="radio-channel-code">
                <span>${meta?.type === 'private' ? '🔒 PRIVATE' : '📡 OPEN FREQ'}</span>
                <span>•</span>
                <span>CODE: ${escapeHtml(meta?.code || 'CH01')}</span>
              </div>
              <h2 class="radio-channel-name truncate">${escapeHtml(meta?.name || 'Connecting to CH-01...')}</h2>
            </div>

            <div class="radio-metrics">
              <span class="pill ${firebaseService.connected ? 'success' : 'warning'}" title="Network quality & latency">
                <span class="signal-bars ${qualityBars}" aria-hidden="true"><span></span><span></span><span></span><span></span></span>
                <span class="mono" id="rtt-metric">${escapeHtml(rttLabel)}</span>
              </span>
              <span class="pill" title="Online members in channel">
                <span class="status-dot online"></span>
                <span>${onlineCount} ${t('online')}</span>
              </span>
              ${meta ? `
                <button class="btn-icon ${isFav ? 'active' : ''}" id="btn-ptt-fav" title="Favorite channel" style="width:32px;height:32px">
                  ${isFav ? ICONS.starFilled : ICONS.star}
                </button>
              ` : ''}
              ${channelsService.canModerate() ? `
                <button class="btn-icon" id="btn-ptt-admin" title="Channel moderation" style="width:32px;height:32px">
                  ${ICONS.shield}
                </button>
              ` : ''}
            </div>
          </div>

          <div class="waveform-box">
            <div class="waveform-top">
              <div class="speaker-pill" id="speaker-status-pill">
                <span class="speaker-indicator ${isMyTx ? 'tx' : isReceiving ? 'rx' : 'ready'}"></span>
                <span>
                  ${isMyTx
                    ? `You are transmitting`
                    : isReceiving
                      ? `Speaking: ${escapeHtml(floor.displayName)}`
                      : webrtcManager.micReady
                        ? t('status_ready')
                        : 'Listen-Only Mode'}
                </span>
              </div>
              <span class="mono" id="tx-duration" style="font-size:12px;color:var(--text-secondary)">
                ${isMyTx ? formatDuration(Date.now() - (this.txStartTs || Date.now())) : `${stats.connectedPeers} peer${stats.connectedPeers === 1 ? '' : 's'} linked`}
              </span>
            </div>
            <canvas id="waveform-canvas" class="waveform-canvas" aria-label="Live audio waveform"></canvas>
            <div class="level-meter-track" title="Audio input/output level">
              <div id="level-meter-fill" class="level-meter-fill"></div>
            </div>
          </div>
        </section>

        <section class="ptt-stage" aria-label="Push-to-Talk controls">
          <div class="ptt-ring-wrapper ${ringClass}" id="ptt-ring-wrapper">
            <div class="ptt-pulse-ring"></div>
            <div class="ptt-pulse-ring"></div>
            <button
              id="ptt-button"
              class="ptt-button ${pttClass}"
              type="button"
              aria-pressed="${isMyTx ? 'true' : 'false'}"
              aria-label="${escapeHtml(pttLabel)}"
            >
              ${this.micMuted || isServerMuted ? ICONS.micOff : ICONS.mic}
              <span class="ptt-label">${escapeHtml(pttLabel)}</span>
              <span class="ptt-sublabel">${escapeHtml(pttSub)}</span>
            </button>
          </div>
          <p class="ptt-hint">
            Hold <kbd>Space</kbd> to transmit • <kbd>M</kbd> Mute Mic • <kbd>S</kbd> Mute Speaker
          </p>
        </section>

        <section class="ptt-dock" aria-label="Quick audio controls">
          <div class="ptt-controls-row">
            <button class="dock-btn ${this.micMuted ? 'danger' : ''}" id="dock-mic" type="button">
              ${this.micMuted ? ICONS.micOff : ICONS.mic}
              <span>${t('dock_mic')}</span>
            </button>

            <button class="dock-btn ${webrtcManager.speakerMuted ? 'danger' : ''}" id="dock-speaker" type="button">
              ${webrtcManager.speakerMuted ? ICONS.volumeOff : ICONS.volume}
              <span>${t('dock_speaker')}</span>
            </button>

            <button class="dock-btn ${prefs.latchMode ? 'active' : ''}" id="dock-latch" type="button" title="Toggle hands-free tap-to-talk mode">
              ${prefs.latchMode ? ICONS.lock : ICONS.unlock}
              <span>${t('dock_latch')}</span>
            </button>

            <button class="dock-btn ${prefs.vadEnabled ? 'active' : ''}" id="dock-vad" type="button" title="Toggle automatic voice activity detection">
              ${ICONS.wave}
              <span>${t('dock_vad')}</span>
            </button>

            <button class="dock-btn" id="dock-share" type="button" title="Share channel link & QR code">
              ${ICONS.share}
              <span>${t('dock_share')}</span>
            </button>
          </div>

          <div class="volume-row">
            ${webrtcManager.speakerMuted ? ICONS.volumeOff : ICONS.volume}
            <label for="radio-volume" class="sr-only">Speaker volume</label>
            <input id="radio-volume" class="range" type="range" min="0" max="1" step="0.02" value="${prefs.volume}">
            <span class="mono" id="volume-pct" style="min-width:38px;text-align:right">${Math.round(prefs.volume * 100)}%</span>
          </div>
        </section>
      </div>
    `;

    // Re-attach live waveform canvas
    const canvas = this.container.querySelector('#waveform-canvas');
    const levelFill = this.container.querySelector('#level-meter-fill');
    if (canvas) soundEngine.attachVisualizer(canvas, levelFill);

    this._bindMainEvents();
  }

  _bindMainEvents() {
    const pttBtn = this.container.querySelector('#ptt-button');
    if (pttBtn) {
      pttBtn.addEventListener('pointerdown', async (e) => {
        e.preventDefault();
        soundEngine.unlock();
        webrtcManager.unlockRemoteAudioPlayback();

        // If mic isn't initialized yet, request permission smoothly
        if (!webrtcManager.micReady) {
          const res = await webrtcManager.initMicrophone();
          if (!res.ok) {
            notifications.toast('Microphone Needed', res.error, 'warning');
          } else {
            notifications.toast('Microphone Ready', 'Press and hold PTT to transmit.', 'success');
          }
          this.renderMain();
          return;
        }

        const latch = storage.get('latchMode');
        if (latch) {
          if (this.transmitting) {
            await this.stopTransmit();
          } else {
            await this.startTransmit();
          }
          return;
        }

        // Pointer capture prevents Android thumb drift from accidentally dropping transmission!
        try {
          pttBtn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if unsupported
        }
        await this.startTransmit();
      });

      const releaseHandler = async (e) => {
        if (storage.get('latchMode')) return;
        if (e.pointerId && pttBtn.hasPointerCapture?.(e.pointerId)) {
          try { pttBtn.releasePointerCapture(e.pointerId); } catch {}
        }
        if (this.transmitting) {
          await this.stopTransmit();
        }
      };

      pttBtn.addEventListener('pointerup', releaseHandler);
      pttBtn.addEventListener('pointercancel', releaseHandler);
      pttBtn.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    this.container.querySelector('#dock-mic')?.addEventListener('click', () => this.toggleMicMute());
    this.container.querySelector('#dock-speaker')?.addEventListener('click', () => this.toggleSpeakerMute());

    this.container.querySelector('#dock-latch')?.addEventListener('click', async () => {
      const next = !storage.get('latchMode');
      if (this.transmitting && !next) await this.stopTransmit();
      storage.update({ latchMode: next });
      notifications.toast(
        next ? 'Hands-Free Latch Enabled' : 'Hold-to-Talk Mode',
        next ? 'Tap PTT once to start talking, tap again to stop.' : 'Press and hold PTT while speaking.',
        'info'
      );
      this.renderMain();
    });

    this.container.querySelector('#dock-vad')?.addEventListener('click', async () => {
      if (!webrtcManager.micReady) {
        const res = await webrtcManager.initMicrophone();
        if (!res.ok) {
          notifications.toast('Microphone Needed', res.error, 'warning');
          return;
        }
      }
      const next = !storage.get('vadEnabled');
      storage.update({ vadEnabled: next });
      notifications.toast(
        next ? 'Voice Activity Detection On' : 'Voice Activity Detection Off',
        next ? 'Automatically transmits when your voice exceeds threshold.' : 'Manual Push-to-Talk restored.',
        'info'
      );
      this.renderMain();
    });

    this.container.querySelector('#dock-share')?.addEventListener('click', () => {
      if (channelsService.activeMeta) {
        openShareChannelModal(channelsService.activeMeta);
      }
    });

    this.container.querySelector('#btn-ptt-fav')?.addEventListener('click', () => {
      const id = channelsService.activeChannelId;
      if (!id) return;
      const added = storage.toggleFavoriteChannel(id);
      notifications.toast(added ? 'Added to Favorites' : 'Removed from Favorites', '', 'info', 2000);
      this.renderMain();
    });

    this.container.querySelector('#btn-ptt-admin')?.addEventListener('click', () => {
      openChannelAdminModal(this.floorControl, this.onSwitchToDefault);
    });

    const volRange = this.container.querySelector('#radio-volume');
    const volPct = this.container.querySelector('#volume-pct');
    volRange?.addEventListener('input', () => {
      const val = parseFloat(volRange.value);
      storage.update({ volume: val });
      webrtcManager.setVolume(val);
      if (volPct) volPct.textContent = `${Math.round(val * 100)}%`;
    });
  }

  async startTransmit() {
    if (this.transmitting) return;
    if (this.micMuted || channelsService.isMyUserMuted()) {
      soundEngine.playBusyTone();
      notifications.toast('Microphone Muted', 'Unmute your microphone before transmitting.', 'warning', 2200);
      return;
    }

    if (!webrtcManager.micReady) {
      const res = await webrtcManager.initMicrophone();
      if (!res.ok) {
        notifications.toast('Microphone Unavailable', res.error, 'error');
        return;
      }
    }

    const res = await this.floorControl.acquire({
      role: channelsService.getMyRole(),
      isMuted: channelsService.isMyUserMuted()
    });

    if (!res.acquired) {
      soundEngine.playBusyTone();
      vibrate([30, 40, 30], storage.get('haptics'));
      notifications.toast('Frequency Busy', res.reason || 'Another user is speaking.', 'warning', 2200);
      return;
    }

    this.transmitting = true;
    this.txStartTs = Date.now();
    webrtcManager.setTransmitting(true);
    soundEngine.playPttStart(storage.get('pttSound'));
    vibrate(24, storage.get('haptics'));

    if (this.txTimer) clearInterval(this.txTimer);
    this.txTimer = setInterval(() => {
      const durEl = this.container?.querySelector('#tx-duration');
      if (durEl && this.transmitting) {
        durEl.textContent = formatDuration(Date.now() - this.txStartTs);
      }
    }, 500);

    this.renderMain();
  }

  async stopTransmit() {
    if (!this.transmitting) return;
    this.transmitting = false;
    if (this.txTimer) {
      clearInterval(this.txTimer);
      this.txTimer = null;
    }
    webrtcManager.setTransmitting(false);
    soundEngine.playPttStop(storage.get('pttSound'));
    vibrate(14, storage.get('haptics'));
    await this.floorControl.release();
    this.renderMain();
  }

  async toggleMicMute() {
    this.micMuted = !this.micMuted;
    if (this.micMuted && this.transmitting) {
      await this.stopTransmit();
    }
    notifications.toast(this.micMuted ? 'Microphone Muted' : 'Microphone Active', '', 'info', 1800);
    this.renderMain();
  }

  toggleSpeakerMute() {
    webrtcManager.setSpeakerMuted(!webrtcManager.speakerMuted);
    notifications.toast(webrtcManager.speakerMuted ? 'Speaker Muted' : 'Speaker Active', '', 'info', 1800);
    this.renderMain();
  }

  /* -------- Right Side Panel: Members & Channel Chat -------- */

  renderPanel() {
    if (!this.panelContainer) return;
    const members = Object.values(channelsService.activeMembers || {}).sort(
      (a, b) => Number(Boolean(b.online)) - Number(Boolean(a.online))
    );
    const messages = channelsService.activeMessages || [];
    const floor = this.floorControl.currentFloor;
    const myUid = firebaseService.user?.uid;

    this.panelContainer.innerHTML = `
      <div class="panel-tabs" role="tablist">
        <button class="panel-tab ${this.panelTab === 'members' ? 'active' : ''}" data-panel-tab="members" role="tab">
          ${t('members')} (${members.length})
        </button>
        <button class="panel-tab ${this.panelTab === 'chat' ? 'active' : ''}" data-panel-tab="chat" role="tab">
          ${t('chat')} (${messages.length})
        </button>
      </div>

      ${this.panelTab === 'members' ? `
        <div class="panel-body">
          ${members.length === 0 ? `
            <div class="empty-state">
              <p>No active members visible yet.</p>
            </div>
          ` : members.map((m) => {
            const isSpeaking = floor && floor.uid === m.uid;
            const isSelf = m.uid === myUid;
            return `
              <div class="member-item ${isSpeaking ? 'speaking' : ''}">
                ${renderAvatar({
                  avatar: m.avatar,
                  displayName: m.displayName,
                  size: 'sm',
                  status: m.online ? 'online' : 'offline',
                  speaking: isSpeaking
                })}
                <div class="member-info">
                  <div class="member-name">
                    <span class="truncate">${escapeHtml(m.displayName)}${isSelf ? ' (You)' : ''}</span>
                    ${m.role && m.role !== 'member' ? `<span class="role-tag ${escapeHtml(m.role)}">${escapeHtml(m.role)}</span>` : ''}
                  </div>
                  <div class="member-meta">
                    ${isSpeaking ? '<span style="color:var(--rx-color);font-weight:700">● Speaking now</span>' : m.muted ? '<span style="color:var(--danger)">Muted</span>' : m.online ? 'Listening' : 'Offline'}
                  </div>
                </div>
                ${!isSelf ? `
                  <button class="btn-ghost btn-sm" data-report-uid="${escapeHtml(m.uid)}" data-report-name="${escapeHtml(m.displayName)}" title="Report user" style="padding:4px 6px">
                    ${ICONS.flag}
                  </button>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      ` : `
        <div class="chat-messages" id="channel-chat-scroll">
          ${messages.length === 0 ? `
            <div class="empty-state">
              <p>No messages yet. Say hello to the channel!</p>
            </div>
          ` : messages.map((msg) => {
            const own = msg.uid === myUid;
            const reactions = msg.reactions || {};
            const reactionHtml = Object.entries(reactions)
              .map(([encEmoji, users]) => {
                const emoji = decodeURIComponent(encEmoji);
                const count = Object.keys(users || {}).length;
                if (!count) return '';
                const mine = Boolean(myUid && users[myUid]);
                return `<button class="reaction-chip ${mine ? 'active' : ''}" data-react-msg="${escapeHtml(msg.id)}" data-react-emoji="${escapeHtml(emoji)}">${escapeHtml(emoji)} ${count}</button>`;
              })
              .join('');

            return `
              <div class="chat-msg ${own ? 'own' : ''}">
                ${!own ? renderAvatar({ avatar: msg.avatar, displayName: msg.displayName, size: 'sm' }) : ''}
                <div class="chat-bubble">
                  <div class="chat-sender">
                    <span>${escapeHtml(msg.displayName)}</span>
                    <span class="chat-time">${formatClockTime(msg.createdAt)}</span>
                  </div>
                  <div>${escapeHtml(msg.text)}</div>
                  <div class="chat-reactions">
                    ${reactionHtml}
                    <button class="reaction-chip" data-quick-react="${escapeHtml(msg.id)}" title="Add reaction" style="opacity:0.7">+</button>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>

        <form class="chat-composer" id="channel-chat-form">
          <input id="channel-chat-input" type="text" maxlength="1000" placeholder="Message channel..." autocomplete="off">
          <button type="submit" class="btn btn-primary btn-sm" aria-label="Send message">${ICONS.send}</button>
        </form>
      `}
    `;

    // Bind panel tabs
    this.panelContainer.querySelectorAll('[data-panel-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.panelTab = btn.dataset.panelTab;
        this.renderPanel();
      });
    });

    // Bind member report buttons
    this.panelContainer.querySelectorAll('[data-report-uid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openReportModal({
          targetUid: btn.dataset.reportUid,
          targetName: btn.dataset.reportName,
          channelId: channelsService.activeChannelId
        });
      });
    });

    // Bind chat send & reactions
    const scrollBox = this.panelContainer.querySelector('#channel-chat-scroll');
    if (scrollBox) scrollBox.scrollTop = scrollBox.scrollHeight;

    this.panelContainer.querySelector('#channel-chat-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = this.panelContainer.querySelector('#channel-chat-input');
      const val = input.value.trim();
      if (!val) return;
      input.value = '';
      try {
        await channelsService.sendMessage(val);
      } catch (err) {
        notifications.toast('Message Blocked', err.message, 'warning');
      }
    });

    this.panelContainer.querySelectorAll('[data-react-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        channelsService.toggleReaction(btn.dataset.reactMsg, btn.dataset.reactEmoji);
      });
    });

    this.panelContainer.querySelectorAll('[data-quick-react]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const msgId = btn.dataset.quickReact;
        const bar = document.createElement('div');
        bar.style.cssText = 'display:flex;gap:4px;margin-top:4px;flex-wrap:wrap';
        bar.innerHTML = QUICK_EMOJIS.map(
          (e) => `<button type="button" class="reaction-chip">${e}</button>`
        ).join('');
        bar.querySelectorAll('button').forEach((eb, i) => {
          eb.addEventListener('click', () => {
            channelsService.toggleReaction(msgId, QUICK_EMOJIS[i]);
            bar.remove();
          });
        });
        btn.replaceWith(bar);
      });
    });
  }
}
