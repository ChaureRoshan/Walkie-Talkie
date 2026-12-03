# 📻 Walkie-Talkie Pro

A modern, mobile-first, real-time **Push-to-Talk (PTT)** voice communication Progressive Web App (PWA) powered by **WebRTC** and **Firebase Realtime Database**, designed for zero-build **GitHub Pages** deployment.

> Preserves full compatibility with the original repository's Firebase project (`walkie-talkie-718d3`), anonymous instant guest access, default open frequency **`CH-01`** (`walkie_frequency_ch01`), and `walkie-talkie.html` entry path.

---

## ✨ Implemented Features

### 1. Modern Commercial-Grade UI/UX
- **5 Built-in Themes**: Dark Slate (default), Crisp Light, AMOLED Midnight Black (battery-saving), Tactical Night (olive/amber), and Deep Ocean.
- **Responsive Mobile-First Architecture**: Fixed desktop sidebar + collapsible Members/Chat right panel on desktop; frosted-glass bottom navigation bar with safe-area inset support on Android/iOS.
- **Tactile Radio Console**: Concentric animated TX/RX pulse rings, real-time Web Audio `<canvas>` frequency waveform, dB audio level meter, signal quality bars, latency readout (`ms`), loading skeletons, toast notifications, accessible modals, and Android haptic feedback (`navigator.vibrate`).
- **Multi-Language Support**: English, हिन्दी (Hindi), Español, and Français.
- **Keyboard Shortcuts**: Hold `Space` to transmit, `M` mute mic, `S` mute speaker, `1–4` switch views, `Esc` close modals.

### 2. Core Push-to-Talk & Audio Engine
- **Circular Push-to-Talk Button** with Pointer Capture (`setPointerCapture`) so thumb drift on Android touchscreens never accidentally cuts off transmissions.
- **Hands-Free Latch Mode** (tap once to talk, tap again to end) and **Voice Activity Detection (VAD)** with configurable trigger threshold and hangover smoothing.
- **Atomic Speaker Arbitration (Floor Control)**: Firebase RTDB `transaction()` lock prevents overlapping simultaneous transmissions, enforces a 30s renewable TTL (120s safety cap) with `onDisconnect().remove()`, and supports Owner/Admin priority override.
- **Listen-Only Entry**: Connects and receives audio immediately even before microphone permission is granted; requests mic gracefully on first PTT press.
- **Advanced Web Audio & WebRTC Pipeline**:
  - Configurable Microphone Sensitivity (`GainNode` 30%–220%).
  - Noise Suppression, Echo Cancellation, and Automatic Gain Control toggles.
  - Audio Quality Modes: **Low Bandwidth (16 kbps Opus + DTX)**, **Standard (32 kbps)**, **HD (64 kbps)**, and **Adaptive Auto** (monitors `RTCPeerConnection.getStats()` RTT/packet loss every 4s and dynamically adjusts bitrate via `RTCRtpSender.setParameters()`).
  - Hot-swappable Microphone Input & Speaker Output (`setSinkId` where supported) + Bluetooth headset hot-plug (`devicechange`) detection.
  - Synthesized Web Audio PTT sound effects (Classic Roger Beep + Squelch, Tactical Chirp, Subtle Click, Silent).

### 3. Channels, Group Voice & Text Chat
- Default **`CH-01 — Open Frequency`** plus creation of **Public** and **Private** channels.
- **Unique 6-Character Join Codes**, shareable deep-link invite URLs (`?join=CODE`), and built-in **pure-JS QR Code generator** (plus camera QR scanning via `BarcodeDetector` where supported).
- **Password-Protected Rooms**: Salted SHA-256 hash verified server-side inside `database.rules.json` (room hash stored in unreadable `accessHash` node).
- Channel descriptions, pinned announcements, configurable capacity limits (2–200), chat slow mode, favorites, recent channels, search & filters.
- Real-time **Channel Text Chat** with history and **Emoji Reactions**.

### 4. User Accounts, Presence & Social Features
- **Anonymous Guest Access** preserved on first visit + **Seamless Account Upgrade** (`linkWithCredential` / `linkWithPopup`) to Email/Password or Google Sign-In while keeping the user's UID, friends, and channel roles.
- Custom display names, compressed avatar image uploads, unique reserved `@usernames`, availability status (`online` / `away` / `busy`), custom status message, and `lastActive` timestamps.
- User search, friend requests (send/accept/reject), friends list with live presence, favorite contacts, recent contacts, and user blocking.

### 5. Private 1-to-1 Voice Communication
- Direct 1-to-1 private voice calls with real-time ringtone, browser notifications, full-screen Accept/Reject/Mute/Hangup overlay, live duration timer, and persistent call history.

### 6. Administration, Moderation & Security
- Role hierarchy: `owner`, `admin`, `moderator`, `member`.
- Promote/demote roles, channel-level mute/unmute, kick/remove, ban/unban, force-clear speaker floor, moderation activity logs, and abuse reporting (`/reports`).
- **Backend-Enforced Security (`database.rules.json`)**: All permissions, floor arbitration, mute blocks, bans, passcodes, and signaling isolation are enforced in Firebase Realtime Database Security Rules — never trusted client-side.

### 7. PWA, Offline Shell & Diagnostics
- Installable PWA (`manifest.json`, custom PNG/SVG icons, install button).
- Service Worker (`sw.js`) caches the app shell for instant startup and handles notification clicks cleanly.
- Built-in **Connection Diagnostics** tool (HTTPS check, Firebase RTDB latency, live WebRTC STUN/TURN ICE gathering probe, audio device check, browser API matrix).
- Export/Import user settings JSON (automatically strips local TURN credentials on export).

---

## 📁 Project Structure

```text
Walkie-Talkie/
├── index.html                  # Main PWA entry point
├── walkie-talkie.html          # Backwards-compatible redirect to index.html
├── manifest.json               # Web App Manifest
├── sw.js                       # Service Worker (offline app shell & notifications)
├── database.rules.json         # Production Firebase RTDB Security Rules
├── firebase.json               # Firebase CLI deployment config
├── package.json                # Local dev & test scripts (no build step needed)
├── assets/icons/               # Custom SVG & PNG PWA icons (192, 512, maskable)
├── css/                        # Modular design system (tokens, base, layout, components)
├── js/
│   ├── config.js               # App & Firebase config, STUN defaults, audio profiles
│   ├── i18n.js                 # English, Hindi, Spanish, French translations
│   ├── utils.js                # Sanitization, validation, SHA-256, rate limiter, QR SVG
│   ├── storage.js              # Local preferences, favorites, export/import
│   ├── sound-engine.js         # Web Audio synth SFX & live FFT waveform renderer
│   ├── notifications.js        # Toasts, unread badge & Browser Notification API
│   ├── firebase-service.js     # Auth, Guest upgrade, RTDB presence & usernames
│   ├── floor-control.js        # Atomic RTDB transaction Push-to-Talk floor lock
│   ├── webrtc-manager.js       # WebRTC mesh, ICE queue, TURN, adaptive Opus, VAD
│   ├── channels-service.js     # Channels, passcodes, roles, chat, moderation, logs
│   ├── social-service.js       # Friends, requests, blocking & 1-to-1 private calls
│   ├── diagnostics.js          # Live Firebase + WebRTC ICE/STUN/TURN diagnostics
│   ├── ui/                     # Modular views (ptt, channels, contacts, settings, admin, modal)
│   └── app.js                  # Application bootstrap & keyboard/network/PWA controller
└── tests/
    ├── unit.test.mjs           # Unit & security-rules tests (node:test)
    └── e2e-check.mjs           # Syntax, import graph, manifest & HTTP shell verifier
```

---

## 🔥 Firebase Setup & Security Rules Deployment

The app ships pre-configured for the existing Firebase project in `js/config.js`. To deploy all production security rules and enable optional authentication providers:

### 1. Enable Authentication Providers (Firebase Console → Authentication → Sign-in method)
- **Anonymous** — **Required** (already used for instant guest entry).
- **Email/Password** — Enable for account registration & guest upgrades.
- **Google** — Optional; enable and add your GitHub Pages domain (e.g. `chaureroshan.github.io`) under **Authorized domains**.

### 2. Deploy Production Database Security Rules
Never run Firebase Realtime Database in test mode (`.read: true, .write: true`). Deploy the included `database.rules.json`:

```bash
npm install -g firebase-tools
firebase login
firebase use walkie-talkie-718d3
firebase deploy --only database
```

### 3. Optional: Enable Firebase App Check
1. In Firebase Console → **App Check**, register your web app with **reCAPTCHA v3**.
2. Add the App Check compat script (`firebase-app-check-compat.js`) to `index.html`.
3. Set `APP_CHECK_SITE_KEY` in `js/config.js` to your reCAPTCHA v3 public site key.

---

## 🌐 TURN Server Configuration (Required for Restrictive 4G/5G & Corporate NATs)

Public Google STUN servers are enabled by default and handle most Wi-Fi connections. However, users on **symmetric NAT** (very common on mobile 4G/5G carriers and corporate Wi-Fi) require a **TURN relay server** so WebRTC audio can connect reliably.

**Private TURN credentials are NEVER hardcoded in this repository.** You have two secure options:

### Option A — Ephemeral TURN Credential Endpoint (Recommended for Production)
1. Provision a TURN service such as:
   - Self-hosted **[coturn](https://github.com/coturn/coturn)** with `use-auth-secret` (REST API time-limited HMAC credentials), or
   - Managed TURN: **Cloudflare Calls TURN**, **Metered.ca Open Relay**, or **Twilio Network Traversal**.
2. Host a lightweight HTTPS endpoint (e.g., Cloudflare Worker or Firebase Cloud Function) that verifies the user and returns short-lived ICE servers JSON:
   ```json
   {
     "iceServers": [
       {
         "urls": ["turn:turn.yourdomain.com:3478?transport=udp", "turns:turn.yourdomain.com:5349?transport=tcp"],
         "username": "1735689600:ephemeral",
         "credential": "<short-lived-hmac-token>"
       }
     ]
   }
   ```
3. Paste that HTTPS URL into **Settings → Network & TURN Relay Configuration → Ephemeral ICE Credential Endpoint**.

### Option B — Per-Device Static TURN Credentials (Testing / Private Teams)
Open **Settings → Network & TURN Relay Configuration**, toggle **Enable Custom TURN Server**, and enter your `turn:`/`turns:` URLs, username, and credential. These are stored only in `localStorage` on your device and automatically excluded from exported settings files.

Verify TURN relay connectivity anytime via **Settings → Connection Diagnostics → Run Diagnostics** (look for `TURN (relay) OK`).

---

## 🚀 Deployment (GitHub Pages)

This repository requires **zero build step** and deploys directly on GitHub Pages:

1. Push your branch to GitHub and merge to `main`.
2. In GitHub Repository → **Settings → Pages**:
   - **Source**: Deploy from a branch.
   - **Branch**: `main` / `/ (root)`.
3. Wait ~60 seconds and open `https://<your-username>.github.io/Walkie-Talkie/`.
   - Both `/index.html` and `/walkie-talkie.html` work seamlessly over HTTPS.
4. Add `<your-username>.github.io` to Firebase Console → **Authentication → Settings → Authorized domains** if using Google Sign-In.

---

## 📱 Android & Mobile Browser Limitations (Honest Technical Note)

- **Background Microphone & Locked-Screen PTT**: Mobile browsers (Android Chrome, Samsung Internet, iOS Safari) intentionally suspend JavaScript timers and revoke live microphone capture when the screen locks or the browser moves into the background to protect user privacy and battery.
  - **Mitigation built in**: Enable **Settings → Keep Screen Awake** (uses the Screen Wake Lock API while the app is open in the foreground).
  - **True locked-screen hardware-button PTT** is not possible from a pure web PWA and requires wrapping the app in a native Android Foreground Service (e.g., Capacitor/Kotlin with `FOREGROUND_SERVICE_MICROPHONE`).
- **Speaker Output Selection (`setSinkId`)**: Supported on Desktop Chrome/Edge; on Android Chrome and iOS Safari, audio routing between phone speaker, wired earpiece, and Bluetooth headset is controlled by the operating system.
- **Full-Mesh WebRTC Scaling**: Peer-to-peer mesh voice works best for small-to-medium active rooms (~2–12 simultaneous peers on mobile). For 25+ concurrent active listeners on a single channel, an SFU media server (LiveKit / Mediasoup / Cloudflare Calls) is recommended.

---

## 🧪 Local Development & Testing

```bash
# Run unit & security rules tests
npm test

# Run syntax, ES module import graph, manifest, SW & HTTP shell verification
npm run verify

# Start local static server on http://localhost:8080
npm start
```

### Features Requiring External Configuration / Physical Devices to Fully Verify
- **Firebase Rules Enforcement in Production**: Requires deploying `database.rules.json` via `firebase deploy --only database`.
- **Google Sign-In & Email/Password Auth**: Requires enabling those sign-in methods in the Firebase Console and adding the deployment domain to Authorized Domains.
- **Two-Device Cross-Network Audio & TURN Relay**: Requires testing on two separate physical devices (e.g. Android phone on cellular 4G/5G + desktop) with a configured TURN server.
- **PWA Home-Screen Install & Bluetooth Headset Hot-Plug**: Requires HTTPS hosting (such as GitHub Pages) on a physical Android device.
