/* ==========================================================================
   Walkie-Talkie Pro — Application Configuration
   ========================================================================== */

export const APP_VERSION = '2.0.0';
export const APP_NAME = 'Walkie-Talkie Pro';

/**
 * Existing Firebase project configuration (preserved from walkie-talkie.html).
 * Note: Firebase web apiKey identifies the project; actual access control is
 * enforced by Firebase Authentication and database.rules.json.
 */
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBF6ybzGbHicPTfuDkx6OUacL_5e5OA8kc',
  authDomain: 'walkie-talkie-718d3.firebaseapp.com',
  databaseURL: 'https://walkie-talkie-718d3-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'walkie-talkie-718d3',
  storageBucket: 'walkie-talkie-718d3.firebasestorage.app',
  messagingSenderId: '1066998245388',
  appId: '1:1066998245388:web:f6076fc04f262373766629',
  measurementId: 'G-VHM5LXX06Z'
};

/**
 * Optional Firebase App Check reCAPTCHA v3 Site Key.
 * Set this to your site key after enabling App Check in Firebase Console.
 * Leave null to skip App Check initialization.
 */
export const APP_CHECK_SITE_KEY = null;

/**
 * Preserved default channel ID for compatibility with CH-01.
 */
export const DEFAULT_CHANNEL_ID = 'walkie_frequency_ch01';
export const DEFAULT_CHANNEL_CODE = 'CH01';

/**
 * Public STUN servers (no private TURN credentials hardcoded!).
 * Deployers / users behind symmetric NAT can add their own TURN server
 * in Settings -> Network & TURN or via a secure ephemeral credential endpoint.
 */
export const DEFAULT_STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' }
];

/**
 * Floor lock maximum single transmission duration (ms) & heartbeat interval.
 * Must remain <= 65000ms to comply with database.rules.json.
 */
export const FLOOR_LOCK_TTL_MS = 30000;
export const FLOOR_HEARTBEAT_MS = 10000;
export const MAX_CONTINUOUS_TX_MS = 120000;

/**
 * Audio quality profiles for WebRTC Opus SDP & RTCRtpSender adaptation.
 */
export const AUDIO_PROFILES = {
  low: {
    id: 'low',
    label: 'Low Bandwidth (16 kbps)',
    bitrate: 16000,
    dtx: 1,
    fec: 1,
    ptime: 40,
    stereo: 0
  },
  standard: {
    id: 'standard',
    label: 'Standard Voice (32 kbps)',
    bitrate: 32000,
    dtx: 1,
    fec: 1,
    ptime: 20,
    stereo: 0
  },
  hd: {
    id: 'hd',
    label: 'High Definition (64 kbps)',
    bitrate: 64000,
    dtx: 0,
    fec: 1,
    ptime: 20,
    stereo: 0
  },
  auto: {
    id: 'auto',
    label: 'Adaptive Auto (16–64 kbps)',
    bitrate: 32000,
    dtx: 1,
    fec: 1,
    ptime: 20,
    stereo: 0
  }
};

export const THEMES = [
  { id: 'dark', name: 'Dark Slate', preview: 'linear-gradient(135deg, #0b1120, #10b981)' },
  { id: 'light', name: 'Crisp Light', preview: 'linear-gradient(135deg, #f8fafc, #059669)' },
  { id: 'midnight', name: 'AMOLED Black', preview: 'linear-gradient(135deg, #000000, #22d3ee)' },
  { id: 'tactical', name: 'Tactical Night', preview: 'linear-gradient(135deg, #0b0f0c, #f59e0b)' },
  { id: 'ocean', name: 'Deep Ocean', preview: 'linear-gradient(135deg, #061322, #38bdf8)' }
];

export const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी (Hindi)' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' }
];
