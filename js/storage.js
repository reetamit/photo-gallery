/**
 * Local persistence layer:
 * - IndexedDB for browser-saved local photo drafts (stores Blobs + metadata)
 * - localStorage for UI preferences and optional GitHub Sync configuration
 */

const DB_NAME = 'AtelierGalleryDB';
const DB_VERSION = 1;
const STORE_PHOTOS = 'localPhotos';

const PREFS_KEY = 'atelier_gallery_prefs_v1';
const GITHUB_KEY = 'atelier_gallery_github_v1';
const PUBLISHED_OVERRIDES_KEY = 'atelier_gallery_overrides_v1';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
        db.createObjectStore(STORE_PHOTOS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllLocalPhotos() {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PHOTOS, 'readonly');
      const store = tx.objectStore(STORE_PHOTOS);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveLocalPhoto(record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PHOTOS, 'readwrite');
    tx.objectStore(STORE_PHOTOS).put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteLocalPhoto(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PHOTOS, 'readwrite');
    tx.objectStore(STORE_PHOTOS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? JSON.parse(raw) : { theme: 'dark', view: 'masonry', sort: 'newest' };
  } catch {
    return { theme: 'dark', view: 'masonry', sort: 'newest' };
  }
}

export function savePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota errors
  }
}

/**
 * Infer owner & repo when hosted on <owner>.github.io/<repo>/
 */
export function inferGitHubRepoFromLocation(loc = window.location) {
  const host = (loc.hostname || '').toLowerCase();
  if (!host.endsWith('.github.io')) return { owner: '', repo: '' };
  const owner = host.replace(/\.github\.io$/, '');
  const segments = (loc.pathname || '/').split('/').filter(Boolean);
  const repo = segments.length > 0 ? segments[0] : `${owner}.github.io`;
  return { owner, repo };
}

export function loadGitHubConfig() {
  const inferred = inferGitHubRepoFromLocation();
  try {
    const raw = localStorage.getItem(GITHUB_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      owner: parsed.owner || inferred.owner || '',
      repo: parsed.repo || inferred.repo || '',
      branch: parsed.branch || 'main',
      folder: parsed.folder || 'photos',
      token: parsed.token || '',
    };
  } catch {
    return {
      owner: inferred.owner || '',
      repo: inferred.repo || '',
      branch: 'main',
      folder: 'photos',
      token: '',
    };
  }
}

export function saveGitHubConfig(cfg) {
  try {
    localStorage.setItem(GITHUB_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage issues
  }
}

export function clearGitHubConfig() {
  try {
    localStorage.removeItem(GITHUB_KEY);
  } catch {
    // Ignore
  }
}

export function isGitHubConfigured(cfg) {
  return Boolean(cfg && cfg.owner && cfg.repo && cfg.branch && cfg.token);
}

/**
 * Optional local metadata overrides/hidden flags for static manifest photos
 * when editing/deleting locally without GitHub write access.
 */
export function loadPublishedOverrides() {
  try {
    const raw = localStorage.getItem(PUBLISHED_OVERRIDES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function savePublishedOverrides(overrides) {
  try {
    localStorage.setItem(PUBLISHED_OVERRIDES_KEY, JSON.stringify(overrides));
  } catch {
    // Ignore
  }
}
