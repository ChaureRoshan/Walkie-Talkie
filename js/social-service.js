/* ==========================================================================
   Walkie-Talkie Pro — Social, Friends, Blocking & 1-to-1 Direct Voice Calls
   ========================================================================== */

import { firebaseService } from './firebase-service.js';
import { channelsService } from './channels-service.js';
import { storage } from './storage.js';
import { notifications } from './notifications.js';
import { soundEngine } from './sound-engine.js';
import { generateId } from './utils.js';

class SocialService {
  constructor() {
    this.friends = new Map(); // uid -> public profile
    this.friendRequests = []; // incoming requests
    this.blocked = {}; // uid -> true
    this.callHistory = [];
    this.incomingCall = null;
    this.activeCall = null;

    this._friendsRef = null;
    this._friendProfileRefs = new Map();
    this._requestsRef = null;
    this._blockedRef = null;
    this._userCallsRef = null;
    this._activeCallRef = null;

    this.listeners = {
      social: new Set(),
      incomingCall: new Set(),
      activeCall: new Set()
    };
  }

  subscribeSocial(fn) {
    this.listeners.social.add(fn);
    fn(this.getSnapshot());
    return () => this.listeners.social.delete(fn);
  }

  subscribeIncomingCall(fn) {
    this.listeners.incomingCall.add(fn);
    fn(this.incomingCall);
    return () => this.listeners.incomingCall.delete(fn);
  }

  subscribeActiveCall(fn) {
    this.listeners.activeCall.add(fn);
    fn(this.activeCall);
    return () => this.listeners.activeCall.delete(fn);
  }

  getSnapshot() {
    return {
      friends: Array.from(this.friends.values()).sort((a, b) => Number(Boolean(b.online)) - Number(Boolean(a.online))),
      friendRequests: [...this.friendRequests],
      blocked: { ...this.blocked },
      callHistory: [...this.callHistory]
    };
  }

  start() {
    this.stop();
    const uid = firebaseService.user?.uid;
    if (!uid) return;

    // Watch friends list + live presence of each friend
    this._friendsRef = firebaseService.db.ref(`friends/${uid}`);
    this._friendsRef.on('value', (snap) => {
      const val = snap.val() || {};
      const nextIds = new Set(Object.keys(val));

      // Remove unsubscribed friends
      for (const oldUid of [...this._friendProfileRefs.keys()]) {
        if (!nextIds.has(oldUid)) {
          this._friendProfileRefs.get(oldUid).off();
          this._friendProfileRefs.delete(oldUid);
          this.friends.delete(oldUid);
        }
      }

      // Subscribe to new friends' live public profiles
      for (const fUid of nextIds) {
        if (!this._friendProfileRefs.has(fUid)) {
          const ref = firebaseService.db.ref(`users/${fUid}/public`);
          ref.on('value', (pSnap) => {
            const prof = pSnap.val();
            if (prof) {
              this.friends.set(fUid, prof);
              this._emitSocial();
            }
          });
          this._friendProfileRefs.set(fUid, ref);
        }
      }
      this._emitSocial();
    });

    // Watch incoming friend requests
    this._requestsRef = firebaseService.db.ref(`friendRequests/${uid}`);
    let initialReqLoaded = false;
    this._requestsRef.on('value', (snap) => {
      const val = snap.val() || {};
      const next = Object.entries(val).map(([fromUid, data]) => ({ fromUid, ...data }));
      if (initialReqLoaded && next.length > this.friendRequests.length) {
        const latest = next[next.length - 1];
        notifications.notify({
          title: 'New Friend Request',
          body: `${latest.fromName || 'Someone'} wants to connect.`,
          category: 'friendRequests',
          tag: `fr-${latest.fromUid}`
        });
      }
      initialReqLoaded = true;
      this.friendRequests = next;
      this._emitSocial();
    });

    // Watch blocked users
    this._blockedRef = firebaseService.db.ref(`users/${uid}/private/blocked`);
    this._blockedRef.on('value', (snap) => {
      this.blocked = snap.val() || {};
      this._emitSocial();
    });

    // Watch incoming & historical direct calls
    this._userCallsRef = firebaseService.db.ref(`userCalls/${uid}`).limitToLast(30);
    this._userCallsRef.on('value', (snap) => {
      const val = snap.val() || {};
      const list = Object.entries(val)
        .map(([callId, data]) => ({ callId, ...data }))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      this.callHistory = list;

      // Detect fresh ringing incoming call (within last 60s)
      const ringing = list.find(
        (c) =>
          c.status === 'ringing' &&
          c.calleeUid === uid &&
          !this.blocked[c.callerUid] &&
          Date.now() - (c.createdAt || 0) < 60000
      );

      if (ringing && this.incomingCall?.callId !== ringing.callId && !this.activeCall) {
        this.incomingCall = ringing;
        soundEngine.startRingtone();
        notifications.notify({
          title: 'Incoming Private Voice Call',
          body: `${ringing.callerName || 'Contact'} is calling you...`,
          category: 'incomingCalls',
          tag: `call-${ringing.callId}`,
          playSound: false
        });
        this._emitIncomingCall();
      } else if (!ringing && this.incomingCall) {
        this.incomingCall = null;
        soundEngine.stopRingtone();
        this._emitIncomingCall();
      }

      this._emitSocial();
    });
  }

  stop() {
    if (this._friendsRef) { this._friendsRef.off(); this._friendsRef = null; }
    for (const ref of this._friendProfileRefs.values()) ref.off();
    this._friendProfileRefs.clear();
    this.friends.clear();

    if (this._requestsRef) { this._requestsRef.off(); this._requestsRef = null; }
    if (this._blockedRef) { this._blockedRef.off(); this._blockedRef = null; }
    if (this._userCallsRef) { this._userCallsRef.off(); this._userCallsRef = null; }
    if (this._activeCallRef) { this._activeCallRef.off(); this._activeCallRef = null; }
    soundEngine.stopRingtone();
  }

  async searchUsers(query) {
    const q = String(query || '').trim().toLowerCase().replace(/^@/, '');
    if (q.length < 2) return [];
    const myUid = firebaseService.user?.uid;

    const snap = await firebaseService.db.ref('users').once('value');
    const all = snap.val() || {};
    const results = [];
    for (const [uid, entry] of Object.entries(all)) {
      if (uid === myUid) continue;
      const pub = entry?.public;
      if (!pub) continue;
      const matchName = (pub.displayNameLower || pub.displayName?.toLowerCase() || '').includes(q);
      const matchUser = (pub.usernameLower || pub.username?.toLowerCase() || '').includes(q);
      if (matchName || matchUser) {
        results.push(pub);
      }
      if (results.length >= 25) break;
    }
    return results;
  }

  async sendFriendRequest(targetUid) {
    const uid = firebaseService.user?.uid;
    if (!uid || targetUid === uid) throw new Error('Invalid recipient.');
    if (this.friends.has(targetUid)) throw new Error('Already in your contacts.');
    if (this.blocked[targetUid]) throw new Error('Unblock this user first.');

    const prof = firebaseService.profile || {};
    await firebaseService.db.ref(`friendRequests/${targetUid}/${uid}`).set({
      fromUid: uid,
      fromName: prof.displayName || 'Operator',
      fromUsername: prof.username || '',
      fromAvatar: prof.avatar || '',
      createdAt: firebaseService.serverTimestamp(),
      status: 'pending'
    });
  }

  async acceptFriendRequest(fromUid) {
    const uid = firebaseService.user?.uid;
    if (!uid) return;
    const now = firebaseService.serverTimestamp();
    await firebaseService.db.ref(`friends/${uid}/${fromUid}`).set({ uid: fromUid, addedAt: now });
    await firebaseService.db.ref(`friends/${fromUid}/${uid}`).set({ uid, addedAt: now });
    await firebaseService.db.ref(`friendRequests/${uid}/${fromUid}`).remove();
    storage.addRecentContact(fromUid);
  }

  async rejectFriendRequest(fromUid) {
    const uid = firebaseService.user?.uid;
    if (!uid) return;
    await firebaseService.db.ref(`friendRequests/${uid}/${fromUid}`).remove();
  }

  async removeFriend(friendUid) {
    const uid = firebaseService.user?.uid;
    if (!uid) return;
    await firebaseService.db.ref(`friends/${uid}/${friendUid}`).remove();
    await firebaseService.db.ref(`friends/${friendUid}/${uid}`).remove().catch(() => {});
  }

  async blockUser(targetUid) {
    const uid = firebaseService.user?.uid;
    if (!uid || targetUid === uid) return;
    await firebaseService.db.ref(`users/${uid}/private/blocked/${targetUid}`).set(true);
    await this.removeFriend(targetUid);
    await firebaseService.db.ref(`friendRequests/${uid}/${targetUid}`).remove().catch(() => {});
  }

  async unblockUser(targetUid) {
    const uid = firebaseService.user?.uid;
    if (!uid) return;
    await firebaseService.db.ref(`users/${uid}/private/blocked/${targetUid}`).remove();
  }

  /* -------- 1-to-1 Private Voice Calls -------- */

  async startDirectCall(targetUser) {
    const uid = firebaseService.user?.uid;
    if (!uid || !targetUser?.uid) throw new Error('Select a valid contact.');
    if (this.blocked[targetUser.uid]) throw new Error('Cannot call a blocked user.');

    const prof = firebaseService.profile || {};
    const callId = generateId('call');

    // Create dedicated private 2-person voice channel + invite callee
    const dmChannel = await channelsService.createChannel({
      name: `Direct: ${prof.displayName} & ${targetUser.displayName}`,
      type: 'private',
      maxMembers: 2,
      isDirectCall: true
    });
    await channelsService.inviteUserToChannel(dmChannel.id, targetUser.uid);

    const callRecord = {
      callId,
      channelId: dmChannel.id,
      callerUid: uid,
      callerName: prof.displayName || 'Operator',
      callerAvatar: prof.avatar || '',
      calleeUid: targetUser.uid,
      calleeName: targetUser.displayName || 'Contact',
      calleeAvatar: targetUser.avatar || '',
      status: 'ringing',
      createdAt: Date.now()
    };

    await firebaseService.db.ref(`calls/${callId}`).set(callRecord);
    await firebaseService.db.ref(`userCalls/${uid}/${callId}`).set(callRecord);
    await firebaseService.db.ref(`userCalls/${targetUser.uid}/${callId}`).set(callRecord);

    storage.addRecentContact(targetUser.uid);
    this._watchActiveCall(callId, callRecord);
    return callRecord;
  }

  async acceptIncomingCall(call = this.incomingCall) {
    if (!call) return null;
    soundEngine.stopRingtone();
    this.incomingCall = null;
    this._emitIncomingCall();

    const patch = { status: 'active', answeredAt: Date.now() };
    await firebaseService.db.ref(`calls/${call.callId}`).update(patch);
    await firebaseService.db.ref(`userCalls/${call.callerUid}/${call.callId}`).update(patch).catch(() => {});
    await firebaseService.db.ref(`userCalls/${call.calleeUid}/${call.callId}`).update(patch).catch(() => {});

    const updated = { ...call, ...patch };
    storage.addRecentContact(call.callerUid);
    this._watchActiveCall(call.callId, updated);
    return updated;
  }

  async rejectIncomingCall(call = this.incomingCall) {
    if (!call) return;
    soundEngine.stopRingtone();
    this.incomingCall = null;
    this._emitIncomingCall();

    const patch = { status: 'rejected', endedAt: Date.now() };
    await firebaseService.db.ref(`calls/${call.callId}`).update(patch).catch(() => {});
    await firebaseService.db.ref(`userCalls/${call.callerUid}/${call.callId}`).update(patch).catch(() => {});
    await firebaseService.db.ref(`userCalls/${call.calleeUid}/${call.callId}`).update(patch).catch(() => {});
  }

  async endActiveCall() {
    const call = this.activeCall;
    if (!call) return;
    const endedAt = Date.now();
    const durationMs = call.answeredAt ? endedAt - call.answeredAt : 0;
    const finalStatus = call.status === 'ringing' ? 'missed' : 'ended';
    const patch = { status: finalStatus, endedAt, durationMs };

    await firebaseService.db.ref(`calls/${call.callId}`).update(patch).catch(() => {});
    await firebaseService.db.ref(`userCalls/${call.callerUid}/${call.callId}`).update(patch).catch(() => {});
    await firebaseService.db.ref(`userCalls/${call.calleeUid}/${call.callId}`).update(patch).catch(() => {});

    if (this._activeCallRef) {
      this._activeCallRef.off();
      this._activeCallRef = null;
    }
    this.activeCall = null;
    this._emitActiveCall();
  }

  _watchActiveCall(callId, initialData) {
    if (this._activeCallRef) this._activeCallRef.off();
    this.activeCall = initialData;
    this._emitActiveCall();

    this._activeCallRef = firebaseService.db.ref(`calls/${callId}`);
    this._activeCallRef.on('value', (snap) => {
      const val = snap.val();
      if (!val) return;
      this.activeCall = val;
      this._emitActiveCall();

      if (['ended', 'rejected', 'missed'].includes(val.status)) {
        if (this._activeCallRef) {
          this._activeCallRef.off();
          this._activeCallRef = null;
        }
        setTimeout(() => {
          this.activeCall = null;
          this._emitActiveCall();
        }, 1200);
      }
    });
  }

  _emitSocial() {
    const snap = this.getSnapshot();
    this.listeners.social.forEach((fn) => fn(snap));
  }

  _emitIncomingCall() {
    this.listeners.incomingCall.forEach((fn) => fn(this.incomingCall));
  }

  _emitActiveCall() {
    this.listeners.activeCall.forEach((fn) => fn(this.activeCall));
  }
}

export const socialService = new SocialService();
