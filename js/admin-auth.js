/**
 * Client-side admin authentication helper using Web Crypto SHA-256.
 * Stores session state in sessionStorage (or localStorage when "Keep signed in" is selected).
 */

const SESSION_KEY = 'atelier_admin_session_v1';
const LOCAL_AUTH_OVERRIDE_KEY = 'atelier_admin_override_v1';

export async function hashCredentials(userId, password, salt) {
  const input = `${salt}:${userId.trim()}:${password}`;
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateSalt() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function loadAdminConfig(basePath = '.') {
  try {
    const localRaw = localStorage.getItem(LOCAL_AUTH_OVERRIDE_KEY);
    if (localRaw) {
      const parsed = JSON.parse(localRaw);
      if (parsed && parsed.salt && parsed.hash) {
        return { ...parsed, source: 'local' };
      }
    }
  } catch {
    // Fallback to file config
  }

  try {
    const res = await fetch(`${basePath}/admin-config.json`, { cache: 'no-cache' });
    if (res.ok) {
      const cfg = await res.json();
      return { ...cfg, source: 'file' };
    }
  } catch {
    // Fallback
  }

  return null;
}

export function saveLocalAdminOverride(config) {
  try {
    localStorage.setItem(LOCAL_AUTH_OVERRIDE_KEY, JSON.stringify(config));
  } catch {
    // Ignore
  }
}

export async function verifyAdminLogin(userId, password, basePath = '.') {
  const cfg = await loadAdminConfig(basePath);
  if (!cfg || !cfg.salt || !cfg.hash) {
    throw new Error('Admin configuration is missing.');
  }
  const computed = await hashCredentials(userId, password, cfg.salt);
  return computed === cfg.hash;
}

export function getAdminSession() {
  try {
    const sess = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
    if (!sess) return null;
    const parsed = JSON.parse(sess);
    return parsed && parsed.authenticated ? parsed : null;
  } catch {
    return null;
  }
}

export function setAdminSession(userId, remember = false) {
  const payload = JSON.stringify({
    authenticated: true,
    userId: userId.trim(),
    loginAt: Date.now(),
  });
  sessionStorage.setItem(SESSION_KEY, payload);
  if (remember) {
    localStorage.setItem(SESSION_KEY, payload);
  } else {
    localStorage.removeItem(SESSION_KEY);
  }
}

export function clearAdminSession() {
  sessionStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(SESSION_KEY);
}
