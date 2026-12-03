/* ==========================================================================
   Walkie-Talkie Pro — Production WebRTC Voice Mesh Engine
   Features:
   - Listen-only join + on-demand mic activation
   - Web Audio GainNode (mic sensitivity) + AnalyserNode (waveform & VAD)
   - Glare-free signaling with session IDs (prevents stale offer/ICE replay)
   - ICE candidate queuing before remoteDescription
   - Configurable TURN servers + ephemeral TURN endpoint support
   - SDP Opus bitrate / DTX / FEC tuning + Adaptive Bitrate via getStats()
   - Automatic ICE restart & reconnection with backoff
   - Input (mic) & Output (setSinkId) hot-switching
   - Strict cleanup of PeerConnections, media tracks & RTDB listeners
   ========================================================================== */

import { DEFAULT_STUN_SERVERS, AUDIO_PROFILES } from './config.js';
import { firebaseService } from './firebase-service.js';
import { storage } from './storage.js';
import { soundEngine } from './sound-engine.js';
import { generateId } from './utils.js';

/**
 * Tune Opus fmtp line in SDP for reliable low-latency / low-bandwidth voice.
 */
export function shapeOpusSdp(sdp, profileId = 'standard') {
  const profile = AUDIO_PROFILES[profileId] || AUDIO_PROFILES.standard;
  if (!sdp || typeof sdp !== 'string') return sdp;

  const lines = sdp.split('\r\n');
  let opusPayload = null;
  for (const line of lines) {
    const match = line.match(/^a=rtpmap:(\d+)\s+opus\/48000/i);
    if (match) {
      opusPayload = match[1];
      break;
    }
  }
  if (!opusPayload) return sdp;

  const params = [
    `maxaveragebitrate=${profile.bitrate}`,
    `usedtx=${profile.dtx}`,
    `useinbandfec=${profile.fec}`,
    `stereo=${profile.stereo}`,
    `minptime=10`
  ].join(';');

  let updated = false;
  const out = lines.map((line) => {
    if (line.startsWith(`a=fmtp:${opusPayload} `)) {
      updated = true;
      const existing = line.slice(`a=fmtp:${opusPayload} `.length);
      const cleaned = existing
        .replace(/maxaveragebitrate=\d+;?/g, '')
        .replace(/usedtx=\d+;?/g, '')
        .replace(/useinbandfec=\d+;?/g, '')
        .replace(/stereo=\d+;?/g, '')
        .replace(/;;+/g, ';')
        .replace(/^;|;$/g, '');
      return `a=fmtp:${opusPayload} ${cleaned ? `${cleaned};` : ''}${params}`;
    }
    return line;
  });

  if (!updated) {
    const idx = out.findIndex((l) => l.startsWith(`a=rtpmap:${opusPayload} `));
    if (idx !== -1) {
      out.splice(idx + 1, 0, `a=fmtp:${opusPayload} ${params}`);
    }
  }
  return out.join('\r\n');
}

export class WebRTCManager {
  constructor() {
    this.channelId = null;
    this.sessionId = null;
    this.rawMicStream = null;
    this.outboundStream = null;
    this.audioCtx = null;
    this.micSource = null;
    this.micGainNode = null;
    this.localAnalyser = null;
    this.remoteAnalysers = new Map();
    this.micDestination = null;

    this.peers = new Map(); // remoteUid -> PeerEntry
    this.remoteAudioEls = new Map(); // remoteUid -> HTMLAudioElement
    this.micReady = false;
    this.micPermissionState = 'prompt'; // 'prompt' | 'granted' | 'denied' | 'unsupported'
    this.transmitting = false;
    this.speakerMuted = false;

    this.cachedIceServers = [...DEFAULT_STUN_SERVERS];
    this.statsTimer = null;
    this.vadTimer = null;
    this.vadSpeaking = false;
    this.vadSilenceFrames = 0;

    this.stats = {
      rttMs: null,
      packetLossPct: 0,
      bitrateKbps: 0,
      qualityScore: 4, // 1..4
      connectedPeers: 0
    };

    this.callbacks = {
      onStats: null,
      onMicState: null,
      onPeerCount: null,
      onVadChange: null,
      onWarning: null
    };
  }

  setCallbacks(cbs) {
    this.callbacks = { ...this.callbacks, ...cbs };
  }

  async resolveIceServers() {
    const servers = [...DEFAULT_STUN_SERVERS];
    const turn = storage.get('turnConfig');

    if (turn?.enabled) {
      if (turn.credentialEndpoint) {
        try {
          const res = await fetch(turn.credentialEndpoint, { method: 'GET', mode: 'cors' });
          if (res.ok) {
            const data = await res.json();
            const list = Array.isArray(data) ? data : data.iceServers;
            if (Array.isArray(list)) {
              servers.push(...list);
            }
          }
        } catch (err) {
          console.warn('[WebRTC] Ephemeral TURN endpoint fetch failed:', err.message);
        }
      } else if (turn.urls) {
        const urlList = turn.urls
          .split(',')
          .map((u) => u.trim())
          .filter(Boolean);
        if (urlList.length) {
          const entry = { urls: urlList.length === 1 ? urlList[0] : urlList };
          if (turn.username) entry.username = turn.username;
          if (turn.credential) entry.credential = turn.credential;
          servers.push(entry);
        }
      }
    }

    this.cachedIceServers = servers;
    return servers;
  }

  async initMicrophone(forceRestart = false) {
    if (this.micReady && this.outboundStream && !forceRestart) {
      return { ok: true };
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.micPermissionState = 'unsupported';
      this._emitMicState();
      return {
        ok: false,
        error: 'Microphone requires HTTPS or localhost.'
      };
    }

    const prefs = storage.get();
    const audioConstraints = {
      echoCancellation: Boolean(prefs.echoCancellation),
      noiseSuppression: Boolean(prefs.noiseSuppression),
      autoGainControl: Boolean(prefs.autoGainControl),
      channelCount: 1
    };
    if (prefs.inputDeviceId) {
      audioConstraints.deviceId = { ideal: prefs.inputDeviceId };
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: false
      });

      // Clean up previous mic pipeline if re-initializing
      this._stopMicStreamOnly();
      this.rawMicStream = stream;

      const ctx = soundEngine.ensureContext();
      this.audioCtx = ctx;

      if (ctx) {
        this.micSource = ctx.createMediaStreamSource(stream);
        this.micGainNode = ctx.createGain();
        this.micGainNode.gain.value = Number(prefs.micGain ?? 1.0);
        this.localAnalyser = ctx.createAnalyser();
        this.localAnalyser.fftSize = 128;
        this.micDestination = ctx.createMediaStreamDestination();

        this.micSource.connect(this.micGainNode);
        this.micGainNode.connect(this.localAnalyser);
        this.micGainNode.connect(this.micDestination);

        this.outboundStream = this.micDestination.stream;
      } else {
        this.outboundStream = stream;
      }

      this.micReady = true;
      this.micPermissionState = 'granted';
      this.setTransmitting(this.transmitting);

      // Hot-swap audio track on all existing peer connections!
      const newTrack = this.outboundStream.getAudioTracks()[0];
      if (newTrack) {
        for (const entry of this.peers.values()) {
          const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'audio' || !s.track);
          if (sender) {
            sender.replaceTrack(newTrack).catch(() => {});
          } else {
            try {
              entry.pc.addTrack(newTrack, this.outboundStream);
            } catch {
              // Ignore if renegotiation needed
            }
          }
        }
      }

      this._startVadMonitor();
      this._emitMicState();
      return { ok: true };
    } catch (err) {
      this.micReady = false;
      this.micPermissionState =
        err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError'
          ? 'denied'
          : 'error';
      this._emitMicState();
      return {
        ok: false,
        error:
          this.micPermissionState === 'denied'
            ? 'Microphone permission denied. Enable mic access in your browser site settings.'
            : err.message || 'Could not access microphone.'
      };
    }
  }

  setMicGain(gainValue) {
    const val = Math.max(0.2, Math.min(2.5, Number(gainValue) || 1.0));
    if (this.micGainNode) {
      this.micGainNode.gain.value = val;
    }
  }

  setTransmitting(active) {
    this.transmitting = Boolean(active);
    if (this.outboundStream) {
      this.outboundStream.getAudioTracks().forEach((t) => {
        t.enabled = this.transmitting;
      });
    }
    if (this.rawMicStream) {
      this.rawMicStream.getAudioTracks().forEach((t) => {
        // Keep raw track alive while VAD is enabled so analyser can detect voice
        t.enabled = this.transmitting || Boolean(storage.get('vadEnabled'));
      });
    }
    if (this.transmitting && this.localAnalyser) {
      soundEngine.setAnalyser(this.localAnalyser, 'tx');
    } else if (!this.transmitting) {
      soundEngine.setAnalyser(this._firstActiveRemoteAnalyser(), this._hasRemoteAudio() ? 'rx' : 'idle');
    }
  }

  setVolume(vol) {
    const safeVol = this.speakerMuted ? 0 : Math.max(0, Math.min(1, Number(vol)));
    for (const audio of this.remoteAudioEls.values()) {
      audio.volume = safeVol;
    }
  }

  setSpeakerMuted(muted) {
    this.speakerMuted = Boolean(muted);
    const vol = this.speakerMuted ? 0 : Number(storage.get('volume') ?? 0.95);
    for (const audio of this.remoteAudioEls.values()) {
      audio.muted = this.speakerMuted;
      audio.volume = vol;
    }
  }

  async setOutputDevice(deviceId) {
    const results = [];
    for (const audio of this.remoteAudioEls.values()) {
      if (typeof audio.setSinkId === 'function') {
        try {
          await audio.setSinkId(deviceId || '');
          results.push(true);
        } catch {
          results.push(false);
        }
      }
    }
    return results.every(Boolean);
  }

  unlockRemoteAudioPlayback() {
    soundEngine.unlock();
    for (const audio of this.remoteAudioEls.values()) {
      audio.play().catch(() => {});
    }
  }

  async joinChannelSession(channelId) {
    this.leaveChannelSession();
    this.channelId = channelId;
    this.sessionId = generateId('sess');
    await this.resolveIceServers();
    this._startStatsPolling();
  }

  leaveChannelSession() {
    this._stopStatsPolling();
    const myUid = firebaseService.user?.uid;

    for (const remoteUid of [...this.peers.keys()]) {
      this.removePeer(remoteUid);
    }

    if (this.channelId && myUid && firebaseService.db) {
      firebaseService.db.ref(`channels/${this.channelId}/signals/${myUid}`).remove().catch(() => {});
    }

    this.channelId = null;
    this.sessionId = null;
    this.stats = { rttMs: null, packetLossPct: 0, bitrateKbps: 0, qualityScore: 4, connectedPeers: 0 };
    if (this.callbacks.onPeerCount) this.callbacks.onPeerCount(0);
  }

  /**
   * Synchronize active peer mesh with the online channel member list.
   */
  syncPeers(onlineMemberUids) {
    const myUid = firebaseService.user?.uid;
    if (!this.channelId || !myUid) return;

    const targetSet = new Set(onlineMemberUids.filter((uid) => uid && uid !== myUid));

    // Remove peers that left the channel
    for (const existingUid of [...this.peers.keys()]) {
      if (!targetSet.has(existingUid)) {
        this.removePeer(existingUid);
      }
    }

    // Create connections for new online members
    for (const remoteUid of targetSet) {
      if (!this.peers.has(remoteUid)) {
        this._createPeer(remoteUid);
      }
    }
  }

  _signalOutRef(remoteUid) {
    const myUid = firebaseService.user.uid;
    return firebaseService.db.ref(`channels/${this.channelId}/signals/${remoteUid}/${myUid}`);
  }

  _signalInRef(remoteUid) {
    const myUid = firebaseService.user.uid;
    return firebaseService.db.ref(`channels/${this.channelId}/signals/${myUid}/${remoteUid}`);
  }

  _createPeer(remoteUid) {
    const myUid = firebaseService.user?.uid;
    if (!myUid || !this.channelId || this.peers.has(remoteUid)) return;

    const isInitiator = myUid < remoteUid;
    const pc = new RTCPeerConnection({
      iceServers: this.cachedIceServers,
      iceCandidatePoolSize: 2
    });

    const outRef = this._signalOutRef(remoteUid);
    const inRef = this._signalInRef(remoteUid);
    outRef.onDisconnect().remove().catch(() => {});

    const entry = {
      remoteUid,
      pc,
      outRef,
      inRef,
      isInitiator,
      remoteSessionId: null,
      processedOfferKey: null,
      processedAnswerKey: null,
      addedCandidateKeys: new Set(),
      pendingCandidates: [],
      reconnectAttempts: 0,
      reconnectTimer: null,
      audioTransceiver: null
    };
    this.peers.set(remoteUid, entry);

    // Attach local audio track OR receive-only transceiver (listen-only mode!)
    if (this.outboundStream && this.outboundStream.getAudioTracks().length > 0) {
      const track = this.outboundStream.getAudioTracks()[0];
      pc.addTrack(track, this.outboundStream);
    } else {
      entry.audioTransceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
    }

    pc.ontrack = (event) => {
      const stream = event.streams?.[0] || new MediaStream([event.track]);
      this._attachRemoteStream(remoteUid, stream);
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && this.channelId) {
        outRef.child('candidates').push({
          sessionId: this.sessionId,
          candidate: event.candidate.toJSON()
        }).catch(() => {});
      }
    };

    pc.onconnectionstatechange = () => {
      this._updatePeerCount();
      const state = pc.connectionState;
      if (state === 'connected') {
        entry.reconnectAttempts = 0;
        this._applyBitrateToPeer(pc, storage.get('audioQuality'));
      } else if (state === 'disconnected' || state === 'failed') {
        this._scheduleReconnect(remoteUid);
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        this._scheduleReconnect(remoteUid);
      }
    };

    // Listen to inbound signals from this peer
    const handleSignal = async (snap) => {
      const data = snap.val();
      if (!data || !this.peers.has(remoteUid)) return;

      // Reset per-peer candidate cache if remote peer restarted session
      if (data.sessionId && data.sessionId !== entry.remoteSessionId) {
        entry.remoteSessionId = data.sessionId;
        entry.addedCandidateKeys.clear();
        entry.pendingCandidates = [];
      }

      try {
        if (data.offer && data.offer.key !== entry.processedOfferKey) {
          entry.processedOfferKey = data.offer.key;
          if (pc.signalingState !== 'stable') {
            await Promise.all([
              pc.setLocalDescription({ type: 'rollback' }).catch(() => {}),
              pc.setRemoteDescription(new RTCSessionDescription(data.offer))
            ]);
          } else {
            await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
          }
          await this._flushPendingCandidates(entry);

          const answer = await pc.createAnswer();
          const shapedSdp = shapeOpusSdp(answer.sdp, storage.get('audioQuality'));
          await pc.setLocalDescription({ type: answer.type, sdp: shapedSdp });
          await outRef.update({
            sessionId: this.sessionId,
            answer: {
              type: answer.type,
              sdp: shapedSdp,
              key: generateId('ans')
            },
            updatedAt: Date.now()
          });
        }

        if (
          data.answer &&
          data.answer.key !== entry.processedAnswerKey &&
          pc.signalingState === 'have-local-offer'
        ) {
          entry.processedAnswerKey = data.answer.key;
          await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
          await this._flushPendingCandidates(entry);
        }

        if (data.candidates) {
          for (const [key, payload] of Object.entries(data.candidates)) {
            if (entry.addedCandidateKeys.has(key)) continue;
            entry.addedCandidateKeys.add(key);
            const candidateInit = payload?.candidate || payload;
            if (!candidateInit) continue;

            if (pc.remoteDescription && pc.remoteDescription.type) {
              await pc.addIceCandidate(new RTCIceCandidate(candidateInit)).catch(() => {});
            } else {
              entry.pendingCandidates.push(candidateInit);
            }
          }
        }
      } catch (err) {
        console.warn(`[WebRTC] Signaling warning (${remoteUid}):`, err.message);
      }
    };

    inRef.on('value', handleSignal);
    entry.signalHandler = handleSignal;

    if (isInitiator) {
      this._createOffer(entry, false);
    }
  }

  async _createOffer(entry, iceRestart = false) {
    try {
      const offer = await entry.pc.createOffer({ iceRestart });
      const shapedSdp = shapeOpusSdp(offer.sdp, storage.get('audioQuality'));
      await entry.pc.setLocalDescription({ type: offer.type, sdp: shapedSdp });
      await entry.outRef.set({
        sessionId: this.sessionId,
        offer: {
          type: offer.type,
          sdp: shapedSdp,
          key: generateId('off')
        },
        updatedAt: Date.now()
      });
    } catch (err) {
      console.warn(`[WebRTC] Offer error (${entry.remoteUid}):`, err.message);
    }
  }

  async _flushPendingCandidates(entry) {
    while (entry.pendingCandidates.length > 0) {
      const cand = entry.pendingCandidates.shift();
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore late/stale candidate
      }
    }
  }

  _scheduleReconnect(remoteUid) {
    const entry = this.peers.get(remoteUid);
    if (!entry || entry.reconnectTimer) return;
    if (entry.reconnectAttempts >= 4) {
      // Full peer rebuild after repeated ICE failures
      this.removePeer(remoteUid);
      setTimeout(() => {
        if (this.channelId) this._createPeer(remoteUid);
      }, 2500);
      return;
    }

    entry.reconnectAttempts++;
    const delay = Math.min(8000, 1000 * Math.pow(2, entry.reconnectAttempts - 1));
    entry.reconnectTimer = setTimeout(() => {
      entry.reconnectTimer = null;
      if (!this.peers.has(remoteUid)) return;
      if (entry.pc.connectionState === 'connected') return;
      if (entry.isInitiator) {
        this._createOffer(entry, true);
      } else if (typeof entry.pc.restartIce === 'function') {
        entry.pc.restartIce();
      }
    }, delay);
  }

  removePeer(remoteUid) {
    const entry = this.peers.get(remoteUid);
    if (!entry) return;
    if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
    try {
      entry.inRef.off('value', entry.signalHandler);
      entry.outRef.remove().catch(() => {});
      entry.pc.close();
    } catch {
      // Ignore cleanup errors
    }
    this.peers.delete(remoteUid);

    const audio = this.remoteAudioEls.get(remoteUid);
    if (audio) {
      audio.srcObject = null;
      audio.remove();
      this.remoteAudioEls.delete(remoteUid);
    }
    this.remoteAnalysers.delete(remoteUid);
    this._updatePeerCount();
  }

  _attachRemoteStream(remoteUid, stream) {
    let audio = this.remoteAudioEls.get(remoteUid);
    if (!audio) {
      audio = document.createElement('audio');
      audio.autoplay = true;
      audio.playsInline = true;
      audio.dataset.peer = remoteUid;
      audio.style.display = 'none';
      document.body.appendChild(audio);
      this.remoteAudioEls.set(remoteUid, audio);
    }

    audio.srcObject = stream;
    audio.muted = this.speakerMuted;
    audio.volume = this.speakerMuted ? 0 : Number(storage.get('volume') ?? 0.95);

    const sinkId = storage.get('outputDeviceId');
    if (sinkId && typeof audio.setSinkId === 'function') {
      audio.setSinkId(sinkId).catch(() => {});
    }

    audio.play().catch(() => {
      if (this.callbacks.onWarning) {
        this.callbacks.onWarning('Tap anywhere on screen to enable remote audio playback.');
      }
    });

    // Attach remote Web Audio analyser so incoming speech animates the live waveform!
    const ctx = soundEngine.ensureContext();
    if (ctx && !this.remoteAnalysers.has(remoteUid)) {
      try {
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        src.connect(analyser);
        this.remoteAnalysers.set(remoteUid, analyser);
        if (!this.transmitting) {
          soundEngine.setAnalyser(analyser, 'rx');
        }
      } catch {
        // Some browsers restrict MediaStreamSource on muted remote streams
      }
    }
  }

  _firstActiveRemoteAnalyser() {
    for (const analyser of this.remoteAnalysers.values()) {
      return analyser;
    }
    return null;
  }

  _hasRemoteAudio() {
    return this.remoteAnalysers.size > 0;
  }

  setReceivingMode(isReceiving) {
    if (this.transmitting) return;
    if (isReceiving) {
      soundEngine.setAnalyser(this._firstActiveRemoteAnalyser(), 'rx');
    } else {
      soundEngine.setAnalyser(null, 'idle');
    }
  }

  async _applyBitrateToPeer(pc, profileId) {
    const profile = AUDIO_PROFILES[profileId] || AUDIO_PROFILES.standard;
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind !== 'audio') continue;
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = profile.bitrate;
        await sender.setParameters(params);
      } catch {
        // Not all browsers allow modifying audio encoding parameters
      }
    }
  }

  async applyAudioQuality(profileId) {
    for (const entry of this.peers.values()) {
      await this._applyBitrateToPeer(entry.pc, profileId);
    }
  }

  _startStatsPolling() {
    this._stopStatsPolling();
    this.statsTimer = setInterval(async () => {
      let rttSum = 0;
      let rttCount = 0;
      let lost = 0;
      let received = 0;
      let connected = 0;

      for (const entry of this.peers.values()) {
        if (entry.pc.connectionState === 'connected') connected++;
        try {
          const report = await entry.pc.getStats();
          report.forEach((stat) => {
            if (stat.type === 'candidate-pair' && stat.state === 'succeeded' && typeof stat.currentRoundTripTime === 'number') {
              rttSum += stat.currentRoundTripTime * 1000;
              rttCount++;
            }
            if (stat.type === 'inbound-rtp' && stat.kind === 'audio') {
              lost += stat.packetsLost || 0;
              received += stat.packetsReceived || 0;
            }
          });
        } catch {
          // Ignore closed peer stats
        }
      }

      const avgRtt = rttCount > 0 ? Math.round(rttSum / rttCount) : null;
      const lossPct = received + lost > 0 ? Math.min(100, Math.round((lost / (received + lost)) * 100)) : 0;

      let quality = 4;
      if (!firebaseService.connected) quality = 0;
      else if (avgRtt !== null) {
        if (avgRtt > 350 || lossPct > 8) quality = 1;
        else if (avgRtt > 180 || lossPct > 3) quality = 2;
        else if (avgRtt > 90 || lossPct > 1) quality = 3;
      }

      // Adaptive bitrate adjustment when user selects 'auto'
      if (storage.get('audioQuality') === 'auto' && connected > 0) {
        const target = quality <= 1 ? 'low' : quality === 2 ? 'standard' : 'hd';
        this.applyAudioQuality(target);
      }

      this.stats = {
        rttMs: avgRtt,
        packetLossPct: lossPct,
        qualityScore: quality,
        connectedPeers: connected
      };

      if (this.callbacks.onStats) this.callbacks.onStats(this.stats);
    }, 4000);
  }

  _stopStatsPolling() {
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  _startVadMonitor() {
    if (this.vadTimer) clearInterval(this.vadTimer);
    if (!this.localAnalyser) return;
    const buf = new Uint8Array(this.localAnalyser.frequencyBinCount);

    this.vadTimer = setInterval(() => {
      if (!storage.get('vadEnabled') || !this.micReady) {
        if (this.vadSpeaking) {
          this.vadSpeaking = false;
          if (this.callbacks.onVadChange) this.callbacks.onVadChange(false);
        }
        return;
      }

      // Ensure raw mic track stays enabled for VAD sensing
      if (this.rawMicStream) {
        this.rawMicStream.getAudioTracks().forEach((t) => { t.enabled = true; });
      }

      this.localAnalyser.getByteFrequencyData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const n = buf[i] / 255;
        sum += n * n;
      }
      const rms = Math.sqrt(sum / buf.length);
      const threshold = Number(storage.get('vadThreshold') ?? 0.14);

      if (rms >= threshold) {
        this.vadSilenceFrames = 0;
        if (!this.vadSpeaking) {
          this.vadSpeaking = true;
          if (this.callbacks.onVadChange) this.callbacks.onVadChange(true);
        }
      } else if (this.vadSpeaking) {
        this.vadSilenceFrames++;
        if (this.vadSilenceFrames >= 8) { // ~800ms hangover to avoid chopping ends of sentences
          this.vadSpeaking = false;
          if (this.callbacks.onVadChange) this.callbacks.onVadChange(false);
        }
      }
    }, 100);
  }

  _updatePeerCount() {
    let count = 0;
    for (const entry of this.peers.values()) {
      if (entry.pc.connectionState === 'connected') count++;
    }
    this.stats.connectedPeers = count;
    if (this.callbacks.onPeerCount) this.callbacks.onPeerCount(count);
  }

  _emitMicState() {
    if (this.callbacks.onMicState) {
      this.callbacks.onMicState({
        ready: this.micReady,
        permission: this.micPermissionState
      });
    }
  }

  _stopMicStreamOnly() {
    if (this.rawMicStream) {
      this.rawMicStream.getTracks().forEach((t) => t.stop());
      this.rawMicStream = null;
    }
    this.micSource = null;
    this.micGainNode = null;
    this.micDestination = null;
    this.outboundStream = null;
  }

  async listAudioDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return { inputs: [], outputs: [], sinkIdSupported: false };
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'audioinput');
    const outputs = devices.filter((d) => d.kind === 'audiooutput');
    const sinkIdSupported = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
    return { inputs, outputs, sinkIdSupported };
  }

  destroy() {
    this.leaveChannelSession();
    if (this.vadTimer) clearInterval(this.vadTimer);
    this._stopMicStreamOnly();
    this.micReady = false;
  }
}

export const webrtcManager = new WebRTCManager();
