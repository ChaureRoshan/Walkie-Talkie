/* ==========================================================================
   Walkie-Talkie Pro — Connection & Browser Capabilities Diagnostics
   ========================================================================== */

import { firebaseService } from './firebase-service.js';
import { webrtcManager } from './webrtc-manager.js';

export async function runConnectionDiagnostics() {
  const results = [];

  // 1. Secure Context Check
  const isSecure = window.isSecureContext;
  results.push({
    name: 'Secure Context (HTTPS / localhost)',
    status: isSecure ? 'pass' : 'fail',
    detail: isSecure
      ? `Active (${window.location.protocol})`
      : 'Microphone & Service Worker require HTTPS.'
  });

  // 2. Firebase Auth & RTDB Connectivity + Latency
  try {
    const latency = await firebaseService.measureDbLatency();
    results.push({
      name: 'Firebase Realtime Database',
      status: firebaseService.connected ? 'pass' : 'warn',
      detail: firebaseService.connected
        ? `Connected • Round-trip ${latency ?? '?'} ms`
        : 'Offline or connecting...'
    });
  } catch (err) {
    results.push({
      name: 'Firebase Realtime Database',
      status: 'fail',
      detail: err.message
    });
  }

  // 3. WebRTC ICE / STUN / TURN Gathering Probe
  try {
    const iceServers = await webrtcManager.resolveIceServers();
    const candidates = await probeIceCandidates(iceServers);
    const hasRelay = candidates.some((c) => c.type === 'relay');
    const hasSrflx = candidates.some((c) => c.type === 'srflx');
    const hasHost = candidates.some((c) => c.type === 'host');

    results.push({
      name: 'WebRTC ICE / STUN / TURN',
      status: hasRelay || hasSrflx ? 'pass' : hasHost ? 'warn' : 'fail',
      detail: [
        hasHost ? 'Host OK' : 'No Host',
        hasSrflx ? 'STUN (srflx) OK' : 'No STUN',
        hasRelay ? 'TURN (relay) OK' : 'No TURN configured'
      ].join(' • ')
    });
  } catch (err) {
    results.push({
      name: 'WebRTC ICE / STUN / TURN',
      status: 'fail',
      detail: err.message
    });
  }

  // 4. Microphone & Audio Hardware
  try {
    const devices = await webrtcManager.listAudioDevices();
    results.push({
      name: 'Audio Devices',
      status: devices.inputs.length > 0 ? 'pass' : 'warn',
      detail: `${devices.inputs.length} mic(s), ${devices.outputs.length} speaker(s) • Output routing (setSinkId): ${devices.sinkIdSupported ? 'Supported' : 'Browser-managed'}`
    });
  } catch (err) {
    results.push({
      name: 'Audio Devices',
      status: 'warn',
      detail: err.message
    });
  }

  // 5. PWA & Browser APIs
  const caps = [
    ['Service Worker', 'serviceWorker' in navigator],
    ['Notifications', 'Notification' in window],
    ['Wake Lock', 'wakeLock' in navigator],
    ['Haptics', typeof navigator.vibrate === 'function'],
    ['QR Scanner', 'BarcodeDetector' in window]
  ];
  results.push({
    name: 'PWA & Device APIs',
    status: 'pass',
    detail: caps.map(([k, ok]) => `${k}: ${ok ? 'Yes' : 'No'}`).join(' • ')
  });

  return results;
}

function probeIceCandidates(iceServers, timeoutMs = 3500) {
  return new Promise((resolve) => {
    const found = [];
    let settled = false;
    const pc = new RTCPeerConnection({ iceServers });
    const done = () => {
      if (settled) return;
      settled = true;
      try { pc.close(); } catch {}
      resolve(found);
    };

    const timer = setTimeout(done, timeoutMs);
    pc.onicecandidate = (e) => {
      if (!e.candidate) {
        clearTimeout(timer);
        done();
        return;
      }
      const match = e.candidate.candidate.match(/typ\s+(host|srflx|prflx|relay)/);
      if (match) {
        found.push({ type: match[1], candidate: e.candidate.candidate });
      }
    };

    pc.createDataChannel('diag');
    pc.createOffer()
      .then((offer) => pc.setLocalDescription(offer))
      .catch(() => {
        clearTimeout(timer);
        done();
      });
  });
}
