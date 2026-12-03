/* ==========================================================================
   Walkie-Talkie Pro — Channels Directory, Create, Join Code & QR Share
   ========================================================================== */

import { DEFAULT_CHANNEL_ID } from '../config.js';
import { t } from '../i18n.js';
import { channelsService } from '../channels-service.js';
import { storage } from '../storage.js';
import { notifications } from '../notifications.js';
import {
  escapeHtml,
  buildInviteLink,
  copyToClipboard,
  renderQrSvg
} from '../utils.js';
import { ICONS, openModal } from './modal.js';

export function openShareChannelModal(meta) {
  const link = buildInviteLink(meta.code);
  let qrSvg = '';
  try {
    qrSvg = renderQrSvg(link, 196);
  } catch {
    qrSvg = '<p style="font-size:12px;color:#0f172a">URL too long for compact QR</p>';
  }

  openModal({
    title: `Invite to ${meta.name}`,
    contentHtml: `
      <div style="text-align:center">
        <p style="font-size:13px;color:var(--text-secondary);margin-bottom:8px">
          Scan this QR code or share the channel code below to join instantly.
        </p>
        <div class="qr-box">${qrSvg}</div>
        <div style="margin:12px 0;padding:12px;border-radius:12px;background:var(--bg-surface-2);border:1px solid var(--border-default)">
          <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.08em">Channel Code</div>
          <div class="mono" style="font-size:24px;font-weight:800;letter-spacing:0.14em;color:var(--accent);margin-top:2px">${escapeHtml(meta.code)}</div>
        </div>
        <div style="display:flex;gap:8px;margin-top:10px">
          <input class="input mono" value="${escapeHtml(link)}" readonly style="font-size:12px">
          <button class="btn btn-primary" id="btn-copy-invite">Copy</button>
        </div>
        ${navigator.share ? `<button class="btn btn-secondary" id="btn-native-share" style="width:100%;margin-top:10px">Share via Device...</button>` : ''}
      </div>
    `,
    onMount: (el) => {
      el.querySelector('#btn-copy-invite')?.addEventListener('click', async () => {
        await copyToClipboard(link);
        notifications.toast('Invite Copied', `Link for ${meta.name} copied to clipboard.`, 'success');
      });
      el.querySelector('#btn-native-share')?.addEventListener('click', () => {
        navigator.share({
          title: `Join ${meta.name} on Walkie-Talkie`,
          text: `Join channel ${meta.name} (Code: ${meta.code})`,
          url: link
        }).catch(() => {});
      });
    }
  });
}

export function openPasscodePromptModal(meta, onSubmitPasscode) {
  openModal({
    title: `Passcode Required — ${meta.name}`,
    contentHtml: `
      <form id="passcode-form">
        <p style="font-size:13px;color:var(--text-secondary);margin-bottom:14px">
          This room is protected by a passcode verified through Firebase Security Rules.
        </p>
        <div class="field">
          <label for="room-pass-input">Room Passcode</label>
          <input id="room-pass-input" class="input" type="password" autocomplete="off" required placeholder="Enter room passcode">
        </div>
        <button type="submit" class="btn btn-primary" style="width:100%">Unlock & Join</button>
      </form>
    `,
    onMount: (el, close) => {
      const inp = el.querySelector('#room-pass-input');
      inp.focus();
      el.querySelector('#passcode-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const pass = inp.value;
        close();
        await onSubmitPasscode(pass);
      });
    }
  });
}

export class ChannelsView {
  constructor({ onJoinChannel }) {
    this.onJoinChannel = onJoinChannel;
    this.container = null;
    this.filter = 'all'; // 'all' | 'public' | 'private' | 'favorites' | 'recent'
    this.search = '';
  }

  mount(container) {
    this.container = container;
    this.render();
  }

  render() {
    if (!this.container) return;
    const all = channelsService.getAllChannels();
    const prefs = storage.get();
    const activeId = channelsService.activeChannelId;

    const filtered = all.filter((ch) => {
      if (this.filter === 'public' && ch.type !== 'public') return false;
      if (this.filter === 'private' && ch.type !== 'private') return false;
      if (this.filter === 'favorites' && !prefs.favoriteChannels.includes(ch.id)) return false;
      if (this.filter === 'recent' && !prefs.recentChannels.includes(ch.id)) return false;
      if (this.search) {
        const q = this.search.toLowerCase();
        const match =
          (ch.name || '').toLowerCase().includes(q) ||
          (ch.code || '').toLowerCase().includes(q) ||
          (ch.description || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });

    this.container.innerHTML = `
      <div style="max-width:1040px;margin:0 auto">
        <div class="page-header">
          <div>
            <h1 class="page-title">${t('channels_title')}</h1>
            <p class="page-subtitle">${t('channels_sub')}</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-secondary" id="btn-join-code">${ICONS.qr} ${t('join_code')}</button>
            <button class="btn btn-primary" id="btn-create-channel">${ICONS.plus} ${t('create_channel')}</button>
          </div>
        </div>

        <div class="search-bar">
          <span style="color:var(--text-muted);display:flex">${ICONS.search}</span>
          <input id="channel-search-input" type="search" value="${escapeHtml(this.search)}" placeholder="Search channels by name, code, or description...">
        </div>

        <div class="filter-chips" role="tablist">
          ${[
            ['all', 'All Channels'],
            ['public', 'Public'],
            ['private', 'Private'],
            ['favorites', '★ Favorites'],
            ['recent', 'Recent']
          ]
            .map(
              ([id, label]) =>
                `<button class="chip ${this.filter === id ? 'active' : ''}" data-filter="${id}">${label}</button>`
            )
            .join('')}
        </div>

        ${filtered.length === 0 ? `
          <div class="card empty-state">
            <div class="empty-state-icon">${ICONS.channels}</div>
            <h3>No matching channels</h3>
            <p>Create a new public or private room, or join an existing channel with its unique code.</p>
            <button class="btn btn-primary" id="btn-empty-create">${ICONS.plus} Create Channel</button>
          </div>
        ` : `
          <div class="grid-cards">
            ${filtered.map((ch) => {
              const isActive = ch.id === activeId;
              const isFav = prefs.favoriteChannels.includes(ch.id);
              return `
                <article class="channel-card ${isActive ? 'active-channel' : ''}">
                  <div class="channel-card-top">
                    <div style="min-width:0">
                      <div class="channel-card-title">
                        <span class="truncate">${escapeHtml(ch.name)}</span>
                        ${ch.hasPassword ? '<span title="Passcode protected">🔐</span>' : ''}
                      </div>
                      <div style="display:flex;gap:6px;margin-top:4px;flex-wrap:wrap">
                        <span class="pill ${ch.type === 'private' ? 'warning' : 'info'}" style="padding:2px 8px;font-size:10.5px">
                          ${ch.type === 'private' ? 'Private' : 'Public'}
                        </span>
                        <span class="pill mono" style="padding:2px 8px;font-size:10.5px">${escapeHtml(ch.code)}</span>
                      </div>
                    </div>
                    <button class="btn-icon ${isFav ? 'active' : ''}" data-fav-ch="${escapeHtml(ch.id)}" title="Favorite" style="width:32px;height:32px">
                      ${isFav ? ICONS.starFilled : ICONS.star}
                    </button>
                  </div>

                  <p class="channel-card-desc">${escapeHtml(ch.description || 'Real-time push-to-talk voice channel.')}</p>

                  <div class="channel-card-footer">
                    <div style="font-size:12px;color:var(--text-secondary);display:flex;align-items:center;gap:8px">
                      <span class="status-dot ${ch.onlineCount > 0 ? 'online' : 'offline'}"></span>
                      <span>${ch.onlineCount || 0} online • ${ch.memberCount || 0}/${ch.maxMembers || 50}</span>
                    </div>
                    <div style="display:flex;gap:6px">
                      <button class="btn-icon" data-share-ch="${escapeHtml(ch.id)}" title="Share / QR" style="width:32px;height:32px">${ICONS.share}</button>
                      ${isActive ? `
                        <button class="btn btn-secondary btn-sm" data-open-radio="${escapeHtml(ch.id)}">Active</button>
                        ${ch.id !== DEFAULT_CHANNEL_ID ? `<button class="btn btn-danger btn-sm" data-leave-ch="${escapeHtml(ch.id)}">Leave</button>` : ''}
                      ` : `
                        <button class="btn btn-primary btn-sm" data-join-ch="${escapeHtml(ch.id)}">Tune In</button>
                      `}
                    </div>
                  </div>
                </article>
              `;
            }).join('')}
          </div>
        `}
      </div>
    `;

    this._bindEvents(all);
  }

  _bindEvents(allChannels) {
    const searchEl = this.container.querySelector('#channel-search-input');
    searchEl?.addEventListener('input', () => {
      this.search = searchEl.value;
      const pos = searchEl.selectionStart;
      this.render();
      const refreshed = this.container.querySelector('#channel-search-input');
      if (refreshed) {
        refreshed.focus();
        refreshed.setSelectionRange(pos, pos);
      }
    });

    this.container.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.filter = btn.dataset.filter;
        this.render();
      });
    });

    this.container.querySelector('#btn-create-channel')?.addEventListener('click', () => this.openCreateModal());
    this.container.querySelector('#btn-empty-create')?.addEventListener('click', () => this.openCreateModal());
    this.container.querySelector('#btn-join-code')?.addEventListener('click', () => this.openJoinCodeModal());

    this.container.querySelectorAll('[data-fav-ch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        storage.toggleFavoriteChannel(btn.dataset.favCh);
        this.render();
      });
    });

    this.container.querySelectorAll('[data-share-ch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ch = allChannels.find((c) => c.id === btn.dataset.shareCh);
        if (ch) openShareChannelModal(ch);
      });
    });

    this.container.querySelectorAll('[data-join-ch]').forEach((btn) => {
      btn.addEventListener('click', () => this.onJoinChannel(btn.dataset.joinCh));
    });

    this.container.querySelectorAll('[data-open-radio]').forEach((btn) => {
      btn.addEventListener('click', () => this.onJoinChannel(btn.dataset.openRadio, { switchOnly: true }));
    });

    this.container.querySelectorAll('[data-leave-ch]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await channelsService.leaveChannel(btn.dataset.leaveCh);
        notifications.toast('Left Channel', 'Switched back to standby.', 'info');
        this.onJoinChannel(DEFAULT_CHANNEL_ID);
      });
    });
  }

  openCreateModal() {
    openModal({
      title: 'Create New Voice Channel',
      contentHtml: `
        <form id="create-channel-form">
          <div class="field">
            <label for="ch-name">Channel Name</label>
            <input id="ch-name" class="input" required minlength="2" maxlength="60" placeholder="e.g. Ops Team Alpha">
          </div>
          <div class="field">
            <label for="ch-desc">Description</label>
            <input id="ch-desc" class="input" maxlength="240" placeholder="What is this frequency for?">
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div class="field">
              <label for="ch-type">Visibility</label>
              <select id="ch-type" class="select">
                <option value="public">Public (Listed)</option>
                <option value="private">Private (Code/Invite only)</option>
              </select>
            </div>
            <div class="field">
              <label for="ch-max">Max Members</label>
              <input id="ch-max" class="input" type="number" min="2" max="200" value="50">
            </div>
          </div>
          <div class="field">
            <label for="ch-pass">Passcode (Optional)</label>
            <input id="ch-pass" class="input" type="password" autocomplete="new-password" placeholder="Leave blank for open entry">
            <span class="field-hint">Hashed with SHA-256 and verified server-side in Firebase rules.</span>
          </div>
          <div class="field">
            <label for="ch-ann">Pinned Announcement (Optional)</label>
            <input id="ch-ann" class="input" maxlength="240" placeholder="Welcome banner shown at top of Radio view">
          </div>
          <button type="submit" class="btn btn-primary" style="width:100%">Create & Tune In</button>
        </form>
      `,
      onMount: (el, close) => {
        el.querySelector('#create-channel-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const btn = el.querySelector('button[type="submit"]');
          btn.disabled = true;
          btn.textContent = 'Creating...';
          try {
            const passcode = el.querySelector('#ch-pass').value;
            const created = await channelsService.createChannel({
              name: el.querySelector('#ch-name').value,
              description: el.querySelector('#ch-desc').value,
              type: el.querySelector('#ch-type').value,
              maxMembers: Number(el.querySelector('#ch-max').value),
              passcode,
              announcement: el.querySelector('#ch-ann').value
            });
            notifications.toast('Channel Created', `Code: ${created.code}`, 'success');
            close();
            await this.onJoinChannel(created.id, { passcode });
          } catch (err) {
            notifications.toast('Could Not Create Channel', err.message, 'error');
            btn.disabled = false;
            btn.textContent = 'Create & Tune In';
          }
        });
      }
    });
  }

  openJoinCodeModal() {
    const canScan = typeof window !== 'undefined' && 'BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia;

    openModal({
      title: 'Join Channel by Code or QR',
      contentHtml: `
        <form id="join-code-form">
          <div class="field">
            <label for="join-code-input">Channel Code or Invite URL</label>
            <input id="join-code-input" class="input mono" required placeholder="e.g. CH01 or 7K9P2M" style="text-transform:uppercase;letter-spacing:0.08em">
          </div>
          <button type="submit" class="btn btn-primary" style="width:100%">Find & Join Channel</button>
        </form>
        ${canScan ? `
          <div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--border-subtle)">
            <button class="btn btn-secondary" id="btn-scan-qr" style="width:100%">${ICONS.qr} Scan QR Code with Camera</button>
            <video id="qr-video" class="hidden" playsinline style="width:100%;border-radius:12px;margin-top:10px;background:#000"></video>
          </div>
        ` : `
          <p style="font-size:12px;color:var(--text-muted);margin-top:12px">
            Tip: Scan any channel QR code directly with your phone's built-in camera app to open and join automatically.
          </p>
        `}
      `,
      onMount: (el, close) => {
        let scanStream = null;
        let scanActive = false;

        const stopCamera = () => {
          scanActive = false;
          if (scanStream) {
            scanStream.getTracks().forEach((t) => t.stop());
            scanStream = null;
          }
        };

        const extractCode = (raw) => {
          const str = String(raw || '').trim();
          try {
            const url = new URL(str);
            const param = url.searchParams.get('join');
            if (param) return param.toUpperCase();
          } catch {
            // Plain code
          }
          return str.toUpperCase();
        };

        const handleCode = async (raw) => {
          stopCamera();
          const code = extractCode(raw);
          try {
            const { channelId } = await channelsService.resolveChannelByCode(code);
            close();
            await this.onJoinChannel(channelId);
          } catch (err) {
            notifications.toast('Channel Not Found', err.message, 'error');
          }
        };

        el.querySelector('#join-code-form').addEventListener('submit', (e) => {
          e.preventDefault();
          handleCode(el.querySelector('#join-code-input').value);
        });

        el.querySelector('#btn-scan-qr')?.addEventListener('click', async () => {
          const video = el.querySelector('#qr-video');
          try {
            const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
            scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
            video.srcObject = scanStream;
            video.classList.remove('hidden');
            await video.play();
            scanActive = true;

            const loop = async () => {
              if (!scanActive || !document.body.contains(video)) {
                stopCamera();
                return;
              }
              try {
                const codes = await detector.detect(video);
                if (codes.length > 0 && codes[0].rawValue) {
                  await handleCode(codes[0].rawValue);
                  return;
                }
              } catch {
                // Continue scanning
              }
              requestAnimationFrame(loop);
            };
            requestAnimationFrame(loop);
          } catch (err) {
            notifications.toast('Camera Unavailable', err.message, 'warning');
          }
        });
      }
    });
  }
}
