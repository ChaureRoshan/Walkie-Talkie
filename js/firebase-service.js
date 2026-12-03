/* ==========================================================================
   Walkie-Talkie Pro — Firebase Auth, Presence, Profiles & Usernames Service
   ========================================================================== */

import { FIREBASE_CONFIG, APP_CHECK_SITE_KEY } from './config.js';
import { sanitizeText, validateUsername } from './utils.js';

class FirebaseService {
  constructor() {
    this.app = null;
    this.auth = null;
    this.db = null;
    this.user = null;
    this.profile = null;
    this.connected = false;
    this.serverTimeOffset = 0;
    this.authListeners = new Set();
    this.connectionListeners = new Set();
    this.profileListeners = new Set();
    this._presenceRef = null;
    this._profileRef = null;
    this._connectedRef = null;
  }

  init() {
    if (this.app) return;
    if (typeof window === 'undefined' || !window.firebase) {
      throw new Error('Firebase SDK failed to load. Check network connection.');
    }

    this.app = window.firebase.apps.length
      ? window.firebase.app()
      : window.firebase.initializeApp(FIREBASE_CONFIG);

    // Optional Firebase App Check activation if configured
    if (APP_CHECK_SITE_KEY && typeof window.firebase.appCheck === 'function') {
      try {
        window.firebase.appCheck().activate(APP_CHECK_SITE_KEY, true);
      } catch (e) {
        console.warn('[AppCheck] Activation skipped:', e.message);
      }
    }

    this.auth = window.firebase.auth();
    this.db = window.firebase.database();

    // Track server time offset for accurate floor TTL arbitration
    this.db.ref('.info/serverTimeOffset').on('value', (snap) => {
      this.serverTimeOffset = snap.val() || 0;
    });

    // Track realtime database connection state
    this._connectedRef = this.db.ref('.info/connected');
    this._connectedRef.on('value', (snap) => {
      this.connected = Boolean(snap.val());
      if (this.connected && this.user) {
        this._bindPresence(this.user.uid, this.profile?.status || 'online');
      }
      this.connectionListeners.forEach((fn) => fn(this.connected));
    });

    this.auth.onAuthStateChanged(async (user) => {
      this.user = user;
      if (user) {
        await this._ensureUserProfile(user);
        this._bindPresence(user.uid, this.profile?.status || 'online');
        this._watchOwnProfile(user.uid);
      } else {
        this._detachOwnProfile();
        this.profile = null;
      }
      this.authListeners.forEach((fn) => fn(user, this.profile));
    });
  }

  serverNow() {
    return Date.now() + this.serverTimeOffset;
  }

  serverTimestamp() {
    return window.firebase.database.ServerValue.TIMESTAMP;
  }

  onAuthChange(fn) {
    this.authListeners.add(fn);
    return () => this.authListeners.delete(fn);
  }

  onConnectionChange(fn) {
    this.connectionListeners.add(fn);
    fn(this.connected);
    return () => this.connectionListeners.delete(fn);
  }

  onProfileChange(fn) {
    this.profileListeners.add(fn);
    if (this.profile) fn(this.profile);
    return () => this.profileListeners.delete(fn);
  }

  async ensureSignedIn() {
    if (this.auth.currentUser) {
      await this._ensureUserProfile(this.auth.currentUser);
      return this.auth.currentUser;
    }
    return new Promise((resolve, reject) => {
      const unsub = this.auth.onAuthStateChanged(async (existing) => {
        unsub();
        if (existing) {
          await this._ensureUserProfile(existing);
          resolve(existing);
          return;
        }
        try {
          const cred = await this.auth.signInAnonymously();
          await this._ensureUserProfile(cred.user);
          resolve(cred.user);
        } catch (err) {
          reject(err);
        }
      });
    });
  }

  async _ensureUserProfile(user) {
    const pubRef = this.db.ref(`users/${user.uid}/public`);
    const snap = await pubRef.once('value');
    const existing = snap.val();

    if (existing) {
      this.profile = existing;
      // Sync isAnonymous flag if account was upgraded
      if (existing.isAnonymous !== user.isAnonymous) {
        await pubRef.update({ isAnonymous: user.isAnonymous });
        this.profile.isAnonymous = user.isAnonymous;
      }
      return existing;
    }

    const suffix = user.uid.slice(0, 5).toUpperCase();
    const defaultName = user.displayName || (user.isAnonymous ? `Operator ${suffix}` : `User ${suffix}`);
    const profile = {
      uid: user.uid,
      displayName: sanitizeText(defaultName, 48),
      displayNameLower: sanitizeText(defaultName, 48).toLowerCase(),
      username: '',
      usernameLower: '',
      avatar: user.photoURL || '',
      status: 'online',
      statusMessage: 'Ready to talk',
      online: true,
      isAnonymous: Boolean(user.isAnonymous),
      lastActive: this.serverTimestamp(),
      createdAt: this.serverTimestamp()
    };

    await pubRef.set(profile);
    this.profile = { ...profile, lastActive: Date.now(), createdAt: Date.now() };
    return this.profile;
  }

  _watchOwnProfile(uid) {
    this._detachOwnProfile();
    this._profileRef = this.db.ref(`users/${uid}/public`);
    this._profileRef.on('value', (snap) => {
      const val = snap.val();
      if (val) {
        this.profile = val;
        this.profileListeners.forEach((fn) => fn(val));
      }
    });
  }

  _detachOwnProfile() {
    if (this._profileRef) {
      this._profileRef.off();
      this._profileRef = null;
    }
  }

  _bindPresence(uid, status = 'online') {
    const pubRef = this.db.ref(`users/${uid}/public`);
    this._presenceRef = pubRef;
    pubRef
      .onDisconnect()
      .update({
        online: false,
        lastActive: this.serverTimestamp()
      })
      .catch(() => {});

    pubRef
      .update({
        online: true,
        status: status === 'offline' ? 'online' : status,
        lastActive: this.serverTimestamp()
      })
      .catch(() => {});
  }

  async setUserStatus(status) {
    if (!this.user) return;
    const allowed = ['online', 'away', 'busy', 'offline'];
    const safe = allowed.includes(status) ? status : 'online';
    await this.db.ref(`users/${this.user.uid}/public`).update({
      status: safe,
      online: safe !== 'offline',
      lastActive: this.serverTimestamp()
    });
  }

  async updateProfile({ displayName, statusMessage, avatar, username }) {
    if (!this.user) throw new Error('Not signed in.');
    const uid = this.user.uid;
    const updates = {
      lastActive: this.serverTimestamp()
    };

    if (displayName !== undefined) {
      const cleanName = sanitizeText(displayName, 48);
      if (cleanName.length < 1) throw new Error('Display name cannot be empty.');
      updates.displayName = cleanName;
      updates.displayNameLower = cleanName.toLowerCase();
    }

    if (statusMessage !== undefined) {
      updates.statusMessage = sanitizeText(statusMessage, 120);
    }

    if (avatar !== undefined) {
      updates.avatar = String(avatar || '').slice(0, 65000);
    }

    if (username !== undefined && username.trim() !== (this.profile?.username || '')) {
      const cleaned = username.trim();
      if (cleaned) {
        const valid = validateUsername(cleaned);
        if (!valid.ok) throw new Error(valid.error);
        const handle = valid.value;

        // Atomically claim handle in /usernames/{handle}
        const tx = await this.db.ref(`usernames/${handle}`).transaction((curr) => {
          if (curr === null || curr === uid) return uid;
          return undefined; // Abort — already taken
        });
        if (!tx.committed) {
          throw new Error(`Username @${handle} is already taken.`);
        }

        // Release old username if user had one
        const oldHandle = this.profile?.usernameLower;
        if (oldHandle && oldHandle !== handle) {
          this.db.ref(`usernames/${oldHandle}`).remove().catch(() => {});
        }
        updates.username = handle;
        updates.usernameLower = handle;
      }
    }

    await this.db.ref(`users/${uid}/public`).update(updates);
    this.profile = { ...this.profile, ...updates };
    this.profileListeners.forEach((fn) => fn(this.profile));
    return this.profile;
  }

  /* -------- Authentication & Guest Migration -------- */

  async registerWithEmail(email, password, displayName) {
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail || !password || password.length < 6) {
      throw new Error('Provide a valid email and a password of at least 6 characters.');
    }

    // Preserve existing anonymous user UID & data via linkWithCredential!
    if (this.auth.currentUser && this.auth.currentUser.isAnonymous) {
      const cred = window.firebase.auth.EmailAuthProvider.credential(cleanEmail, password);
      const result = await this.auth.currentUser.linkWithCredential(cred);
      if (displayName) {
        await result.user.updateProfile({ displayName: sanitizeText(displayName, 48) });
        await this.updateProfile({ displayName });
      }
      await this.db.ref(`users/${result.user.uid}/public`).update({ isAnonymous: false });
      await this.db.ref(`users/${result.user.uid}/private/email`).set(cleanEmail);
      return result.user;
    }

    const result = await this.auth.createUserWithEmailAndPassword(cleanEmail, password);
    if (displayName) {
      await result.user.updateProfile({ displayName: sanitizeText(displayName, 48) });
    }
    await this._ensureUserProfile(result.user);
    if (displayName) await this.updateProfile({ displayName });
    await this.db.ref(`users/${result.user.uid}/private/email`).set(cleanEmail);
    return result.user;
  }

  async signInWithEmail(email, password) {
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail || !password) {
      throw new Error('Email and password are required.');
    }
    const result = await this.auth.signInWithEmailAndPassword(cleanEmail, password);
    await this._ensureUserProfile(result.user);
    return result.user;
  }

  async signInWithGoogle() {
    const provider = new window.firebase.auth.GoogleAuthProvider();
    let result;
    if (this.auth.currentUser && this.auth.currentUser.isAnonymous) {
      try {
        result = await this.auth.currentUser.linkWithPopup(provider);
      } catch (err) {
        if (err.code === 'auth/credential-already-in-use') {
          result = await this.auth.signInWithPopup(provider);
        } else {
          throw err;
        }
      }
    } else {
      result = await this.auth.signInWithPopup(provider);
    }
    await this._ensureUserProfile(result.user);
    await this.db.ref(`users/${result.user.uid}/public`).update({
      isAnonymous: false,
      displayName: this.profile?.displayName || result.user.displayName || 'Operator',
      avatar: this.profile?.avatar || result.user.photoURL || ''
    });
    return result.user;
  }

  async sendPasswordReset(email) {
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail) throw new Error('Enter your email address first.');
    await this.auth.sendPasswordResetEmail(cleanEmail);
  }

  async signOutAndFallbackGuest() {
    if (this.user) {
      await this.db.ref(`users/${this.user.uid}/public`).update({
        online: false,
        lastActive: this.serverTimestamp()
      }).catch(() => {});
    }
    await this.auth.signOut();
    const cred = await this.auth.signInAnonymously();
    await this._ensureUserProfile(cred.user);
    return cred.user;
  }

  async getUserPublicProfile(uid) {
    const snap = await this.db.ref(`users/${uid}/public`).once('value');
    return snap.val();
  }

  async measureDbLatency() {
    if (!this.user) return null;
    const start = performance.now();
    await this.db.ref(`users/${this.user.uid}/public/lastActive`).once('value');
    return Math.round(performance.now() - start);
  }
}

export const firebaseService = new FirebaseService();
