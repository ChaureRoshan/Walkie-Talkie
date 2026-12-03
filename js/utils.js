/* ==========================================================================
   Walkie-Talkie Pro — Core Utilities, Validation, Crypto & Pure-JS QR SVG
   ========================================================================== */

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeText(str, maxLen = 200) {
  return String(str || '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function validateUsername(raw) {
  const cleaned = String(raw || '').trim().toLowerCase().replace(/^@/, '');
  if (!/^[a-z0-9_]{3,24}$/.test(cleaned)) {
    return {
      ok: false,
      value: cleaned,
      error: 'Username must be 3–24 characters using letters, numbers, or underscores.'
    };
  }
  return { ok: true, value: cleaned };
}

export function validateChannelName(raw) {
  const cleaned = sanitizeText(raw, 60);
  if (cleaned.length < 2) {
    return { ok: false, value: cleaned, error: 'Channel name must be at least 2 characters.' };
  }
  return { ok: true, value: cleaned };
}

export function generateChannelCode(len = 6) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(len);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < len; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < len; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function generateId(prefix = 'id') {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export async function sha256Hex(message) {
  const data = new TextEncoder().encode(String(message));
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic FNV-1a 256-bit expansion only for non-secure test contexts
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < data.length; i++) {
    h1 ^= data[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= data[i] + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0').repeat(4) +
    (h2 >>> 0).toString(16).padStart(8, '0').repeat(4);
}

export async function hashChannelPasscode(channelId, passcode) {
  return sha256Hex(`wt-room-v2:${channelId}:${String(passcode || '')}`);
}

export function getInitials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatRelativeTime(ts) {
  if (!ts) return 'Never';
  const diff = Date.now() - ts;
  if (diff < 15000) return 'Just now';
  if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatClockTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function vibrate(pattern = 18, enabled = true) {
  if (!enabled) return;
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore unsupported environments
    }
  }
}

export async function copyToClipboard(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  return ok;
}

export function buildInviteLink(code) {
  const url = new URL(window.location.href);
  url.hash = '';
  url.search = `?join=${encodeURIComponent(code)}`;
  return url.toString();
}

/**
 * Simple client-side rate limiter to prevent spam bursts.
 */
export class RateLimiter {
  constructor(minIntervalMs = 1500, maxBurst = 5, windowMs = 15000) {
    this.minIntervalMs = minIntervalMs;
    this.maxBurst = maxBurst;
    this.windowMs = windowMs;
    this.timestamps = [];
  }

  check() {
    const now = Date.now();
    this.timestamps = this.timestamps.filter((t) => now - t < this.windowMs);
    const last = this.timestamps[this.timestamps.length - 1] || 0;
    if (now - last < this.minIntervalMs) {
      return { allowed: false, waitMs: this.minIntervalMs - (now - last) };
    }
    if (this.timestamps.length >= this.maxBurst) {
      return { allowed: false, waitMs: this.windowMs - (now - this.timestamps[0]) };
    }
    this.timestamps.push(now);
    return { allowed: true, waitMs: 0 };
  }
}

/**
 * Compress an uploaded image File into a lightweight square data URL (<= 160x160 JPEG)
 * so user profile pictures work reliably inside Firebase RTDB without paid Storage.
 */
export function compressAvatarFile(file, size = 144, quality = 0.78) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file.'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      reject(new Error('Image must be under 5 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image data.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ==========================================================================
   Pure-JS Standards-Compliant QR Code Encoder (Byte Mode, Error Correction L)
   Supports Versions 1..6 (up to 134 UTF-8 bytes — plenty for invite URLs!)
   ========================================================================== */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, eccCount) {
  const gen = rsGeneratorPoly(eccCount);
  const res = new Uint8Array(eccCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[eccCount - 1] = 0;
    for (let j = 0; j < eccCount; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

// Version specs for EC Level L: [version, size, totalDataCodewords, eccPerBlock, blocks, alignPositions]
const QR_SPECS_L = [
  [1, 21, 19, 7, 1, []],
  [2, 25, 34, 10, 1, [6, 18]],
  [3, 29, 55, 15, 1, [6, 22]],
  [4, 33, 80, 20, 1, [6, 26]],
  [5, 37, 108, 26, 1, [6, 30]],
  [6, 41, 136, 18, 2, [6, 34]],
  [7, 45, 156, 20, 2, [6, 22, 38]]
];

export function generateQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  const spec = QR_SPECS_L.find((s) => bytes.length + 2 <= s[2]);
  if (!spec) {
    throw new Error('QR payload too long');
  }
  const [, size, dataCap, eccPerBlock, numBlocks, alignPos] = spec;

  // Build data bitstream: Byte mode (0100), 8-bit length, payload, terminator, padding
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const capBits = dataCap * 8;
  for (let i = 0; i < 4 && bits.length < capBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (bits.length < capBits) {
    pushBits(padBytes[padIdx % 2], 8);
    padIdx++;
  }

  const dataWords = new Uint8Array(dataCap);
  for (let i = 0; i < dataCap; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
    dataWords[i] = v;
  }

  // Split into blocks & interleave
  const blockLen = Math.floor(dataCap / numBlocks);
  const dataBlocks = [];
  const eccBlocks = [];
  for (let b = 0; b < numBlocks; b++) {
    const slice = dataWords.slice(b * blockLen, (b + 1) * blockLen);
    dataBlocks.push(slice);
    eccBlocks.push(rsComputeEcc(slice, eccPerBlock));
  }

  const codewords = [];
  for (let i = 0; i < blockLen; i++) {
    for (let b = 0; b < numBlocks; b++) codewords.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < eccPerBlock; i++) {
    for (let b = 0; b < numBlocks; b++) codewords.push(eccBlocks[b][i]);
  }

  // Matrix: -1 = empty, 0 = white, 1 = black; reserved[][] marks function modules
  const modules = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = val ? 1 : 0;
      reserved[r][c] = 1;
    }
  };

  // Finder patterns + separators
  const drawFinder = (tr, tc) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setFunc(tr + r, tc + c, inOuter && (onBorder || inCore));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (const r of alignPos) {
    for (const c of alignPos) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunc(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Dark module & reserve format info areas
  setFunc(size - 8, 8, 1);
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) setFunc(8, i, 0);
    if (!reserved[i][8]) setFunc(i, 8, 0);
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, 0);
    setFunc(size - 1 - i, 8, 0);
  }

  // Version 7 version info bits (0x07C94)
  if (size === 45) {
    const vBits = 0x07c94;
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >>> i) & 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setFunc(r, c, bit);
      setFunc(c, r, bit);
    }
  }

  // Place data bits zig-zag with mask 0 ((r + c) % 2 === 0)
  const maskId = 0;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = (((size - 1 - right) >> 1) & 1) === 0;
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (reserved[r][c]) continue;
        let bit = 0;
        if (bitIndex < totalBits) {
          bit = (codewords[bitIndex >> 3] >>> (7 - (bitIndex & 7))) & 1;
          bitIndex++;
        }
        const maskBit = ((r + c) % 2 === 0) ? 1 : 0;
        modules[r][c] = bit ^ maskBit;
      }
    }
  }

  // Write format info for EC Level L (01) + Mask 0 (000) => 5-bit data = 01000
  // Precomputed BCH(15,5) XOR 0x5412 for L + Mask 0 = 0x77C4
  const fmt = (0x77c4 & 0x7fff);
  for (let i = 0; i <= 5; i++) modules[8][i] = (fmt >>> (14 - i)) & 1;
  modules[8][7] = (fmt >>> 8) & 1;
  modules[8][8] = (fmt >>> 7) & 1;
  modules[7][8] = (fmt >>> 6) & 1;
  for (let i = 0; i <= 5; i++) modules[5 - i][8] = (fmt >>> (5 - i)) & 1;

  for (let i = 0; i < 8; i++) modules[8][size - 1 - i] = (fmt >>> i) & 1;
  for (let i = 0; i < 7; i++) modules[size - 7 + i][8] = (fmt >>> (14 - i)) & 1;
  // Suppress unused variable lint
  void maskId;

  return modules;
}

export function renderQrSvg(text, pixelSize = 196) {
  const matrix = generateQrMatrix(text);
  const n = matrix.length;
  const quiet = 3;
  const total = n + quiet * 2;
  let paths = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c] === 1) {
        paths += `M${c + quiet},${r + quiet}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pixelSize}" height="${pixelSize}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="Channel Invite QR Code"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths}" fill="#0f172a"/></svg>`;
}
