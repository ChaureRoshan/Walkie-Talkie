/* ==========================================================================
   Walkie-Talkie Pro — Channel Administration, Moderation & Abuse Reporting
   ========================================================================== */

import { DEFAULT_CHANNEL_ID } from '../config.js';
import { channelsService } from '../channels-service.js';
import { firebaseService } from '../firebase-service.js';
import { notifications } from '../notifications.js';
import { escapeHtml, formatRelativeTime } from '../utils.js';
import { openModal, renderAvatar } from './modal.js';

export function openReportModal({ targetUid = null, targetName = '', channelId = null }) {
  openModal({
    title: 'Report User / Abuse',
    contentHtml: `
      <p style="font-size:13px;color:var(--text-secondary);margin-bottom:14px">
        Submit a moderation report${targetName ? ` regarding <strong>${escapeHtml(targetName)}</strong>` : ''}.
        Reports are written securely and reviewed by administrators.
      </p>
      <form id="report-form">
        <div class="field">
          <label for="report-reason">Reason</label>
          <select id="report-reason" class="select" required>
            <option value="Harassment or hate speech">Harassment or hate speech</option>
            <option value="Audio spam or microphone abuse">Audio spam or microphone abuse</option>
            <option value="Impersonation">Impersonation</option>
            <option value="Unauthorized access or scam">Unauthorized access or scam</option>
            <option value="Other violation">Other violation</option>
          </select>
        </div>
        <div class="field">
          <label for="report-details">Additional details (optional)</label>
          <textarea id="report-details" class="textarea" maxlength="400" placeholder="Describe what happened..."></textarea>
        </div>
        <button type="submit" class="btn btn-danger" style="width:100%">Submit Report</button>
      </form>
    `,
    onMount: (el, close) => {
      el.querySelector('#report-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await channelsService.submitReport({
            targetUid,
            channelId,
            reason: el.querySelector('#report-reason').value,
            details: el.querySelector('#report-details').value
          });
          notifications.toast('Report Submitted', 'Thank you for helping keep channels safe.', 'success');
          close();
        } catch (err) {
          notifications.toast('Report Failed', err.message, 'error');
        }
      });
    }
  });
}

export function openChannelAdminModal(floorControl, onChannelDeleted = null) {
  const meta = channelsService.activeMeta;
  const channelId = channelsService.activeChannelId;
  if (!meta || !channelId) return;

  const myUid = firebaseService.user?.uid;
  const myRole = channelsService.getMyRole();
  const isOwner = myRole === 'owner';
  const isAdmin = channelsService.canAdmin(myRole);
  const members = Object.values(channelsService.activeMembers || {});
  const bans = Object.entries(channelsService.activeBans || {});
  const logs = channelsService.activeLogs || [];

  const membersHtml = members
    .map((m) => {
      const isSelf = m.uid === myUid;
      const canTouch =
        !isSelf &&
        m.role !== 'owner' &&
        (isOwner || (isAdmin && m.role !== 'admin') || (myRole === 'moderator' && m.role === 'member'));

      return `
        <div class="member-item">
          ${renderAvatar({ avatar: m.avatar, displayName: m.displayName, size: 'sm', status: m.online ? 'online' : 'offline' })}
          <div class="member-info">
            <div class="member-name">
              <span class="truncate">${escapeHtml(m.displayName)}</span>
              ${m.role !== 'member' ? `<span class="role-tag ${escapeHtml(m.role)}">${escapeHtml(m.role)}</span>` : ''}
              ${m.muted ? '<span class="pill danger" style="padding:1px 6px;font-size:10px">Muted</span>' : ''}
            </div>
            <div class="member-meta">${m.username ? `@${escapeHtml(m.username)} • ` : ''}${m.online ? 'Online' : `Seen ${formatRelativeTime(m.lastSeen)}`}</div>
          </div>
          ${canTouch ? `
            <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">
              ${isAdmin ? `
                <select class="select" data-role-uid="${escapeHtml(m.uid)}" style="width:auto;padding:4px 8px;font-size:12px" aria-label="Role for ${escapeHtml(m.displayName)}">
                  <option value="member" ${m.role === 'member' ? 'selected' : ''}>Member</option>
                  <option value="moderator" ${m.role === 'moderator' ? 'selected' : ''}>Mod</option>
                  ${isOwner ? `<option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Admin</option>` : ''}
                </select>
              ` : ''}
              <button class="btn btn-secondary btn-sm" data-mute-uid="${escapeHtml(m.uid)}" data-muted="${m.muted ? '1' : '0'}">
                ${m.muted ? 'Unmute' : 'Mute'}
              </button>
              <button class="btn btn-secondary btn-sm" data-kick-uid="${escapeHtml(m.uid)}">Remove</button>
              <button class="btn btn-danger btn-sm" data-ban-uid="${escapeHtml(m.uid)}">Ban</button>
            </div>
          ` : ''}
        </div>
      `;
    })
    .join('');

  const bansHtml = bans.length
    ? bans
        .map(
          ([bUid, info]) => `
        <div class="member-item">
          <div class="member-info">
            <div class="member-name mono" style="font-size:12px">${escapeHtml(bUid)}</div>
            <div class="member-meta">${escapeHtml(info.reason || 'Banned')} • ${formatRelativeTime(info.bannedAt)}</div>
          </div>
          <button class="btn btn-secondary btn-sm" data-unban-uid="${escapeHtml(bUid)}">Unban</button>
        </div>
      `
        )
        .join('')
    : '<p style="font-size:13px;color:var(--text-muted)">No banned users in this channel.</p>';

  const logsHtml = logs.length
    ? logs
        .slice(0, 25)
        .map(
          (l) => `
        <div style="padding:8px 10px;border-radius:8px;background:var(--bg-surface-2);font-size:12.5px">
          <strong>${escapeHtml(l.actorName || 'System')}</strong> — ${escapeHtml(l.details || l.type)}
          <span style="float:right;color:var(--text-muted);font-size:11px">${formatRelativeTime(l.createdAt)}</span>
        </div>
      `
        )
        .join('')
    : '<p style="font-size:13px;color:var(--text-muted)">No moderation activity recorded yet.</p>';

  openModal({
    title: `Channel Administration — ${meta.name}`,
    size: 'lg',
    contentHtml: `
      <div style="display:flex;flex-direction:column;gap:18px">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:10px 12px;border-radius:12px;background:var(--bg-surface-2)">
          <div style="font-size:13px">
            <strong>Your Role:</strong> <span class="role-tag ${escapeHtml(myRole)}">${escapeHtml(myRole)}</span>
            <span style="color:var(--text-muted);margin-left:8px">Enforced by Firebase Security Rules</span>
          </div>
          <button class="btn btn-secondary btn-sm" id="btn-force-clear-floor">Force Release Speaker Floor</button>
        </div>

        ${isAdmin ? `
          <form id="admin-settings-form">
            <h3 style="font-size:14px;margin-bottom:10px">Channel Configuration</h3>
            <div class="field">
              <label>Channel Name</label>
              <input id="adm-name" class="input" value="${escapeHtml(meta.name)}" maxlength="60" required>
            </div>
            <div class="field">
              <label>Description</label>
              <input id="adm-desc" class="input" value="${escapeHtml(meta.description || '')}" maxlength="240">
            </div>
            <div class="field">
              <label>Pinned Announcement Banner</label>
              <input id="adm-ann" class="input" value="${escapeHtml(meta.announcement || '')}" maxlength="240" placeholder="Announcement shown to all members">
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
              <div class="field">
                <label>Max Member Capacity (2–200)</label>
                <input id="adm-max" class="input" type="number" min="2" max="200" value="${meta.maxMembers || 50}">
              </div>
              <div class="field">
                <label>Chat Slow Mode (seconds)</label>
                <input id="adm-slow" class="input" type="number" min="0" max="60" value="${meta.slowModeSec || 0}">
              </div>
            </div>
            <button type="submit" class="btn btn-primary btn-sm">Save Channel Settings</button>
          </form>
        ` : ''}

        <div>
          <h3 style="font-size:14px;margin-bottom:8px">Members (${members.length}/${meta.maxMembers || 50})</h3>
          <div style="display:flex;flex-direction:column;gap:6px;max-height:220px;overflow-y:auto">
            ${membersHtml}
          </div>
        </div>

        <div>
          <h3 style="font-size:14px;margin-bottom:8px">Banned Users (${bans.length})</h3>
          <div style="display:flex;flex-direction:column;gap:6px">${bansHtml}</div>
        </div>

        <div>
          <h3 style="font-size:14px;margin-bottom:8px">Moderation Activity Log</h3>
          <div style="display:flex;flex-direction:column;gap:6px;max-height:180px;overflow-y:auto">${logsHtml}</div>
        </div>

        ${isOwner && channelId !== DEFAULT_CHANNEL_ID ? `
          <div style="padding-top:12px;border-top:1px solid var(--border-subtle);display:flex;justify-content:space-between;align-items:center">
            <span style="font-size:12.5px;color:var(--text-secondary)">Permanently delete this channel and all its messages.</span>
            <button class="btn btn-danger btn-sm" id="btn-delete-channel">Delete Channel</button>
          </div>
        ` : ''}
      </div>
    `,
    onMount: (el, close) => {
      el.querySelector('#btn-force-clear-floor')?.addEventListener('click', async () => {
        try {
          await floorControl.forceClearByModerator();
          notifications.toast('Speaker Floor Cleared', 'Channel frequency is now open.', 'success');
        } catch (err) {
          notifications.toast('Action Denied', err.message, 'error');
        }
      });

      el.querySelector('#admin-settings-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await channelsService.updateChannelMeta(channelId, {
            name: el.querySelector('#adm-name').value,
            description: el.querySelector('#adm-desc').value,
            announcement: el.querySelector('#adm-ann').value,
            maxMembers: Number(el.querySelector('#adm-max').value),
            slowModeSec: Number(el.querySelector('#adm-slow').value)
          });
          notifications.toast('Channel Updated', 'Settings saved for all members.', 'success');
        } catch (err) {
          notifications.toast('Update Failed', err.message, 'error');
        }
      });

      el.querySelectorAll('[data-role-uid]').forEach((sel) => {
        sel.addEventListener('change', async () => {
          try {
            await channelsService.setMemberRole(channelId, sel.dataset.roleUid, sel.value);
            notifications.toast('Role Updated', `Member role changed to ${sel.value}.`, 'success');
          } catch (err) {
            notifications.toast('Permission Denied', err.message, 'error');
          }
        });
      });

      el.querySelectorAll('[data-mute-uid]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const next = btn.dataset.muted !== '1';
          try {
            await channelsService.setMemberMuted(channelId, btn.dataset.muteUid, next);
            notifications.toast(next ? 'Member Muted' : 'Member Unmuted', '', 'info');
            close();
            openChannelAdminModal(floorControl, onChannelDeleted);
          } catch (err) {
            notifications.toast('Action Denied', err.message, 'error');
          }
        });
      });

      el.querySelectorAll('[data-kick-uid]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await channelsService.kickMember(channelId, btn.dataset.kickUid);
            notifications.toast('Member Removed', '', 'info');
            close();
            openChannelAdminModal(floorControl, onChannelDeleted);
          } catch (err) {
            notifications.toast('Action Denied', err.message, 'error');
          }
        });
      });

      el.querySelectorAll('[data-ban-uid]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await channelsService.banMember(channelId, btn.dataset.banUid, 'Banned by moderator');
            notifications.toast('Member Banned', 'User blocked from rejoining this channel.', 'warning');
            close();
            openChannelAdminModal(floorControl, onChannelDeleted);
          } catch (err) {
            notifications.toast('Action Denied', err.message, 'error');
          }
        });
      });

      el.querySelectorAll('[data-unban-uid]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await channelsService.unbanMember(channelId, btn.dataset.unbanUid);
            notifications.toast('User Unbanned', '', 'success');
            close();
            openChannelAdminModal(floorControl, onChannelDeleted);
          } catch (err) {
            notifications.toast('Action Denied', err.message, 'error');
          }
        });
      });

      el.querySelector('#btn-delete-channel')?.addEventListener('click', async () => {
        if (!confirm(`Delete "${meta.name}" permanently?`)) return;
        try {
          await channelsService.deleteChannel(channelId);
          notifications.toast('Channel Deleted', `"${meta.name}" has been removed.`, 'info');
          close();
          if (onChannelDeleted) onChannelDeleted();
        } catch (err) {
          notifications.toast('Delete Failed', err.message, 'error');
        }
      });
    }
  });
}
