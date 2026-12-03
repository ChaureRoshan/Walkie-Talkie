/* ==========================================================================
   Walkie-Talkie Pro — Speaker Arbitration & Push-to-Talk Floor Control
   Uses atomic Firebase RTDB transactions + TTL watchdog + onDisconnect cleanup
   ========================================================================== */

import { FLOOR_LOCK_TTL_MS, FLOOR_HEARTBEAT_MS, MAX_CONTINUOUS_TX_MS } from './config.js';
import { firebaseService } from './firebase-service.js';

export class FloorControl {
  constructor() {
    this.channelId = null;
    this.floorRef = null;
    this.currentFloor = null;
    this.holding = false;
    this.txStartedAt = 0;
    this.heartbeatTimer = null;
    this.maxTxTimer = null;
    this.listeners = new Set();
    this.onForceStop = null;
  }

  onChange(fn) {
    this.listeners.add(fn);
    fn(this.currentFloor);
    return () => this.listeners.delete(fn);
  }

  attach(channelId, onForceStop = null) {
    this.detach();
    this.channelId = channelId;
    this.onForceStop = onForceStop;
    this.floorRef = firebaseService.db.ref(`channels/${channelId}/floor`);

    this.floorRef.on('value', (snap) => {
      const val = snap.val();
      const now = firebaseService.serverNow();

      // Treat expired lock as free
      if (val && val.expiresAt && val.expiresAt < now) {
        this.currentFloor = null;
      } else {
        this.currentFloor = val;
      }

      const myUid = firebaseService.user?.uid;
      // If we thought we held the floor, but someone with higher priority took it or cleared it:
      if (this.holding && (!this.currentFloor || this.currentFloor.uid !== myUid)) {
        this._clearTimers();
        this.holding = false;
        if (this.onForceStop) this.onForceStop('Floor released or overridden by moderator.');
      }

      this.listeners.forEach((fn) => fn(this.currentFloor));
    });
  }

  detach() {
    if (this.holding) {
      this.release().catch(() => {});
    }
    this._clearTimers();
    if (this.floorRef) {
      this.floorRef.off();
      this.floorRef = null;
    }
    this.channelId = null;
    this.currentFloor = null;
    this.holding = false;
    this.listeners.forEach((fn) => fn(null));
  }

  /**
   * Attempt to acquire exclusive speaking floor via atomic RTDB transaction.
   * Owners and admins can override regular members (priority arbitration).
   */
  async acquire({ role = 'member', isMuted = false } = {}) {
    if (!this.floorRef || !firebaseService.user) {
      return { acquired: false, reason: 'Not connected to a channel.' };
    }
    if (isMuted) {
      return { acquired: false, reason: 'You are muted in this channel.' };
    }

    const uid = firebaseService.user.uid;
    const profile = firebaseService.profile || {};
    const now = firebaseService.serverNow();
    const isPriority = role === 'owner' || role === 'admin';

    try {
      const result = await this.floorRef.transaction((current) => {
        if (current && current.uid && current.uid !== uid) {
          const isExpired = !current.expiresAt || current.expiresAt < now;
          if (!isExpired && !isPriority) {
            return undefined; // Abort transaction: channel is busy
          }
          // Even admin cannot override owner if owner is actively speaking
          if (!isExpired && role === 'admin' && current.priority === 2) {
            return undefined;
          }
        }
        return {
          uid,
          displayName: profile.displayName || 'Operator',
          avatar: profile.avatar || '',
          startedAt: current?.uid === uid ? current.startedAt : now,
          expiresAt: now + FLOOR_LOCK_TTL_MS,
          priority: role === 'owner' ? 2 : role === 'admin' ? 1 : 0
        };
      });

      if (!result.committed) {
        return {
          acquired: false,
          holder: this.currentFloor,
          reason: this.currentFloor
            ? `${this.currentFloor.displayName} is currently speaking`
            : 'Channel is busy'
        };
      }

      this.holding = true;
      this.txStartedAt = Date.now();
      this.floorRef.onDisconnect().remove().catch(() => {});
      this._startWatchdogs();

      return { acquired: true, holder: result.snapshot.val() };
    } catch (err) {
      return {
        acquired: false,
        reason: err.code === 'PERMISSION_DENIED'
          ? 'Transmission blocked by channel permissions (muted or channel locked).'
          : err.message || 'Could not acquire channel floor.'
      };
    }
  }

  async release() {
    this._clearTimers();
    const wasHolding = this.holding;
    this.holding = false;
    if (!this.floorRef || !firebaseService.user) return;
    const uid = firebaseService.user.uid;

    try {
      await this.floorRef.onDisconnect().cancel();
    } catch {
      // Ignore
    }

    if (wasHolding || this.currentFloor?.uid === uid) {
      try {
        await this.floorRef.transaction((current) => {
          if (current && current.uid === uid) return null;
          return current;
        });
      } catch {
        // Ignore if already cleared
      }
    }
  }

  async forceClearByModerator() {
    if (!this.floorRef) return;
    await this.floorRef.remove();
  }

  _startWatchdogs() {
    this._clearTimers();

    // Refresh TTL while transmitting
    this.heartbeatTimer = setInterval(() => {
      if (!this.holding || !this.floorRef || !firebaseService.user) return;
      const uid = firebaseService.user.uid;
      const nextExpiry = firebaseService.serverNow() + FLOOR_LOCK_TTL_MS;
      this.floorRef.transaction((curr) => {
        if (curr && curr.uid === uid) {
          return { ...curr, expiresAt: nextExpiry };
        }
        return curr;
      }).catch(() => {});
    }, FLOOR_HEARTBEAT_MS);

    // Safety cap on continuous transmission to prevent accidental stuck PTT
    this.maxTxTimer = setTimeout(() => {
      if (this.holding) {
        this.release();
        if (this.onForceStop) {
          this.onForceStop('Maximum transmission duration reached (2 min).');
        }
      }
    }, MAX_CONTINUOUS_TX_MS);
  }

  _clearTimers() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.maxTxTimer) {
      clearTimeout(this.maxTxTimer);
      this.maxTxTimer = null;
    }
  }
}
