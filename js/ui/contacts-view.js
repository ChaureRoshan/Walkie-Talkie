/* ==========================================================================
   Walkie-Talkie Pro — Contacts, Friends, User Search & 1-to-1 Direct Calls
   ========================================================================== */

import { t } from '../i18n.js';
import { firebaseService } from '../firebase-service.js';
import { socialService } from '../social-service.js';
import { storage } from '../storage.js';
import { notifications } from '../notifications.js';
import { escapeHtml, formatDuration, formatRelativeTime } from '../utils.js';
import { ICONS, renderAvatar } from './modal.js';
import { openReportModal } from './admin-view.js';

export class ContactsView {
  constructor({ onStartCall }) {
    this.onStartCall = onStartCall;
    this.container = null;
    this.tab = 'friends'; // 'friends' | 'requests' | 'history' | 'search' | 'blocked'
    this.searchQuery = '';
    this.searchResults = [];
    this.searching = false;
  }

  mount(container) {
    this.container = container;
    this.render();
  }

  render() {
    if (!this.container) return;
    const snap = socialService.getSnapshot();
    const prefs = storage.get();
    const myUid = firebaseService.user?.uid;

    const favSet = new Set(prefs.favoriteContacts || []);
    const sortedFriends = [...snap.friends].sort((a, b) => {
      const af = favSet.has(a.uid) ? 1 : 0;
      const bf = favSet.has(b.uid) ? 1 : 0;
      if (af !== bf) return bf - af;
      return Number(Boolean(b.online)) - Number(Boolean(a.online));
    });

    const blockedIds = Object.keys(snap.blocked || {});

    this.container.innerHTML = `
      <div style="max-width:960px;margin:0 auto">
        <div class="page-header">
          <div>
            <h1 class="page-title">${t('contacts_title')}</h1>
            <p class="page-subtitle">${t('contacts_sub')}</p>
          </div>
          <button class="btn btn-primary" id="btn-find-people">${ICONS.search} Find Users</button>
        </div>

        <div class="filter-chips" role="tablist">
          <button class="chip ${this.tab === 'friends' ? 'active' : ''}" data-ctab="friends">
            Friends (${snap.friends.length})
          </button>
          <button class="chip ${this.tab === 'requests' ? 'active' : ''}" data-ctab="requests">
            Requests ${snap.friendRequests.length ? `<span class="nav-badge" style="margin-left:6px">${snap.friendRequests.length}</span>` : '(0)'}
          </button>
          <button class="chip ${this.tab === 'history' ? 'active' : ''}" data-ctab="history">
            Call History (${snap.callHistory.length})
          </button>
          <button class="chip ${this.tab === 'search' ? 'active' : ''}" data-ctab="search">
            Search Users
          </button>
          <button class="chip ${this.tab === 'blocked' ? 'active' : ''}" data-ctab="blocked">
            Blocked (${blockedIds.length})
          </button>
        </div>

        ${this.tab === 'friends' ? this._renderFriends(sortedFriends, favSet) : ''}
        ${this.tab === 'requests' ? this._renderRequests(snap.friendRequests) : ''}
        ${this.tab === 'history' ? this._renderHistory(snap.callHistory, myUid) : ''}
        ${this.tab === 'search' ? this._renderSearch(snap) : ''}
        ${this.tab === 'blocked' ? this._renderBlocked(blockedIds) : ''}
      </div>
    `;

    this._bindEvents(sortedFriends);
  }

  _renderFriends(friends, favSet) {
    if (friends.length === 0) {
      return `
        <div class="card empty-state">
          <div class="empty-state-icon">${ICONS.contacts}</div>
          <h3>No contacts yet</h3>
          <p>Search by username or display name to add friends and start private 1-to-1 voice calls.</p>
          <button class="btn btn-primary" id="btn-empty-search">${ICONS.search} Search Users</button>
        </div>
      `;
    }

    return `
      <div class="grid-cards">
        ${friends
          .map((u) => {
            const isFav = favSet.has(u.uid);
            const status = u.online ? u.status || 'online' : 'offline';
            return `
              <article class="card" style="display:flex;flex-direction:column;gap:12px">
                <div style="display:flex;align-items:center;gap:12px">
                  ${renderAvatar({ avatar: u.avatar, displayName: u.displayName, status })}
                  <div style="flex:1;min-width:0">
                    <div style="font-weight:700" class="truncate">${escapeHtml(u.displayName)}</div>
                    <div style="font-size:12px;color:var(--text-secondary)" class="truncate">
                      ${u.username ? `@${escapeHtml(u.username)} • ` : ''}${u.online ? escapeHtml(u.statusMessage || 'Online') : `Last active ${formatRelativeTime(u.lastActive)}`}
                    </div>
                  </div>
                  <button class="btn-icon ${isFav ? 'active' : ''}" data-fav-user="${escapeHtml(u.uid)}" title="Favorite contact" style="width:32px;height:32px">
                    ${isFav ? ICONS.starFilled : ICONS.star}
                  </button>
                </div>
                <div style="display:flex;gap:8px;justify-content:flex-end;border-top:1px solid var(--border-subtle);padding-top:10px">
                  <button class="btn btn-primary btn-sm" data-call-uid="${escapeHtml(u.uid)}">${ICONS.phone} Private Call</button>
                  <button class="btn btn-secondary btn-sm" data-remove-uid="${escapeHtml(u.uid)}">Remove</button>
                  <button class="btn btn-danger btn-sm" data-block-uid="${escapeHtml(u.uid)}">Block</button>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>
    `;
  }

  _renderRequests(requests) {
    if (requests.length === 0) {
      return `
        <div class="card empty-state">
          <div class="empty-state-icon">${ICONS.bell}</div>
          <h3>No pending friend requests</h3>
          <p>Incoming requests will appear here with instant notifications.</p>
        </div>
      `;
    }

    return `
      <div style="display:flex;flex-direction:column;gap:10px">
        ${requests
          .map(
            (r) => `
          <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
            <div style="display:flex;align-items:center;gap:12px">
              ${renderAvatar({ avatar: r.fromAvatar, displayName: r.fromName })}
              <div>
                <div style="font-weight:700">${escapeHtml(r.fromName)}</div>
                <div style="font-size:12px;color:var(--text-muted)">
                  ${r.fromUsername ? `@${escapeHtml(r.fromUsername)} • ` : ''}${formatRelativeTime(r.createdAt)}
                </div>
              </div>
            </div>
            <div style="display:flex;gap:8px">
              <button class="btn btn-primary btn-sm" data-accept-fr="${escapeHtml(r.fromUid)}">Accept</button>
              <button class="btn btn-secondary btn-sm" data-reject-fr="${escapeHtml(r.fromUid)}">Reject</button>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
    `;
  }

  _renderHistory(history, myUid) {
    if (history.length === 0) {
      return `
        <div class="card empty-state">
          <div class="empty-state-icon">${ICONS.phone}</div>
          <h3>No call history yet</h3>
          <p>Start a private 1-to-1 voice call from your Friends list to see call logs and durations.</p>
        </div>
      `;
    }

    return `
      <div style="display:flex;flex-direction:column;gap:8px">
        ${history
          .map((c) => {
            const outgoing = c.callerUid === myUid;
            const otherName = outgoing ? c.calleeName : c.callerName;
            const otherAvatar = outgoing ? c.calleeAvatar : c.callerAvatar;
            const badgeClass =
              c.status === 'active' || c.status === 'ended'
                ? 'success'
                : c.status === 'rejected' || c.status === 'missed'
                  ? 'danger'
                  : 'warning';

            return `
              <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
                <div style="display:flex;align-items:center;gap:12px">
                  ${renderAvatar({ avatar: otherAvatar, displayName: otherName, size: 'sm' })}
                  <div>
                    <div style="font-weight:700;font-size:14px">${escapeHtml(otherName || 'Unknown')}</div>
                    <div style="font-size:12px;color:var(--text-muted)">
                      ${outgoing ? '↗ Outgoing' : '↙ Incoming'} • ${formatRelativeTime(c.createdAt)}
                      ${c.durationMs ? ` • ${formatDuration(c.durationMs)}` : ''}
                    </div>
                  </div>
                </div>
                <span class="pill ${badgeClass}">${escapeHtml(c.status)}</span>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  _renderSearch(snap) {
    const friendIds = new Set(snap.friends.map((f) => f.uid));
    return `
      <div class="card" style="margin-bottom:14px">
        <form id="user-search-form" style="display:flex;gap:8px">
          <input id="user-search-input" class="input" value="${escapeHtml(this.searchQuery)}" placeholder="Search by display name or @username (min 2 chars)...">
          <button type="submit" class="btn btn-primary">${this.searching ? '...' : 'Search'}</button>
        </form>
      </div>

      ${this.searchResults.length === 0 ? `
        <div class="card empty-state">
          <p>${this.searchQuery.length >= 2 ? 'No matching users found.' : 'Enter a name or @username above to discover operators.'}</p>
        </div>
      ` : `
        <div style="display:flex;flex-direction:column;gap:8px">
          ${this.searchResults
            .map((u) => {
              const isFriend = friendIds.has(u.uid);
              const isBlocked = Boolean(snap.blocked[u.uid]);
              return `
                <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
                  <div style="display:flex;align-items:center;gap:12px">
                    ${renderAvatar({ avatar: u.avatar, displayName: u.displayName, size: 'sm', status: u.online ? 'online' : 'offline' })}
                    <div>
                      <div style="font-weight:700">${escapeHtml(u.displayName)}</div>
                      <div style="font-size:12px;color:var(--text-muted)">
                        ${u.username ? `@${escapeHtml(u.username)} • ` : ''}${escapeHtml(u.statusMessage || '')}
                      </div>
                    </div>
                  </div>
                  <div style="display:flex;gap:6px">
                    ${isBlocked
                      ? '<span class="pill danger">Blocked</span>'
                      : isFriend
                        ? '<span class="pill success">Friend</span>'
                        : `<button class="btn btn-primary btn-sm" data-add-friend="${escapeHtml(u.uid)}">Add Friend</button>`}
                    <button class="btn btn-ghost btn-sm" data-report-user="${escapeHtml(u.uid)}" data-report-name="${escapeHtml(u.displayName)}">${ICONS.flag}</button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `}
    `;
  }

  _renderBlocked(blockedIds) {
    if (blockedIds.length === 0) {
      return `
        <div class="card empty-state">
          <h3>No blocked users</h3>
          <p>Blocked users cannot send you friend requests or initiate direct calls.</p>
        </div>
      `;
    }
    return `
      <div style="display:flex;flex-direction:column;gap:8px">
        ${blockedIds
          .map(
            (bUid) => `
          <div class="card" style="display:flex;align-items:center;justify-content:space-between">
            <span class="mono" style="font-size:13px">${escapeHtml(bUid)}</span>
            <button class="btn btn-secondary btn-sm" data-unblock-uid="${escapeHtml(bUid)}">Unblock</button>
          </div>
        `
          )
          .join('')}
      </div>
    `;
  }

  _bindEvents(friends) {
    this.container.querySelectorAll('[data-ctab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.tab = btn.dataset.ctab;
        this.render();
      });
    });

    this.container.querySelector('#btn-find-people')?.addEventListener('click', () => {
      this.tab = 'search';
      this.render();
      this.container.querySelector('#user-search-input')?.focus();
    });

    this.container.querySelector('#btn-empty-search')?.addEventListener('click', () => {
      this.tab = 'search';
      this.render();
    });

    this.container.querySelectorAll('[data-fav-user]').forEach((btn) => {
      btn.addEventListener('click', () => {
        storage.toggleFavoriteContact(btn.dataset.favUser);
        this.render();
      });
    });

    this.container.querySelectorAll('[data-call-uid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const user = friends.find((f) => f.uid === btn.dataset.callUid);
        if (user) this.onStartCall(user);
      });
    });

    this.container.querySelectorAll('[data-remove-uid]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await socialService.removeFriend(btn.dataset.removeUid);
        notifications.toast('Contact Removed', '', 'info');
      });
    });

    this.container.querySelectorAll('[data-block-uid]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await socialService.blockUser(btn.dataset.blockUid);
        notifications.toast('User Blocked', 'They can no longer call or message you.', 'warning');
      });
    });

    this.container.querySelectorAll('[data-unblock-uid]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await socialService.unblockUser(btn.dataset.unblockUid);
        notifications.toast('User Unblocked', '', 'success');
      });
    });

    this.container.querySelectorAll('[data-accept-fr]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await socialService.acceptFriendRequest(btn.dataset.acceptFr);
        notifications.toast('Friend Added', 'You can now start private voice calls!', 'success');
      });
    });

    this.container.querySelectorAll('[data-reject-fr]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await socialService.rejectFriendRequest(btn.dataset.rejectFr);
        notifications.toast('Request Declined', '', 'info');
      });
    });

    this.container.querySelector('#user-search-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      this.searchQuery = this.container.querySelector('#user-search-input').value.trim();
      if (this.searchQuery.length < 2) {
        notifications.toast('Enter at least 2 characters', '', 'warning');
        return;
      }
      this.searching = true;
      this.render();
      try {
        this.searchResults = await socialService.searchUsers(this.searchQuery);
      } catch (err) {
        notifications.toast('Search Failed', err.message, 'error');
      } finally {
        this.searching = false;
        this.render();
      }
    });

    this.container.querySelectorAll('[data-add-friend]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await socialService.sendFriendRequest(btn.dataset.addFriend);
          notifications.toast('Request Sent', 'Waiting for user to accept.', 'success');
          btn.disabled = true;
          btn.textContent = 'Sent';
        } catch (err) {
          notifications.toast('Request Failed', err.message, 'error');
        }
      });
    });

    this.container.querySelectorAll('[data-report-user]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openReportModal({ targetUid: btn.dataset.reportUser, targetName: btn.dataset.reportName });
      });
    });
  }
}
