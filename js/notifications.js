/* ==========================================================================
   Walkie-Talkie Pro — Toast System, Unread Counter & Browser Notifications
   ========================================================================== */

import { storage } from './storage.js';
import { soundEngine } from './sound-engine.js';
import { escapeHtml } from './utils.js';

class NotificationService {
  constructor() {
    this.container = null;
    this.unreadCount = 0;
    this.listeners = new Set();
  }

  init(containerEl) {
    this.container = containerEl;
  }

  toast(title, message = '', type = 'info', duration = 3800) {
    if (!this.container) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.setAttribute('role', 'status');
    el.innerHTML = `
      <div class="toast-body">
        <div class="toast-title">${escapeHtml(title)}</div>
        ${message ? `<div class="toast-msg">${escapeHtml(message)}</div>` : ''}
      </div>
      <button class="btn-ghost" aria-label="Dismiss" style="padding:2px 6px;font-size:16px">&times;</button>
    `;

    const close = () => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(-6px)';
      el.style.transition = 'opacity 0.16s ease, transform 0.16s ease';
      setTimeout(() => el.remove(), 170);
    };

    el.querySelector('button').addEventListener('click', close);
    this.container.appendChild(el);
    if (duration > 0) {
      setTimeout(close, duration);
    }
  }

  getPermission() {
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
  }

  async requestPermission() {
    if (typeof Notification === 'undefined') {
      this.toast('Notifications Unsupported', 'Your browser does not support desktop/push notifications.', 'warning');
      return 'unsupported';
    }
    const perm = await Notification.requestPermission();
    storage.update({ notifications: { enabled: perm === 'granted' } });
    return perm;
  }

  notify({ title, body, category = 'channelMessages', tag = undefined, data = {}, playSound = true }) {
    const prefs = storage.get('notifications');
    if (playSound) {
      soundEngine.playNotification(storage.get('notificationSound'));
    }

    if (document.hidden) {
      this.incrementUnread();
    }

    if (!prefs?.enabled || (category && prefs[category] === false)) {
      return;
    }

    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return;
    }

    // Prefer Service Worker notification on Android Chrome (standard Notification constructor throws on some Android WebViews)
    if (navigator.serviceWorker?.controller) {
      navigator.serviceWorker.ready
        .then((reg) => {
          reg.showNotification(title, {
            body,
            icon: './assets/icons/icon-192.png',
            badge: './assets/icons/icon-192.png',
            tag,
            renotify: Boolean(tag),
            data
          });
        })
        .catch(() => {
          this._fallbackNotification(title, body, tag);
        });
    } else {
      this._fallbackNotification(title, body, tag);
    }
  }

  _fallbackNotification(title, body, tag) {
    try {
      new Notification(title, {
        body,
        icon: './assets/icons/icon-192.png',
        tag
      });
    } catch {
      // Ignore if blocked by mobile OS browser policy
    }
  }

  incrementUnread(by = 1) {
    this.unreadCount += by;
    this._emit();
  }

  clearUnread() {
    if (this.unreadCount !== 0) {
      this.unreadCount = 0;
      this._emit();
    }
  }

  subscribeUnread(fn) {
    this.listeners.add(fn);
    fn(this.unreadCount);
    return () => this.listeners.delete(fn);
  }

  _emit() {
    this.listeners.forEach((fn) => fn(this.unreadCount));
    if (typeof navigator !== 'undefined' && typeof navigator.setAppBadge === 'function') {
      if (this.unreadCount > 0) {
        navigator.setAppBadge(this.unreadCount).catch(() => {});
      } else if (typeof navigator.clearAppBadge === 'function') {
        navigator.clearAppBadge().catch(() => {});
      }
    }
  }
}

export const notifications = new NotificationService();
