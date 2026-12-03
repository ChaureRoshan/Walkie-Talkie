import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();

function collectFiles(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, exts, out);
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(full);
  }
  return out;
}

console.log('1. Checking JS syntax across all modules...');
const jsFiles = collectFiles(ROOT, ['.js', '.mjs']);
for (const file of jsFiles) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
}
console.log(`   OK: ${jsFiles.length} JS/MJS files parsed with zero syntax errors.`);

console.log('2. Verifying all relative ES module imports resolve to real files...');
const importRegex = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
let importCount = 0;
for (const file of jsFiles) {
  const src = fs.readFileSync(file, 'utf8');
  let m;
  while ((m = importRegex.exec(src)) !== null) {
    const resolved = path.resolve(path.dirname(file), m[1]);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Broken import in ${path.relative(ROOT, file)}: ${m[1]}`);
    }
    importCount++;
  }
}
console.log(`   OK: ${importCount} relative imports verified.`);

console.log('3. Validating manifest.json, firebase.json, database.rules.json...');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
if (!manifest.name || !manifest.start_url || !Array.isArray(manifest.icons) || manifest.icons.length < 3) {
  throw new Error('manifest.json missing required PWA fields');
}
for (const icon of manifest.icons) {
  const iconPath = path.resolve(ROOT, icon.src);
  if (!fs.existsSync(iconPath)) throw new Error(`Missing manifest icon: ${icon.src}`);
}
JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8'));
console.log('   OK: JSON configs & PWA icons valid.');

console.log('4. Verifying zero hardcoded private TURN credentials...');
for (const file of jsFiles) {
  if (file.includes('tests/')) continue;
  const src = fs.readFileSync(file, 'utf8');
  if (/credential:\s*['"][^'"]{4,}['"]/.test(src)) {
    throw new Error(`Potential hardcoded TURN credential in ${file}`);
  }
}
console.log('   OK: No hardcoded TURN secrets found.');

console.log('5. Verifying static HTTP serving of app shell & all Service Worker precache paths...');
const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const shellMatch = swSrc.match(/APP_SHELL\s*=\s*\[([\s\S]*?)\]/);
if (!shellMatch) throw new Error('Could not parse APP_SHELL in sw.js');
const shellPaths = [...shellMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

const mime = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

const server = http.createServer((req, res) => {
  const cleanUrl = (req.url || '/').split('?')[0];
  let rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  res.writeHead(200, { 'Content-Type': mime[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();

try {
  const pathsToCheck = [...new Set([...shellPaths, './walkie-talkie.html', './assets/icons/icon-maskable-512.png'])];
  for (const p of pathsToCheck) {
    const urlPath = p.replace(/^\./, '');
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`);
    if (res.status !== 200) {
      throw new Error(`HTTP ${res.status} for ${p}`);
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0) {
      throw new Error(`Empty response for ${p}`);
    }
  }
  console.log(`   OK: All ${pathsToCheck.length} static app shell assets served with HTTP 200.`);
} finally {
  server.close();
}

console.log('\nALL STATIC & INTEGRITY CHECKS PASSED!');
