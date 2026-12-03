/* ==========================================================================
   Walkie-Talkie Pro — Web Audio Synth Effects & Live Waveform Visualizer
   ========================================================================== */

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.ringTimer = null;
    this.waveformRaf = null;
    this.activeAnalyser = null;
    this.activeMode = 'idle'; // 'idle' | 'tx' | 'rx'
    this.canvas = null;
    this.levelFillEl = null;
    this.onLevelCallback = null;
    this.dataArray = null;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  unlock() {
    this.ensureContext();
  }

  playTone(freq, durationSec, type = 'sine', volume = 0.14, delaySec = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  playPttStart(style = 'roger') {
    if (style === 'off') return;
    if (style === 'roger') {
      this.playTone(880, 0.065, 'sine', 0.12, 0);
      this.playTone(1174, 0.08, 'sine', 0.12, 0.055);
    } else if (style === 'chirp') {
      this.playTone(1320, 0.045, 'triangle', 0.12, 0);
      this.playTone(1760, 0.055, 'triangle', 0.11, 0.045);
    } else if (style === 'click') {
      this.playTone(620, 0.03, 'square', 0.06, 0);
    }
  }

  playPttStop(style = 'roger') {
    if (style === 'off') return;
    if (style === 'roger') {
      // Iconic walkie-talkie roger-beep + subtle squelch tail
      this.playTone(1046, 0.06, 'sine', 0.11, 0);
      this.playTone(784, 0.085, 'sine', 0.11, 0.06);
      this.playSquelchBurst(0.055, 0.035, 0.12);
    } else if (style === 'chirp') {
      this.playTone(1480, 0.045, 'triangle', 0.1, 0);
      this.playTone(987, 0.065, 'triangle', 0.1, 0.045);
    } else if (style === 'click') {
      this.playTone(440, 0.03, 'square', 0.055, 0);
    }
  }

  playBusyTone() {
    this.playTone(340, 0.09, 'sawtooth', 0.08, 0);
    this.playTone(280, 0.11, 'sawtooth', 0.08, 0.11);
  }

  playNotification(style = 'chime') {
    if (style === 'off') return;
    if (style === 'chime') {
      this.playTone(659, 0.09, 'sine', 0.1, 0);
      this.playTone(880, 0.12, 'sine', 0.1, 0.08);
      this.playTone(1318, 0.16, 'sine', 0.08, 0.16);
    } else {
      this.playTone(960, 0.09, 'triangle', 0.1, 0);
    }
  }

  playSquelchBurst(durationSec = 0.06, volume = 0.03, delaySec = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const sampleCount = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1800;

    const gain = ctx.createGain();
    gain.gain.value = volume;

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(ctx.currentTime + delaySec);
  }

  startRingtone() {
    this.stopRingtone();
    const ring = () => {
      this.playTone(784, 0.14, 'sine', 0.13, 0);
      this.playTone(1046, 0.18, 'sine', 0.13, 0.15);
      this.playTone(784, 0.14, 'sine', 0.12, 0.42);
      this.playTone(1046, 0.18, 'sine', 0.12, 0.57);
    };
    ring();
    this.ringTimer = setInterval(ring, 2100);
  }

  stopRingtone() {
    if (this.ringTimer) {
      clearInterval(this.ringTimer);
      this.ringTimer = null;
    }
  }

  attachVisualizer(canvas, levelFillEl = null) {
    this.canvas = canvas;
    this.levelFillEl = levelFillEl;
    if (!this.waveformRaf) {
      this._renderLoop();
    }
  }

  setAnalyser(analyser, mode = 'idle') {
    this.activeAnalyser = analyser;
    this.activeMode = mode;
    if (analyser) {
      analyser.fftSize = 128;
      this.dataArray = new Uint8Array(analyser.frequencyBinCount);
    }
  }

  setLevelCallback(cb) {
    this.onLevelCallback = cb;
  }

  _renderLoop() {
    const draw = () => {
      this.waveformRaf = requestAnimationFrame(draw);
      if (!this.canvas) return;
      const ctx = this.canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const w = Math.floor(rect.width * dpr);
      const h = Math.floor(rect.height * dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }

      ctx.clearRect(0, 0, w, h);

      let rms = 0;
      const barCount = 32;
      const gap = 4 * dpr;
      const barWidth = Math.max(2 * dpr, (w - gap * (barCount - 1)) / barCount);

      if (this.activeAnalyser && this.dataArray && this.activeMode !== 'idle') {
        this.activeAnalyser.getByteFrequencyData(this.dataArray);
        let sum = 0;
        for (let i = 0; i < this.dataArray.length; i++) {
          const n = this.dataArray[i] / 255;
          sum += n * n;
        }
        rms = Math.sqrt(sum / this.dataArray.length);
      }

      if (this.levelFillEl) {
        const pct = Math.min(100, Math.round(rms * 165));
        this.levelFillEl.style.width = `${pct}%`;
      }
      if (this.onLevelCallback) {
        this.onLevelCallback(rms);
      }

      const style = getComputedStyle(document.documentElement);
      const color =
        this.activeMode === 'tx'
          ? style.getPropertyValue('--tx-color').trim() || '#ef4444'
          : this.activeMode === 'rx'
            ? style.getPropertyValue('--rx-color').trim() || '#10b981'
            : style.getPropertyValue('--border-strong').trim() || '#475569';

      const midY = h / 2;
      const now = performance.now() / 600;

      for (let i = 0; i < barCount; i++) {
        let amp = 0.08 + Math.sin(now + i * 0.45) * 0.03;
        if (this.activeAnalyser && this.dataArray && this.activeMode !== 'idle') {
          const bin = Math.min(this.dataArray.length - 1, Math.floor((i / barCount) * (this.dataArray.length * 0.7)));
          amp = Math.max(0.08, this.dataArray[bin] / 255);
        }
        const barH = Math.max(4 * dpr, amp * (h * 0.86));
        const x = i * (barWidth + gap);
        const y = midY - barH / 2;
        ctx.fillStyle = color;
        ctx.globalAlpha = this.activeMode === 'idle' ? 0.35 : 0.45 + amp * 0.55;
        ctx.beginPath();
        const r = Math.min(barWidth / 2, 3 * dpr);
        ctx.roundRect(x, y, barWidth, barH, r);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };
    this.waveformRaf = requestAnimationFrame(draw);
  }

  destroyVisualizer() {
    if (this.waveformRaf) {
      cancelAnimationFrame(this.waveformRaf);
      this.waveformRaf = null;
    }
  }
}

export const soundEngine = new SoundEngine();
