import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { signOtaCanonicalPayload, verifyOtaBundleSignature } from '../server/services/otaSigning.ts';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      out[key] = val;
    }
  }
  return out;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildDeterministicZip(entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of sorted) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
    const rawData = entry.data;
    const compressed = zlib.deflateRawSync(rawData, { level: 9 });
    const useStored = compressed.length >= rawData.length;
    const payload = useStored ? rawData : compressed;
    const method = useStored ? 0 : 8;
    const crc = crc32(rawData);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5421, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localChunks.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

function collectDistFiles(dir, prefix = '') {
  const results = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, item.name);
    const rel = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) {
      results.push(...collectDistFiles(abs, rel));
    } else {
      // Omit PWA service worker files from native Android OTA zip bundles
      if (/^(sw\.js|workbox-.*\.js|firebase-messaging-sw\.js)$/i.test(item.name)) {
        continue;
      }
      results.push({ name: rel, data: fs.readFileSync(abs) });
    }
  }
  return results;
}

const args = parseArgs(process.argv.slice(2));
const channel = args.channel === 'production' ? 'production' : 'staging';
const version = args.version || '1.0.0-ota.1';
const versionCode = Number.parseInt(args.code || '2', 10);
const minNative = Number.parseInt(args['min-native'] || '1', 10);
const maxNative = args['max-native'] ? Number.parseInt(args['max-native'], 10) : null;
const apiBaseUrl = args['api-base-url'] || '';
const skipBuild = args['skip-build'] === 'true';

const privKeyPath =
  args.key ||
  path.join(process.env.USERPROFILE || 'C:\\Users\\parth', 'Attendify-Signing-Backup', 'ota-signing-private.pem');

if (!fs.existsSync(privKeyPath)) {
  console.error('Private OTA signing key not found at:', privKeyPath);
  process.exit(1);
}

if (!skipBuild) {
  const env = { ...process.env };
  if (apiBaseUrl) {
    env.VITE_API_BASE_URL = apiBaseUrl;
  } else {
    delete env.VITE_API_BASE_URL;
  }
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'build'], {
    stdio: 'inherit',
    env,
    shell: process.platform === 'win32',
  });
}

const distDir = path.resolve('dist');
if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('dist/index.html not found. Run build first.');
  process.exit(1);
}

const entries = collectDistFiles(distDir);
const outDir = path.resolve('dist-ota');
fs.mkdirSync(outDir, { recursive: true });

const manifestMeta = {
  channel,
  bundleVersion: version,
  bundleVersionCode: versionCode,
  minNativeVersionCode: minNative,
  maxNativeVersionCode: maxNative,
  requiredPlugins: ['App', 'Browser', 'Geolocation', 'PushNotifications', 'BarcodeScanner', 'AttendifySecurity', 'AttendifyLocation', 'AttendifyOta'],
  createdAt: new Date().toISOString(),
};
entries.push({
  name: 'ota-manifest.json',
  data: Buffer.from(JSON.stringify(manifestMeta, null, 2), 'utf8'),
});

const zipBuffer = buildDeterministicZip(entries);
const zipFileName = `attendify-ota-${channel}-v${version}.zip`;
const zipPath = path.join(outDir, zipFileName);
fs.writeFileSync(zipPath, zipBuffer);

const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');
const signingInput = {
  channel,
  bundleVersionCode: versionCode,
  bundleVersion: version,
  minNativeVersionCode: minNative,
  maxNativeVersionCode: maxNative,
  requiredPlugins: manifestMeta.requiredPlugins,
  sha256,
};
const privateKeyPem = fs.readFileSync(privKeyPath, 'utf8');
const signature = signOtaCanonicalPayload(signingInput, privateKeyPem);
const verified = verifyOtaBundleSignature(signingInput, signature);

const releaseMetadata = {
  ...signingInput,
  sizeBytes: zipBuffer.length,
  zipFileName,
  zipPath,
  ecdsaSignature: signature,
  signatureVerified: verified,
};
fs.writeFileSync(path.join(outDir, `attendify-ota-${channel}-v${version}.json`), JSON.stringify(releaseMetadata, null, 2));
console.log(JSON.stringify(releaseMetadata, null, 2));
