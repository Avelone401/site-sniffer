import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DOWNLOADS_DIR } from './binaries.mjs';

const SETTINGS_FILE = path.join(DOWNLOADS_DIR, 'settings.json');

function getDefaultSaveDir() {
  const userDownloads = path.join(os.homedir(), 'Downloads');
  try {
    if (fs.existsSync(userDownloads)) {
      return path.join(userDownloads, 'SiteSniffer');
    }
  } catch {
    // fallback to project downloads dir
  }
  return path.join(DOWNLOADS_DIR, 'files');
}

const DEFAULT_SETTINGS = {
  saveDir: getDefaultSaveDir(),
  categorizeByType: true,
  defaultConnections: 8,
  maxConcurrent: 3,
  speedLimitKbps: 0, // 0 = unlimited
  hlsFragmentThreads: 8,
};

let currentSettings = null;

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sanitizeSaveDir(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return DEFAULT_SETTINGS.saveDir;
  const resolved = path.resolve(raw.trim());
  // Prevent pointing directly at system root folders
  if (resolved.length <= 3) return DEFAULT_SETTINGS.saveDir;
  return resolved;
}

export function loadServerSettings() {
  if (currentSettings) return { ...currentSettings };
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      currentSettings = {
        saveDir: sanitizeSaveDir(parsed.saveDir),
        categorizeByType: parsed.categorizeByType !== false,
        defaultConnections: clampInt(parsed.defaultConnections, 1, 16, DEFAULT_SETTINGS.defaultConnections),
        maxConcurrent: clampInt(parsed.maxConcurrent, 1, 8, DEFAULT_SETTINGS.maxConcurrent),
        speedLimitKbps: clampInt(parsed.speedLimitKbps, 0, 1_000_000, DEFAULT_SETTINGS.speedLimitKbps),
        hlsFragmentThreads: clampInt(parsed.hlsFragmentThreads, 1, 16, DEFAULT_SETTINGS.hlsFragmentThreads),
      };
      return { ...currentSettings };
    }
  } catch {
    // ignore corrupt settings
  }
  currentSettings = { ...DEFAULT_SETTINGS };
  return { ...currentSettings };
}

export function updateServerSettings(patch = {}) {
  const prev = loadServerSettings();
  const next = {
    saveDir: patch.saveDir !== undefined ? sanitizeSaveDir(patch.saveDir) : prev.saveDir,
    categorizeByType:
      patch.categorizeByType !== undefined ? Boolean(patch.categorizeByType) : prev.categorizeByType,
    defaultConnections:
      patch.defaultConnections !== undefined
        ? clampInt(patch.defaultConnections, 1, 16, prev.defaultConnections)
        : prev.defaultConnections,
    maxConcurrent:
      patch.maxConcurrent !== undefined
        ? clampInt(patch.maxConcurrent, 1, 8, prev.maxConcurrent)
        : prev.maxConcurrent,
    speedLimitKbps:
      patch.speedLimitKbps !== undefined
        ? clampInt(patch.speedLimitKbps, 0, 1_000_000, prev.speedLimitKbps)
        : prev.speedLimitKbps,
    hlsFragmentThreads:
      patch.hlsFragmentThreads !== undefined
        ? clampInt(patch.hlsFragmentThreads, 1, 16, prev.hlsFragmentThreads)
        : prev.hlsFragmentThreads,
  };

  fs.mkdirSync(next.saveDir, { recursive: true });
  currentSettings = next;
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf8');
  return { ...currentSettings };
}
