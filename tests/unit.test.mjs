import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  escapeHtml,
  sanitizeText,
  validateUsername,
  validateChannelName,
  generateChannelCode,
  hashChannelPasscode,
  formatDuration,
  RateLimiter,
  generateQrMatrix,
  renderQrSvg
} from '../js/utils.js';

import { setLanguage, t } from '../js/i18n.js';
import { shapeOpusSdp } from '../js/webrtc-manager.js';

test('escapeHtml prevents XSS injection', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(escapeHtml("O'Reilly & Co"), 'O&#39;Reilly &amp; Co');
});

test('sanitizeText strips control chars and truncates', () => {
  assert.equal(sanitizeText('  Hello\x00World\n  ', 8), 'HelloWor');
});

test('validateUsername enforces strict handle rules', () => {
  assert.equal(validateUsername('alpha_01').ok, true);
  assert.equal(validateUsername('@Bravo_99').value, 'bravo_99');
  assert.equal(validateUsername('ab').ok, false);
  assert.equal(validateUsername('bad name!').ok, false);
});

test('validateChannelName validates min/max length', () => {
  assert.equal(validateChannelName('A').ok, false);
  assert.equal(validateChannelName('CH-01 Emergency').ok, true);
});

test('generateChannelCode produces valid 6-char unambiguous codes', () => {
  const code = generateChannelCode(6);
  assert.equal(code.length, 6);
  assert.match(code, /^[A-Z2-9]{6}$/);
});

test('hashChannelPasscode is deterministic and salted by channelId', async () => {
  const h1 = await hashChannelPasscode('ch_1', 'secret123');
  const h2 = await hashChannelPasscode('ch_1', 'secret123');
  const h3 = await hashChannelPasscode('ch_2', 'secret123');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(h1.length, 64);
});

test('formatDuration formats mm:ss accurately', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(65000), '01:05');
  assert.equal(formatDuration(3600000), '60:00');
});

test('RateLimiter throttles rapid message bursts', () => {
  const rl = new RateLimiter(50, 2, 1000);
  assert.equal(rl.check().allowed, true);
  assert.equal(rl.check().allowed, false);
});

test('Pure-JS QR generator builds valid matrix with finder patterns and SVG', () => {
  const url = 'https://chaureroshan.github.io/Walkie-Talkie/?join=CH01';
  const matrix = generateQrMatrix(url);
  assert.ok(matrix.length >= 21);
  // Top-left 7x7 finder outer border must be dark (1)
  for (let i = 0; i < 7; i++) {
    assert.equal(matrix[0][i], 1);
    assert.equal(matrix[6][i], 1);
    assert.equal(matrix[i][0], 1);
    assert.equal(matrix[i][6], 1);
  }
  const svg = renderQrSvg(url, 180);
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.includes('width="180"'));
  assert.ok(svg.includes('<path d="M'));
});

test('i18n translates English, Hindi, Spanish and French with fallback', () => {
  setLanguage('en');
  assert.equal(t('nav_radio'), 'Radio');
  setLanguage('hi');
  assert.equal(t('nav_radio'), 'रेडियो');
  setLanguage('es');
  assert.equal(t('nav_channels'), 'Canales');
  setLanguage('fr');
  assert.equal(t('nav_settings'), 'Paramètres');
  setLanguage('unknown');
  assert.equal(t('nav_radio'), 'Radio');
});

test('shapeOpusSdp tunes Opus bitrate, DTX and FEC for low-bandwidth and HD modes', () => {
  const sampleSdp = [
    'v=0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111 0',
    'a=rtpmap:111 opus/48000/2',
    'a=fmtp:111 minptime=10;useinbandfec=1',
    ''
  ].join('\r\n');

  const low = shapeOpusSdp(sampleSdp, 'low');
  assert.ok(low.includes('maxaveragebitrate=16000'));
  assert.ok(low.includes('usedtx=1'));
  assert.ok(low.includes('useinbandfec=1'));

  const hd = shapeOpusSdp(sampleSdp, 'hd');
  assert.ok(hd.includes('maxaveragebitrate=64000'));
  assert.ok(hd.includes('usedtx=0'));
});

test('database.rules.json enforces strict security (no open root/wildcard access)', () => {
  const rulesPath = path.resolve('database.rules.json');
  const raw = fs.readFileSync(rulesPath, 'utf8');
  const parsed = JSON.parse(raw);

  assert.equal(parsed.rules['.read'], false);
  assert.equal(parsed.rules['.write'], false);
  assert.equal(parsed.rules.channels.$channelId.accessHash['.read'], false);
  assert.equal(parsed.rules.reports['.read'], false);

  // Ensure no unrestricted boolean true .read/.write exists anywhere in rules
  const walk = (node, trail = '') => {
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      if ((k === '.read' || k === '.write') && (v === true || v === 'true')) {
        assert.fail(`Unrestricted rule found at ${trail}.${k}`);
      }
      walk(v, `${trail}.${k}`);
    }
  };
  walk(parsed.rules, 'rules');

  // Verify floor control rule checks mute status and TTL cap
  const floorWrite = parsed.rules.channels.$channelId.floor['.write'];
  assert.ok(floorWrite.includes("muted').val() !== true"));
  assert.ok(floorWrite.includes('expiresAt').valueOf());
  assert.ok(floorWrite.includes('now + 65000'));
});
