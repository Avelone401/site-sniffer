import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const HOST_NAME = 'com.sitesniffer.host';
const HOST_DIR = path.join(ROOT_DIR, 'native-host');
const HOST_SCRIPT = path.join(HOST_DIR, 'site-sniffer-host.mjs');
const MANIFEST_PATH = path.join(ROOT_DIR, 'extension', 'manifest.json');

export function computeExtensionIdFromKey(base64Key) {
  const der = Buffer.from(base64Key, 'base64');
  const hash = crypto.createHash('sha256').update(der).digest();
  let id = '';
  for (let i = 0; i < 16; i++) {
    id += String.fromCharCode(97 + (hash[i] >> 4));
    id += String.fromCharCode(97 + (hash[i] & 0x0f));
  }
  return id;
}

function getExtensionId() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  if (!manifest.key) {
    throw new Error('extension/manifest.json içinde sabit "key" alanı bulunamadı.');
  }
  return computeExtensionIdFromKey(manifest.key);
}

export function installNativeHost() {
  fs.mkdirSync(HOST_DIR, { recursive: true });
  const extId = getExtensionId();
  const allowedOrigins = [`chrome-extension://${extId}/`];

  let wrapperPath;
  if (process.platform === 'win32') {
    wrapperPath = path.join(HOST_DIR, 'site-sniffer-host.cmd');
    const cmdContent = `@echo off\r\n"${process.execPath}" "${HOST_SCRIPT}" %*\r\n`;
    fs.writeFileSync(wrapperPath, cmdContent, 'utf8');
  } else {
    wrapperPath = path.join(HOST_DIR, 'site-sniffer-host.sh');
    const shContent = `#!/usr/bin/env bash\nexec "${process.execPath}" "${HOST_SCRIPT}" "$@"\n`;
    fs.writeFileSync(wrapperPath, shContent, { encoding: 'utf8', mode: 0o755 });
  }

  const hostManifest = {
    name: HOST_NAME,
    description: 'Site Sniffer tarayici koprusu (konsolsuz arka plan motor kontrolu)',
    path: wrapperPath,
    type: 'stdio',
    allowed_origins: allowedOrigins,
  };

  const localManifestJson = path.join(HOST_DIR, `${HOST_NAME}.json`);
  fs.writeFileSync(localManifestJson, JSON.stringify(hostManifest, null, 2) + '\n', 'utf8');

  const registeredTargets = [];

  if (process.platform === 'win32') {
    // HKCU keys require zero admin privileges; Brave reads Google\Chrome AND BraveSoftware keys
    const regKeys = [
      `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`,
      `HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\${HOST_NAME}`,
      `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${HOST_NAME}`,
      `HKCU\\Software\\Chromium\\NativeMessagingHosts\\${HOST_NAME}`,
    ];
    for (const key of regKeys) {
      execFileSync('reg.exe', ['add', key, '/ve', '/t', 'REG_SZ', '/d', localManifestJson, '/f'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      registeredTargets.push(key);
    }
  } else if (process.platform === 'darwin') {
    const home = os.homedir();
    const dirs = [
      path.join(home, 'Library/Application Support/Google/Chrome/NativeMessagingHosts'),
      path.join(home, 'Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts'),
      path.join(home, 'Library/Application Support/Microsoft Edge/NativeMessagingHosts'),
      path.join(home, 'Library/Application Support/Chromium/NativeMessagingHosts'),
    ];
    for (const dir of dirs) {
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, `${HOST_NAME}.json`);
      fs.writeFileSync(target, JSON.stringify(hostManifest, null, 2) + '\n', 'utf8');
      registeredTargets.push(target);
    }
  } else {
    const home = os.homedir();
    const dirs = [
      path.join(home, '.config/google-chrome/NativeMessagingHosts'),
      path.join(home, '.config/BraveSoftware/Brave-Browser/NativeMessagingHosts'),
      path.join(home, '.config/microsoft-edge/NativeMessagingHosts'),
      path.join(home, '.config/chromium/NativeMessagingHosts'),
    ];
    for (const dir of dirs) {
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, `${HOST_NAME}.json`);
      fs.writeFileSync(target, JSON.stringify(hostManifest, null, 2) + '\n', 'utf8');
      registeredTargets.push(target);
    }
  }

  return {
    hostName: HOST_NAME,
    extensionId: extId,
    wrapperPath,
    manifestPath: localManifestJson,
    registeredTargets,
  };
}

const entryArg = process.argv[1] || '';
if (
  entryArg &&
  (import.meta.url === `file:///${entryArg.replace(/\\/g, '/')}` ||
    entryArg.endsWith('install-native-host.mjs'))
) {
  const result = installNativeHost();
  console.log(`[Site Sniffer] Tarayici koprusu kuruldu (${result.hostName})`);
  console.log(`[Site Sniffer] Sabit eklenti kimligi: ${result.extensionId}`);
  console.log(`[Site Sniffer] Manifest: ${result.manifestPath}`);
}
