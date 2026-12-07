import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.0';
const releaseDir = path.join(ROOT, 'release');

fs.mkdirSync(releaseDir, { recursive: true });

const INCLUDE_FILES = [
  'KURULUM-YONERGESI.txt',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  '.gitignore',
  'LICENSE',
  'README.md',
  'Start-Site-Sniffer.bat',
  'Start-Site-Sniffer.vbs',
  'start.sh',
];

const INCLUDE_DIRS = [
  'server',
  'client',
  'dist',
  'extension',
  'native-host',
  'scripts',
  'tests',
];

const EXCLUDE_NAMES = new Set([
  '.DS_Store',
  'Thumbs.db',
  'com.sitesniffer.host.json',
  'site-sniffer-host.cmd',
  'site-sniffer-host.sh',
]);

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (EXCLUDE_NAMES.has(entry)) continue;
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function zipDirectory(sourceDir, outZipPath) {
  if (fs.existsSync(outZipPath)) fs.unlinkSync(outZipPath);
  if (process.platform === 'win32') {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Compress-Archive -Path '${sourceDir}\\*' -DestinationPath '${outZipPath}' -CompressionLevel Optimal -Force`,
      ],
      { stdio: 'inherit' }
    );
  } else {
    execFileSync('zip', ['-r', '-q', outZipPath, '.'], { cwd: sourceDir, stdio: 'inherit' });
  }
}

const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'site-sniffer-pack-'));
try {
  // 1. Full shareable app bundle
  const appStage = path.join(stageRoot, 'Site-Sniffer');
  fs.mkdirSync(appStage, { recursive: true });

  for (const rel of INCLUDE_FILES) {
    const full = path.join(ROOT, rel);
    if (fs.existsSync(full)) {
      copyRecursive(full, path.join(appStage, rel));
    }
  }
  for (const dir of INCLUDE_DIRS) {
    const full = path.join(ROOT, dir);
    if (fs.existsSync(full)) {
      copyRecursive(full, path.join(appStage, dir));
    }
  }

  const appZip = path.join(releaseDir, `Site-Sniffer-v${version}.zip`);
  zipDirectory(stageRoot, appZip);

  // 2. Standalone Brave / Chromium Extension ZIP
  const extStage = path.join(stageRoot, 'ext-only');
  copyRecursive(path.join(ROOT, 'extension'), extStage);
  fs.writeFileSync(
    path.join(extStage, 'KURULUM.txt'),
    [
      'Site Sniffer Brave / Chrome / Edge Eklentisi Kurulumu',
      '===================================================',
      '1) Bu ZIP dosyasini bir klasore cikarin.',
      '2) Tarayici adres cubuguna brave://extensions (veya chrome://extensions) yazin.',
      '3) Sag ustten "Gelistirici modu" (Developer mode) anahtarini acin.',
      '4) "Paketsiz oge yukle" (Load unpacked) dugmesine tiklayip cikardiginiz bu klasoru secin.',
      '5) Site Sniffer sunucusunu (Start-Site-Sniffer.bat) baslattiginizda eklenti otomatik baglanir.',
      '',
    ].join('\r\n'),
    'utf8'
  );
  const extZip = path.join(releaseDir, `Site-Sniffer-Brave-Extension-v${version}.zip`);
  zipDirectory(extStage, extZip);

  const appKb = (fs.statSync(appZip).size / 1024).toFixed(1);
  const extKb = (fs.statSync(extZip).size / 1024).toFixed(1);
  console.log(`[pack] Created ${appZip} (${appKb} KB)`);
  console.log(`[pack] Created ${extZip} (${extKb} KB)`);
} finally {
  fs.rmSync(stageRoot, { recursive: true, force: true });
}
