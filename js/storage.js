/* ==========================================================================
   Walkie-Talkie Pro — Local Settings & Preferences Store (Export/Import)
   ========================================================================== */

const STORAGE_KEY = 'wt_pro_settings_v2';

export const DEFAULT_PREFERENCES = {
  theme: 'dark',
  language: 'en',
  volume: 0.95,
  micGain: 1.0,
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  audioQuality: 'auto', // 'low' | 'standard' | 'hd' | 'auto'
  vadEnabled: false,
  vadThreshold: 0.14,
  latchMode: false,
  haptics: true,
  pttSound: 'roger', // 'roger' | 'chirp' | 'click' | 'off'
  notificationSound: 'chime', // 'chime' | 'beep' | 'off'
  inputDeviceId: '',
  outputDeviceId: '',
  keepAwake: true,
  notifications: {
    enabled: false,
    incomingCalls: true,
    friendRequests: true,
    channelMessages: true,
    channelVoice: false
  },
  turnConfig: {
    enabled: false,
    urls: '',
    username: '',
    credential: '',
    credentialEndpoint: '' // Optional HTTPS endpoint returning ephemeral ICE servers JSON
  },
  recentChannels: [],
  favoriteChannels: [],
  favoriteContacts: [],
  recentContacts: []
};

function deepMerge(base, patch) {
  const out = { ...base };
  for (const key of Object.keys(patch || {})) {
    if (
      patch[key] &&
      typeof patch[key] === 'object' &&
      !Array.isArray(patch[key]) &&
      base[key] &&
      typeof base[key] === 'object' &&
      !Array.isArray(base[key])
    ) {
      out[key] = deepMerge(base[key], patch[key]);
    } else if (patch[key] !== undefined) {
      out[key] = patch[key];
    }
  }
  return out;
}

class StorageService {
  constructor() {
    this.prefs = this.load();
    this.listeners = new Set();
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULT_PREFERENCES);
      const parsed = JSON.parse(raw);
      return deepMerge(DEFAULT_PREFERENCES, parsed);
    } catch {
      return structuredClone(DEFAULT_PREFERENCES);
    }
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.prefs));
    } catch (e) {
      console.warn('Could not persist settings:', e);
    }
  }

  get(key) {
    return key ? this.prefs[key] : this.prefs;
  }

  update(partial) {
    this.prefs = deepMerge(this.prefs, partial);
    this.save();
    this.listeners.forEach((fn) => fn(this.prefs));
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  addRecentChannel(channelId) {
    const list = [channelId, ...this.prefs.recentChannels.filter((id) => id !== channelId)].slice(0, 12);
    this.update({ recentChannels: list });
  }

  toggleFavoriteChannel(channelId) {
    const exists = this.prefs.favoriteChannels.includes(channelId);
    const list = exists
      ? this.prefs.favoriteChannels.filter((id) => id !== channelId)
      : [channelId, ...this.prefs.favoriteChannels];
    this.update({ favoriteChannels: list });
    return !exists;
  }

  toggleFavoriteContact(uid) {
    const exists = this.prefs.favoriteContacts.includes(uid);
    const list = exists
      ? this.prefs.favoriteContacts.filter((id) => id !== uid)
      : [uid, ...this.prefs.favoriteContacts];
    this.update({ favoriteContacts: list });
    return !exists;
  }

  addRecentContact(uid) {
    const list = [uid, ...this.prefs.recentContacts.filter((id) => id !== uid)].slice(0, 15);
    this.update({ recentContacts: list });
  }

  exportSettingsJson() {
    // Strip TURN password/credential by default for safety when exporting!
    const safeCopy = structuredClone(this.prefs);
    if (safeCopy.turnConfig) {
      safeCopy.turnConfig.credential = '';
    }
    return JSON.stringify(
      {
        app: 'Walkie-Talkie Pro',
        exportedAt: new Date().toISOString(),
        preferences: safeCopy
      },
      null,
      2
    );
  }

  importSettingsJson(jsonString) {
    const parsed = JSON.parse(jsonString);
    const incoming = parsed.preferences || parsed;
    if (!incoming || typeof incoming !== 'object') {
      throw new Error('Invalid settings file format.');
    }
    // Preserve existing local TURN credentials if omitted in import
    const prevTurn = this.prefs.turnConfig;
    const merged = deepMerge(DEFAULT_PREFERENCES, incoming);
    if (merged.turnConfig && !merged.turnConfig.credential && prevTurn?.credential) {
      merged.turnConfig.credential = prevTurn.credential;
    }
    this.prefs = merged;
    this.save();
    this.listeners.forEach((fn) => fn(this.prefs));
    return this.prefs;
  }

  reset() {
    this.prefs = structuredClone(DEFAULT_PREFERENCES);
    this.save();
    this.listeners.forEach((fn) => fn(this.prefs));
  }
}

export const storage = new StorageService();
