/* ==========================================================================
   Walkie-Talkie Pro — Channels, Roles, Moderation, Text Chat & Reports
   ========================================================================== */

import { DEFAULT_CHANNEL_ID, DEFAULT_CHANNEL_CODE } from './config.js';
import { firebaseService } from './firebase-service.js';
import { storage } from './storage.js';
import {
  sanitizeText,
  validateChannelName,
  generateChannelCode,
  generateId,
  hashChannelPasscode,
  RateLimiter
} from './utils.js';

class ChannelsService {
  constructor() {
    this.channelsMap = new Map();
    this.activeChannelId = null;
    this.activeMeta = null;
    this.activeMembers = {};
    this.activeMessages = [];
    this.activeLogs = [];
    this.activeBans = {};

    this._channelsRef = null;
    this._metaRef = null;
    this._membersRef = null;
    this._messagesRef = null;
    this._logsRef = null;
    this._bansRef = null;
    this._myMemberRef = null;

    this.chatLimiter = new RateLimiter(1200, 6, 15000);

    this.listeners = {
      channels: new Set(),
      active: new Set(),
      messages: new Set(),
      logs: new Set()
    };
  }

  subscribeChannels(fn) {
    this.listeners.channels.add(fn);
    fn(this.getAllChannels());
    return () => this.listeners.channels.delete(fn);
  }

  subscribeActive(fn) {
    this.listeners.active.add(fn);
    fn({
      channelId: this.activeChannelId,
      meta: this.activeMeta,
      members: this.activeMembers,
      bans: this.activeBans
    });
    return () => this.listeners.active.delete(fn);
  }

  subscribeMessages(fn) {
    this.listeners.messages.add(fn);
    fn(this.activeMessages);
    return () => this.listeners.messages.delete(fn);
  }

  subscribeLogs(fn) {
    this.listeners.logs.add(fn);
    fn(this.activeLogs);
    return () => this.listeners.logs.delete(fn);
  }

  getAllChannels() {
    return Array.from(this.channelsMap.values()).sort((a, b) => {
      if (a.id === DEFAULT_CHANNEL_ID) return -1;
      if (b.id === DEFAULT_CHANNEL_ID) return 1;
      return (b.onlineCount || 0) - (a.onlineCount || 0) || (b.createdAt || 0) - (a.createdAt || 0);
    });
  }

  getMyRole(uid = firebaseService.user?.uid) {
    if (!uid) return 'member';
    if (this.activeMeta?.ownerId === uid) return 'owner';
    return this.activeMembers?.[uid]?.role || 'member';
  }

  isMyUserMuted(uid = firebaseService.user?.uid) {
    return Boolean(uid && this.activeMembers?.[uid]?.muted);
  }

  canModerate(role = this.getMyRole()) {
    return role === 'owner' || role === 'admin' || role === 'moderator';
  }

  canAdmin(role = this.getMyRole()) {
    return role === 'owner' || role === 'admin';
  }

  async ensureDefaultChannel() {
    const metaRef = firebaseService.db.ref(`channels/${DEFAULT_CHANNEL_ID}/meta`);
    const snap = await metaRef.once('value');
    if (!snap.exists()) {
      const defaultMeta = {
        id: DEFAULT_CHANNEL_ID,
        name: 'CH-01 — Open Frequency',
        code: DEFAULT_CHANNEL_CODE,
        description: 'Default public push-to-talk frequency preserved from Walkie-Talkie CH-01.',
        type: 'public',
        hasPassword: false,
        ownerId: 'system',
        maxMembers: 100,
        slowModeSec: 1,
        announcement: 'Welcome to CH-01! Press and hold the Push-to-Talk button or Spacebar to transmit.',
        isDefault: true,
        createdAt: firebaseService.serverTimestamp()
      };
      try {
        await metaRef.set(defaultMeta);
        await firebaseService.db.ref(`channelCodes/${DEFAULT_CHANNEL_CODE}`).set(DEFAULT_CHANNEL_ID);
      } catch (e) {
        console.warn('[Channels] Default channel bootstrap notice:', e.message);
      }
    }
  }

  startWatchingDirectory() {
    if (this._channelsRef) return;
    this._channelsRef = firebaseService.db.ref('channels');
    this._channelsRef.on('value', (snap) => {
      const raw = snap.val() || {};
      this.channelsMap.clear();
      const myUid = firebaseService.user?.uid;

      for (const [id, ch] of Object.entries(raw)) {
        if (!ch?.meta) continue;
        // Skip internal 1-to-1 direct call channels from public channel directory
        if (ch.meta.isDirectCall) continue;
        const members = ch.members || {};
        const isMember = Boolean(myUid && members[myUid]);
        // Only show public channels or private channels the user belongs to
        if (ch.meta.type === 'private' && !isMember && ch.meta.ownerId !== myUid) {
          continue;
        }
        const memberList = Object.values(members);
        const onlineCount = memberList.filter((m) => m.online).length;
        this.channelsMap.set(id, {
          ...ch.meta,
          id,
          memberCount: memberList.length,
          onlineCount,
          isMember,
          activeSpeaker: ch.floor || null
        });
      }
      this._emitChannels();
    });
  }

  stopWatchingDirectory() {
    if (this._channelsRef) {
      this._channelsRef.off();
      this._channelsRef = null;
    }
  }

  async createChannel({
    name,
    description = '',
    type = 'public',
    passcode = '',
    maxMembers = 50,
    slowModeSec = 1,
    announcement = '',
    isDirectCall = false
  }) {
    if (!firebaseService.user) throw new Error('You must be signed in.');
    const check = validateChannelName(name);
    if (!check.ok) throw new Error(check.error);

    const uid = firebaseService.user.uid;
    const channelId = isDirectCall ? generateId('dm') : generateId('ch');
    const code = generateChannelCode(6);
    const hasPassword = Boolean(passcode && passcode.trim().length > 0);
    const cap = Math.max(2, Math.min(200, Number(maxMembers) || 50));

    const meta = {
      id: channelId,
      name: check.value,
      code,
      description: sanitizeText(description, 240),
      type: type === 'private' ? 'private' : 'public',
      hasPassword,
      ownerId: uid,
      maxMembers: cap,
      slowModeSec: Math.max(0, Math.min(60, Number(slowModeSec) || 0)),
      announcement: sanitizeText(announcement, 240),
      isDirectCall: Boolean(isDirectCall),
      createdAt: firebaseService.serverTimestamp()
    };

    await firebaseService.db.ref(`channels/${channelId}/meta`).set(meta);

    let passHash = null;
    if (hasPassword) {
      passHash = await hashChannelPasscode(channelId, passcode.trim());
      await firebaseService.db.ref(`channels/${channelId}/accessHash`).set(passHash);
    }

    if (!isDirectCall) {
      await firebaseService.db.ref(`channelCodes/${code}`).set(channelId);
    }

    // Add creator as owner member
    const profile = firebaseService.profile || {};
    const memberPayload = {
      uid,
      displayName: profile.displayName || 'Operator',
      username: profile.username || '',
      avatar: profile.avatar || '',
      role: 'owner',
      online: true,
      muted: false,
      joinedAt: firebaseService.serverTimestamp(),
      lastSeen: firebaseService.serverTimestamp()
    };
    if (passHash) memberPayload.passHash = passHash;

    await firebaseService.db.ref(`channels/${channelId}/members/${uid}`).set(memberPayload);
    await this.logActivity(channelId, 'channel_created', null, `Created ${meta.type} channel "${meta.name}"`);

    return { ...meta, id: channelId, passHash };
  }

  async resolveChannelByCode(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase().replace(/^WT-/, '');
    if (!code) throw new Error('Enter a valid channel code.');
    const snap = await firebaseService.db.ref(`channelCodes/${code}`).once('value');
    const channelId = snap.val();
    if (!channelId) throw new Error(`No channel found for code "${code}".`);
    const metaSnap = await firebaseService.db.ref(`channels/${channelId}/meta`).once('value');
    const meta = metaSnap.val();
    if (!meta) throw new Error('Channel no longer exists.');
    return { channelId, meta };
  }

  async joinChannel(channelId, passcode = '') {
    if (!firebaseService.user) throw new Error('Sign in required.');
    const uid = firebaseService.user.uid;
    const profile = firebaseService.profile || {};

    const metaSnap = await firebaseService.db.ref(`channels/${channelId}/meta`).once('value');
    const meta = metaSnap.val();
    if (!meta) throw new Error('Channel not found.');

    // Check if banned
    const banSnap = await firebaseService.db.ref(`channels/${channelId}/bans/${uid}`).once('value');
    if (banSnap.exists()) {
      throw new Error('You have been banned from this channel.');
    }

    // Check existing membership & capacity
    const existingMemberSnap = await firebaseService.db
      .ref(`channels/${channelId}/members/${uid}`)
      .once('value');
    const existingMember = existingMemberSnap.val();

    if (!existingMember) {
      const membersSnap = await firebaseService.db.ref(`channels/${channelId}/members`).once('value');
      const count = membersSnap.numChildren();
      if (meta.maxMembers && count >= meta.maxMembers) {
        throw new Error(`Channel is full (${count}/${meta.maxMembers} members).`);
      }
    }

    const memberRef = firebaseService.db.ref(`channels/${channelId}/members/${uid}`);
    const payload = {
      uid,
      displayName: profile.displayName || 'Operator',
      username: profile.username || '',
      avatar: profile.avatar || '',
      role: existingMember?.role || (meta.ownerId === uid ? 'owner' : 'member'),
      online: true,
      muted: Boolean(existingMember?.muted),
      joinedAt: existingMember?.joinedAt || firebaseService.serverTimestamp(),
      lastSeen: firebaseService.serverTimestamp()
    };

    if (meta.hasPassword && !existingMember) {
      if (!passcode) {
        const err = new Error('Passcode required');
        err.code = 'PASSCODE_REQUIRED';
        err.channelMeta = meta;
        throw err;
      }
      payload.passHash = await hashChannelPasscode(channelId, passcode.trim());
    } else if (existingMember?.passHash) {
      payload.passHash = existingMember.passHash;
    }

    try {
      await memberRef.set(payload);
    } catch (err) {
      if (err.code === 'PERMISSION_DENIED') {
        throw new Error(
          meta.hasPassword
            ? 'Incorrect passcode or access denied by channel rules.'
            : 'Access denied to this channel.'
        );
      }
      throw err;
    }

    // Leave previous active channel presence cleanly
    if (this.activeChannelId && this.activeChannelId !== channelId) {
      this._markOfflineInActiveChannel();
    }

    this._detachActiveWatchers();
    this.activeChannelId = channelId;
    this.activeMeta = meta;
    this._myMemberRef = memberRef;

    memberRef.onDisconnect().update({
      online: false,
      lastSeen: firebaseService.serverTimestamp()
    }).catch(() => {});

    if (!meta.isDirectCall) {
      storage.addRecentChannel(channelId);
    }

    this._attachActiveWatchers(channelId);
    return meta;
  }

  _markOfflineInActiveChannel() {
    if (this._myMemberRef) {
      this._myMemberRef.onDisconnect().cancel().catch(() => {});
      this._myMemberRef.update({
        online: false,
        lastSeen: firebaseService.serverTimestamp()
      }).catch(() => {});
      this._myMemberRef = null;
    }
  }

  async leaveChannel(channelId = this.activeChannelId) {
    if (!channelId || !firebaseService.user) return;
    const uid = firebaseService.user.uid;
    if (this.activeChannelId === channelId) {
      this._detachActiveWatchers();
      this.activeChannelId = null;
      this.activeMeta = null;
      this.activeMembers = {};
      this.activeMessages = [];
      this.activeLogs = [];
      this.activeBans = {};
      this._emitActive();
      this._emitMessages();
    }
    await firebaseService.db.ref(`channels/${channelId}/members/${uid}`).remove().catch(() => {});
  }

  async deleteChannel(channelId) {
    if (!channelId || channelId === DEFAULT_CHANNEL_ID) {
      throw new Error('Default CH-01 frequency cannot be deleted.');
    }
    const metaSnap = await firebaseService.db.ref(`channels/${channelId}/meta`).once('value');
    const meta = metaSnap.val();
    if (!meta || meta.ownerId !== firebaseService.user?.uid) {
      throw new Error('Only the channel owner can delete this channel.');
    }
    if (this.activeChannelId === channelId) {
      this._detachActiveWatchers();
      this.activeChannelId = null;
      this.activeMeta = null;
      this.activeMembers = {};
      this._emitActive();
    }
    if (meta.code) {
      await firebaseService.db.ref(`channelCodes/${meta.code}`).remove().catch(() => {});
    }
    await firebaseService.db.ref(`channels/${channelId}`).remove();
  }

  _attachActiveWatchers(channelId) {
    this._metaRef = firebaseService.db.ref(`channels/${channelId}/meta`);
    this._metaRef.on('value', (snap) => {
      this.activeMeta = snap.val();
      this._emitActive();
    });

    this._membersRef = firebaseService.db.ref(`channels/${channelId}/members`);
    this._membersRef.on('value', (snap) => {
      this.activeMembers = snap.val() || {};
      this._emitActive();
      // Attach admin-only logs/bans watcher once role is known
      if (this.canModerate() && !this._logsRef) {
        this._attachModerationWatchers(channelId);
      }
    });

    this._messagesRef = firebaseService.db
      .ref(`channels/${channelId}/messages`)
      .orderByChild('createdAt')
      .limitToLast(80);
    this._messagesRef.on('value', (snap) => {
      const list = [];
      snap.forEach((child) => {
        list.push({ id: child.key, ...child.val() });
      });
      this.activeMessages = list;
      this._emitMessages();
    });
  }

  _attachModerationWatchers(channelId) {
    this._logsRef = firebaseService.db
      .ref(`channels/${channelId}/logs`)
      .limitToLast(50);
    this._logsRef.on('value', (snap) => {
      const list = [];
      snap.forEach((child) => list.push({ id: child.key, ...child.val() }));
      this.activeLogs = list.reverse();
      this.listeners.logs.forEach((fn) => fn(this.activeLogs));
    }, () => {});

    this._bansRef = firebaseService.db.ref(`channels/${channelId}/bans`);
    this._bansRef.on('value', (snap) => {
      this.activeBans = snap.val() || {};
      this._emitActive();
    }, () => {});
  }

  _detachActiveWatchers() {
    if (this._metaRef) { this._metaRef.off(); this._metaRef = null; }
    if (this._membersRef) { this._membersRef.off(); this._membersRef = null; }
    if (this._messagesRef) { this._messagesRef.off(); this._messagesRef = null; }
    if (this._logsRef) { this._logsRef.off(); this._logsRef = null; }
    if (this._bansRef) { this._bansRef.off(); this._bansRef = null; }
  }

  /* -------- Channel Text Chat & Emoji Reactions -------- */

  async sendMessage(text) {
    if (!this.activeChannelId || !firebaseService.user) throw new Error('Join a channel first.');
    if (this.isMyUserMuted()) throw new Error('You are muted in this channel.');

    const clean = sanitizeText(text, 1000);
    if (!clean) return;

    const slowMs = (this.activeMeta?.slowModeSec || 0) * 1000;
    this.chatLimiter.minIntervalMs = Math.max(800, slowMs);
    const rate = this.chatLimiter.check();
    if (!rate.allowed) {
      throw new Error(`Slow mode active. Please wait ${Math.ceil(rate.waitMs / 1000)}s.`);
    }

    const uid = firebaseService.user.uid;
    const profile = firebaseService.profile || {};
    await firebaseService.db.ref(`channels/${this.activeChannelId}/messages`).push({
      uid,
      displayName: profile.displayName || 'Operator',
      avatar: profile.avatar || '',
      text: clean,
      createdAt: firebaseService.serverTimestamp()
    });
  }

  async toggleReaction(msgId, emoji) {
    if (!this.activeChannelId || !firebaseService.user) return;
    const uid = firebaseService.user.uid;
    const safeKey = encodeURIComponent(emoji);
    const ref = firebaseService.db.ref(
      `channels/${this.activeChannelId}/messages/${msgId}/reactions/${safeKey}/${uid}`
    );
    const snap = await ref.once('value');
    if (snap.exists()) {
      await ref.remove();
    } else {
      await ref.set(true);
    }
  }

  async deleteMessage(msgId) {
    if (!this.activeChannelId) return;
    await firebaseService.db.ref(`channels/${this.activeChannelId}/messages/${msgId}`).remove();
  }

  /* -------- Channel Settings & Moderation -------- */

  async updateChannelMeta(channelId, patch) {
    if (!this.canAdmin()) throw new Error('Admin or owner permission required.');
    const allowed = {};
    if (patch.name !== undefined) {
      const v = validateChannelName(patch.name);
      if (!v.ok) throw new Error(v.error);
      allowed.name = v.value;
    }
    if (patch.description !== undefined) allowed.description = sanitizeText(patch.description, 240);
    if (patch.announcement !== undefined) allowed.announcement = sanitizeText(patch.announcement, 240);
    if (patch.maxMembers !== undefined) allowed.maxMembers = Math.max(2, Math.min(200, Number(patch.maxMembers) || 50));
    if (patch.slowModeSec !== undefined) allowed.slowModeSec = Math.max(0, Math.min(60, Number(patch.slowModeSec) || 0));

    await firebaseService.db.ref(`channels/${channelId}/meta`).update(allowed);
    await this.logActivity(channelId, 'settings_updated', null, 'Updated channel configuration');
  }

  async setMemberRole(channelId, targetUid, role) {
    if (!['admin', 'moderator', 'member'].includes(role)) throw new Error('Invalid role.');
    await firebaseService.db.ref(`channels/${channelId}/members/${targetUid}/role`).set(role);
    await this.logActivity(channelId, 'role_changed', targetUid, `Set role to ${role}`);
  }

  async setMemberMuted(channelId, targetUid, muted) {
    await firebaseService.db.ref(`channels/${channelId}/members/${targetUid}/muted`).set(Boolean(muted));
    await this.logActivity(channelId, muted ? 'member_muted' : 'member_unmuted', targetUid, muted ? 'Muted member' : 'Unmuted member');
  }

  async kickMember(channelId, targetUid) {
    await firebaseService.db.ref(`channels/${channelId}/members/${targetUid}`).remove();
    await this.logActivity(channelId, 'member_kicked', targetUid, 'Removed member from channel');
  }

  async banMember(channelId, targetUid, reason = 'Violation of channel rules') {
    const actorUid = firebaseService.user.uid;
    await firebaseService.db.ref(`channels/${channelId}/bans/${targetUid}`).set({
      bannedBy: actorUid,
      reason: sanitizeText(reason, 200),
      bannedAt: firebaseService.serverTimestamp()
    });
    await firebaseService.db.ref(`channels/${channelId}/members/${targetUid}`).remove();
    await this.logActivity(channelId, 'member_banned', targetUid, `Banned: ${sanitizeText(reason, 120)}`);
  }

  async unbanMember(channelId, targetUid) {
    await firebaseService.db.ref(`channels/${channelId}/bans/${targetUid}`).remove();
    await this.logActivity(channelId, 'member_unbanned', targetUid, 'Lifted ban');
  }

  async inviteUserToChannel(channelId, targetUid) {
    await firebaseService.db.ref(`channels/${channelId}/invites/${targetUid}`).set({
      invitedBy: firebaseService.user.uid,
      createdAt: firebaseService.serverTimestamp()
    });
    await this.logActivity(channelId, 'member_invited', targetUid, 'Sent private invite');
  }

  async submitReport({ targetUid = null, channelId = null, reason, details = '' }) {
    if (!firebaseService.user) throw new Error('Sign in required.');
    const cleanReason = sanitizeText(reason, 200);
    if (cleanReason.length < 3) throw new Error('Please describe the reason for this report.');
    await firebaseService.db.ref('reports').push({
      reporterUid: firebaseService.user.uid,
      targetUid,
      channelId,
      reason: cleanReason,
      details: sanitizeText(details, 400),
      createdAt: firebaseService.serverTimestamp()
    });
  }

  async logActivity(channelId, type, targetUid = null, details = '') {
    if (!firebaseService.user) return;
    try {
      await firebaseService.db.ref(`channels/${channelId}/logs`).push({
        type,
        actorUid: firebaseService.user.uid,
        actorName: firebaseService.profile?.displayName || 'Operator',
        targetUid,
        details: sanitizeText(details, 200),
        createdAt: firebaseService.serverTimestamp()
      });
    } catch {
      // Ignore if rules restrict non-member logging
    }
  }

  _emitChannels() {
    const list = this.getAllChannels();
    this.listeners.channels.forEach((fn) => fn(list));
  }

  _emitActive() {
    const payload = {
      channelId: this.activeChannelId,
      meta: this.activeMeta,
      members: this.activeMembers,
      bans: this.activeBans
    };
    this.listeners.active.forEach((fn) => fn(payload));
  }

  _emitMessages() {
    this.listeners.messages.forEach((fn) => fn(this.activeMessages));
  }
}

export const channelsService = new ChannelsService();
