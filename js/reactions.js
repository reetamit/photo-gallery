/**
 * Public Likes & Comments store.
 *
 * Resolution order:
 * 1. Remote `reactionsApiUrl` (e.g. Cloudflare Worker) if set in photos.json (shared across all visitors on GitHub Pages)
 * 2. Built-in local dev API (`/api/reactions`) when running on localhost / 127.0.0.1
 * 3. Static `reactions.json` baseline + browser localStorage fallback (zero errors on static hosts without a Worker)
 */

const LIKED_IDS_KEY = 'still_light_liked_ids_v1';
const LOCAL_REACTIONS_KEY = 'still_light_local_reactions_v1';
const COMMENT_AUTHOR_KEY = 'still_light_comment_author_v1';

export function loadLikedPhotoIds() {
  try {
    const raw = localStorage.getItem(LIKED_IDS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

export function saveLikedPhotoIds(set) {
  try {
    localStorage.setItem(LIKED_IDS_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // Ignore
  }
}

export function loadSavedCommentAuthor() {
  try {
    return localStorage.getItem(COMMENT_AUTHOR_KEY) || '';
  } catch {
    return '';
  }
}

export function saveCommentAuthor(name) {
  try {
    localStorage.setItem(COMMENT_AUTHOR_KEY, name);
  } catch {
    // Ignore
  }
}

function loadLocalOverrides() {
  try {
    const raw = localStorage.getItem(LOCAL_REACTIONS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveLocalOverrides(map) {
  try {
    localStorage.setItem(LOCAL_REACTIONS_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

function isLocalDevHost() {
  const host = (window.location.hostname || '').toLowerCase();
  return host === '127.0.0.1' || host === 'localhost';
}

export function resolveReactionsEndpoint(reactionsApiUrl, basePath = '.') {
  if (reactionsApiUrl && /^https?:\/\//i.test(reactionsApiUrl)) {
    return reactionsApiUrl.replace(/\/+$/, '');
  }
  if (isLocalDevHost()) {
    return `${basePath}/api/reactions`;
  }
  return null;
}

function mergeReactions(baseMap, localMap) {
  const merged = {};
  const keys = new Set([...Object.keys(baseMap || {}), ...Object.keys(localMap || {})]);
  for (const id of keys) {
    const b = baseMap?.[id] || { likes: 0, comments: [] };
    const l = localMap?.[id] || { likesDelta: 0, addedComments: [], deletedIds: [] };
    const deleted = new Set(l.deletedIds || []);
    const baseComments = (b.comments || []).filter((c) => !deleted.has(c.id));
    const addedComments = (l.addedComments || []).filter((c) => !deleted.has(c.id));
    merged[id] = {
      likes: Math.max(0, (b.likes || 0) + (l.likesDelta || 0)),
      comments: [...baseComments, ...addedComments],
    };
  }
  return merged;
}

export async function fetchAllReactions({ reactionsApiUrl = '', basePath = '.' } = {}) {
  const endpoint = resolveReactionsEndpoint(reactionsApiUrl, basePath);
  if (endpoint) {
    try {
      const res = await fetch(endpoint, { cache: 'no-cache' });
      if (res.ok) {
        const data = await res.json();
        return { mode: 'api', endpoint, data: data || {} };
      }
    } catch {
      // Fallback below
    }
  }

  let staticBase = {};
  try {
    const res = await fetch(`${basePath}/reactions.json`, { cache: 'no-cache' });
    if (res.ok) {
      staticBase = await res.json();
    }
  } catch {
    staticBase = {};
  }

  return {
    mode: 'local',
    endpoint: null,
    data: mergeReactions(staticBase, loadLocalOverrides()),
  };
}

export async function togglePhotoLike(photoId, currentlyLiked, { reactionsApiUrl = '', basePath = '.' } = {}) {
  const delta = currentlyLiked ? -1 : 1;
  const endpoint = resolveReactionsEndpoint(reactionsApiUrl, basePath);

  if (endpoint) {
    const res = await fetch(`${endpoint}/like`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ photoId, delta }),
    });
    if (res.ok) {
      return await res.json();
    }
  }

  const overrides = loadLocalOverrides();
  const entry = overrides[photoId] || { likesDelta: 0, addedComments: [], deletedIds: [] };
  entry.likesDelta = (entry.likesDelta || 0) + delta;
  overrides[photoId] = entry;
  saveLocalOverrides(overrides);
  return null;
}

export async function addPhotoComment(photoId, author, text, { reactionsApiUrl = '', basePath = '.' } = {}) {
  const cleanAuthor = author.trim().slice(0, 60) || 'Visitor';
  const cleanText = text.trim().slice(0, 500);
  if (!cleanText) throw new Error('Comment cannot be empty.');

  const endpoint = resolveReactionsEndpoint(reactionsApiUrl, basePath);
  if (endpoint) {
    const res = await fetch(`${endpoint}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ photoId, author: cleanAuthor, text: cleanText }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Could not post comment.');
    }
    return await res.json();
  }

  const comment = {
    id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    author: cleanAuthor,
    text: cleanText,
    createdAt: new Date().toISOString(),
  };
  const overrides = loadLocalOverrides();
  const entry = overrides[photoId] || { likesDelta: 0, addedComments: [], deletedIds: [] };
  entry.addedComments = [...(entry.addedComments || []), comment];
  overrides[photoId] = entry;
  saveLocalOverrides(overrides);
  return { comment, localOnly: true };
}

export async function deletePhotoComment(photoId, commentId, { reactionsApiUrl = '', basePath = '.' } = {}) {
  const endpoint = resolveReactionsEndpoint(reactionsApiUrl, basePath);
  if (endpoint) {
    const res = await fetch(`${endpoint}/comment`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ photoId, commentId }),
    });
    if (res.ok) {
      return await res.json();
    }
  }

  const overrides = loadLocalOverrides();
  const entry = overrides[photoId] || { likesDelta: 0, addedComments: [], deletedIds: [] };
  entry.addedComments = (entry.addedComments || []).filter((c) => c.id !== commentId);
  entry.deletedIds = Array.from(new Set([...(entry.deletedIds || []), commentId]));
  overrides[photoId] = entry;
  saveLocalOverrides(overrides);
  return null;
}
