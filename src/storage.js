// Saves and preferences live in the browser's localStorage.
const SAVES_KEY = 'cosmos-saves-v1';

export function listSaves() {
  try { return JSON.parse(localStorage.getItem(SAVES_KEY) || '[]'); } catch { return null; }
}
export function writeSaves(arr) {
  try { localStorage.setItem(SAVES_KEY, JSON.stringify(arr)); return true; } catch { return false; }
}

// Share codes are the save JSON, base64-encoded so they paste cleanly into chat.
export function encodeShare(obj) { return btoa(unescape(encodeURIComponent(JSON.stringify(obj)))); }
export function decodeShare(str) { return JSON.parse(decodeURIComponent(escape(atob(str.trim())))); }

export function loadPref(key, fallback) {
  try { const v = localStorage.getItem('cosmos-pref-' + key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
}
export function savePref(key, value) {
  try { localStorage.setItem('cosmos-pref-' + key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}
