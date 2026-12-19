import { parseExifFromBuffer, readImageDimensions, titleFromFilename } from './exif.js';
import {
  getAllLocalPhotos,
  saveLocalPhoto,
  deleteLocalPhoto,
  loadPrefs,
  savePrefs,
  loadGitHubConfig,
  saveGitHubConfig,
  clearGitHubConfig,
  isGitHubConfigured,
  loadPublishedOverrides,
  savePublishedOverrides,
} from './storage.js';
import {
  testGitHubConnection,
  commitGalleryChanges,
  fetchCommitDeployStatus,
  sanitizeFilename,
} from './github.js';
import {
  loadAdminConfig,
  verifyAdminLogin,
  getAdminSession,
  setAdminSession,
  clearAdminSession,
  generateSalt,
  hashCredentials,
  saveLocalAdminOverride,
} from './admin-auth.js';
import {
  loadLikedPhotoIds,
  saveLikedPhotoIds,
  loadSavedCommentAuthor,
  saveCommentAuthor,
  fetchAllReactions,
  togglePhotoLike,
  addPhotoComment,
  deletePhotoComment,
} from './reactions.js';

const IS_ADMIN_PAGE = document.documentElement.dataset.adminMode === 'true';
const BASE_PATH = IS_ADMIN_PAGE ? '..' : '.';

const state = {
  isAdminAuthenticated: false,
  manifestMeta: { title: 'Still & Light', subtitle: 'Curated Light & Moments', reactionsApiUrl: '' },
  publishedPhotos: [],
  localPhotos: [],
  overrides: IS_ADMIN_PAGE ? loadPublishedOverrides() : {},
  prefs: loadPrefs(),
  ghConfig: loadGitHubConfig(),
  reactions: {},
  likedIds: loadLikedPhotoIds(),
  activeTag: 'all',
  searchQuery: '',
  filteredPhotos: [],
  lightboxIndex: -1,
  lightboxInfoOpen: true,
  lightboxZoomed: false,
  stagedItems: [],
  objectUrls: new Map(),
  deployPollTimer: null,
  eventsBound: false,
};

const els = {};

function cacheElements() {
  const ids = [
    'admin-login-screen', 'admin-login-form', 'login-userid', 'login-password',
    'login-remember', 'login-error', 'login-default-hint', 'admin-app-shell',
    'admin-logout-btn', 'admin-credentials-form', 'cred-userid', 'cred-password',
    'deploy-status-banner', 'deploy-badge', 'deploy-status-text',
    'deploy-commit-link', 'deploy-refresh-btn',
    'gallery-title', 'gallery-subtitle', 'search-input', 'theme-toggle',
    'github-settings-btn', 'github-status-dot', 'open-add-btn',
    'tag-filters', 'photo-count', 'sort-select',
    'drafts-banner', 'drafts-banner-text', 'publish-drafts-btn', 'export-manifest-btn',
    'gallery-container', 'empty-state', 'empty-title', 'empty-subtitle',
    'empty-reset-btn', 'empty-add-btn', 'footer-settings-link', 'footer-add-link',
    'lightbox', 'lb-counter', 'lb-source-badge', 'lb-zoom-btn', 'lb-info-btn',
    'lb-edit-btn', 'lb-download-btn', 'lb-delete-btn', 'lb-close-btn',
    'lb-prev-btn', 'lb-next-btn', 'lb-image-wrap', 'lb-img', 'lb-sidebar',
    'lb-title', 'lb-caption', 'lb-date', 'lb-location', 'lb-camera',
    'lb-settings', 'lb-dims', 'lb-tags', 'lb-filmstrip',
    'lb-date-row', 'lb-location-row', 'lb-camera-row', 'lb-settings-row', 'lb-dims-row',
    'lb-like-btn', 'lb-like-label', 'lb-like-count', 'lb-comments-heading',
    'lb-comments-list', 'lb-comment-form', 'lb-comment-author', 'lb-comment-text',
    'reactions-api-form', 'reactions-api-url',
    'add-modal', 'drop-zone', 'file-input', 'url-add-form', 'url-photo-input',
    'staging-section', 'staging-count', 'batch-tags-input', 'apply-batch-tags-btn',
    'staging-list', 'save-destination-label', 'save-local-btn', 'save-github-btn',
    'edit-modal', 'edit-photo-form', 'edit-photo-id', 'edit-title', 'edit-caption',
    'edit-tags', 'edit-date', 'edit-location', 'edit-camera',
    'github-modal', 'github-settings-form', 'gh-owner', 'gh-repo', 'gh-branch',
    'gh-folder', 'gh-token', 'gh-test-result', 'gh-clear-btn', 'gh-test-btn',
    'toast-container',
  ];
  for (const id of ids) {
    els[id] = document.getElementById(id);
  }
}

function showToast(message, type = 'info') {
  if (!els['toast-container']) return;
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  els['toast-container'].appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 4400);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  state.prefs.theme = theme;
  savePrefs(state.prefs);
}

function getColumnCount() {
  const width = window.innerWidth;
  if (width < 640) return 1;
  if (width < 980) return 2;
  if (width < 1320) return 3;
  return 4;
}

function resolveAssetUrl(src) {
  if (!src) return '';
  if (
    src.startsWith('http://') ||
    src.startsWith('https://') ||
    src.startsWith('blob:') ||
    src.startsWith('data:') ||
    src.startsWith('/')
  ) {
    return src;
  }
  const clean = src.replace(/^\.\//, '');
  return `${BASE_PATH}/${clean}`;
}

function resolvePhotoSrc(photo) {
  if (photo.source === 'local' && photo.blob) {
    if (!state.objectUrls.has(photo.id)) {
      state.objectUrls.set(photo.id, URL.createObjectURL(photo.blob));
    }
    return state.objectUrls.get(photo.id);
  }
  return resolveAssetUrl(photo.src);
}

function getCombinedPhotos() {
  const published = state.publishedPhotos
    .map((p) => {
      const ov = IS_ADMIN_PAGE ? state.overrides[p.id] : null;
      if (ov && ov.deleted) return null;
      return ov ? { ...p, ...ov, source: 'published' } : { ...p, source: 'published' };
    })
    .filter(Boolean);

  if (!IS_ADMIN_PAGE || !state.isAdminAuthenticated) {
    return published;
  }

  const local = state.localPhotos.map((p) => ({
    ...p,
    source: 'local',
  }));

  return [...local, ...published];
}

function getAllTags(photos) {
  const counts = new Map();
  for (const photo of photos) {
    for (const tag of photo.tags || []) {
      const clean = tag.trim();
      if (!clean) continue;
      counts.set(clean, (counts.get(clean) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag);
}

function sortPhotos(photos) {
  const mode = state.prefs.sort || 'newest';
  return [...photos].sort((a, b) => {
    if (mode === 'title') {
      return (a.title || '').localeCompare(b.title || '');
    }
    const da = a.date || '';
    const db = b.date || '';
    if (mode === 'oldest') {
      return da.localeCompare(db) || (a.createdAt || 0) - (b.createdAt || 0);
    }
    return db.localeCompare(da) || (b.createdAt || 0) - (a.createdAt || 0);
  });
}

function applyFilters() {
  const all = getCombinedPhotos();
  const q = state.searchQuery.trim().toLowerCase();

  const filtered = all.filter((photo) => {
    if (state.activeTag !== 'all') {
      const tags = (photo.tags || []).map((t) => t.toLowerCase());
      if (!tags.includes(state.activeTag.toLowerCase())) return false;
    }
    if (q) {
      const haystack = [
        photo.title,
        photo.caption,
        photo.location,
        photo.camera,
        ...(photo.tags || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  state.filteredPhotos = sortPhotos(filtered);
  renderTagFilters(all);
  renderDraftsBanner();
  renderGallery();
}

function renderTagFilters(allPhotos) {
  const tags = getAllTags(allPhotos);
  if (state.activeTag !== 'all' && !tags.some((t) => t.toLowerCase() === state.activeTag.toLowerCase())) {
    state.activeTag = 'all';
  }

  const container = els['tag-filters'];
  if (!container) return;
  container.innerHTML = '';

  const makePill = (label, value) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tag-pill${state.activeTag.toLowerCase() === value.toLowerCase() ? ' active' : ''}`;
    btn.dataset.tag = value;
    btn.textContent = label;
    btn.addEventListener('click', () => {
      state.activeTag = value;
      applyFilters();
    });
    return btn;
  };

  container.appendChild(makePill('All', 'all'));
  for (const tag of tags) {
    container.appendChild(makePill(tag, tag));
  }
}

function renderDraftsBanner() {
  if (!els['drafts-banner']) return;
  const count = state.localPhotos.length;
  if (!IS_ADMIN_PAGE || count === 0) {
    els['drafts-banner'].classList.add('hidden');
    return;
  }
  els['drafts-banner'].classList.remove('hidden');
  els['drafts-banner-text'].textContent = `${count} local draft photo${count === 1 ? '' : 's'} saved in this browser.`;
}

function createPhotoCard(photo, index, isMasonry) {
  const card = document.createElement('article');
  card.className = 'photo-card';
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', `View ${photo.title || 'photo'}`);

  const frame = document.createElement('div');
  frame.className = 'photo-frame';
  if (isMasonry && photo.width && photo.height) {
    frame.style.aspectRatio = `${photo.width} / ${photo.height}`;
  }

  const img = document.createElement('img');
  img.src = resolvePhotoSrc(photo);
  img.alt = photo.title || 'Gallery photograph';
  img.loading = 'lazy';
  img.decoding = 'async';
  frame.appendChild(img);

  if (IS_ADMIN_PAGE && photo.source === 'local') {
    const badge = document.createElement('span');
    badge.className = 'photo-badge';
    badge.textContent = 'Local Draft';
    frame.appendChild(badge);
  }

  const overlay = document.createElement('div');
  overlay.className = 'photo-overlay';

  const title = document.createElement('h3');
  title.className = 'photo-card-title';
  title.textContent = photo.title || 'Untitled';
  overlay.appendChild(title);

  const metaParts = [];
  if (photo.location) metaParts.push(photo.location);
  if (photo.date) metaParts.push(photo.date);
  if (photo.tags && photo.tags.length) metaParts.push(photo.tags.slice(0, 2).join(' · '));

  if (metaParts.length) {
    const meta = document.createElement('p');
    meta.className = 'photo-card-meta';
    meta.textContent = metaParts.join(' • ');
    overlay.appendChild(meta);
  }

  card.appendChild(frame);
  card.appendChild(overlay);

  const open = () => openLightbox(index);
  card.addEventListener('click', open);
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  });

  // Always-visible corner Like & Comment pills
  const reactions = getPhotoReactions(photo.id);
  const isLiked = state.likedIds.has(photo.id);

  const corner = document.createElement('div');
  corner.className = 'card-reactions-corner';

  const likeBtn = document.createElement('button');
  likeBtn.type = 'button';
  likeBtn.className = `card-reaction-pill card-like-btn${isLiked ? ' liked' : ''}`;
  likeBtn.dataset.photoId = photo.id;
  likeBtn.dataset.photoTitle = photo.title || 'photo';
  likeBtn.setAttribute('aria-pressed', String(isLiked));
  likeBtn.setAttribute('aria-label', `${isLiked ? 'Unlike' : 'Like'} ${photo.title || 'photo'} (${reactions.likes})`);
  likeBtn.innerHTML = `<svg class="heart-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg><span class="like-count">${reactions.likes}</span>`;
  likeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    handleLikeToggle(photo.id);
  });

  const commentBtn = document.createElement('button');
  commentBtn.type = 'button';
  commentBtn.className = 'card-reaction-pill card-comment-btn';
  commentBtn.dataset.photoId = photo.id;
  commentBtn.dataset.photoTitle = photo.title || 'photo';
  commentBtn.setAttribute('aria-label', `Comments on ${photo.title || 'photo'} (${reactions.comments.length})`);
  commentBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><span class="comment-count">${reactions.comments.length}</span>`;
  commentBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openLightbox(index, true);
  });

  corner.append(likeBtn, commentBtn);
  frame.appendChild(corner);

  return card;
}

function getPhotoReactions(photoId) {
  const entry = state.reactions[photoId];
  return {
    likes: entry && typeof entry.likes === 'number' ? entry.likes : 0,
    comments: entry && Array.isArray(entry.comments) ? entry.comments : [],
  };
}

function updateCardReactionPills(photoId) {
  const { likes, comments } = getPhotoReactions(photoId);
  const isLiked = state.likedIds.has(photoId);

  document.querySelectorAll(`.card-like-btn[data-photo-id="${CSS.escape(photoId)}"]`).forEach((btn) => {
    btn.classList.toggle('liked', isLiked);
    btn.setAttribute('aria-pressed', String(isLiked));
    const title = btn.dataset.photoTitle || 'photo';
    btn.setAttribute('aria-label', `${isLiked ? 'Unlike' : 'Like'} ${title} (${likes})`);
    const countEl = btn.querySelector('.like-count');
    if (countEl) countEl.textContent = String(likes);
  });

  document.querySelectorAll(`.card-comment-btn[data-photo-id="${CSS.escape(photoId)}"]`).forEach((btn) => {
    const title = btn.dataset.photoTitle || 'photo';
    btn.setAttribute('aria-label', `Comments on ${title} (${comments.length})`);
    const countEl = btn.querySelector('.comment-count');
    if (countEl) countEl.textContent = String(comments.length);
  });
}

function formatCommentDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

async function handleLikeToggle(photoId) {
  const currentlyLiked = state.likedIds.has(photoId);
  const prev = getPhotoReactions(photoId);
  const nextLikes = Math.max(0, prev.likes + (currentlyLiked ? -1 : 1));

  if (currentlyLiked) {
    state.likedIds.delete(photoId);
  } else {
    state.likedIds.add(photoId);
  }
  saveLikedPhotoIds(state.likedIds);

  state.reactions[photoId] = {
    likes: nextLikes,
    comments: prev.comments,
  };

  updateCardReactionPills(photoId);
  if (state.lightboxIndex >= 0 && state.filteredPhotos[state.lightboxIndex]?.id === photoId) {
    renderLightboxReactions(state.filteredPhotos[state.lightboxIndex]);
  }

  try {
    const remote = await togglePhotoLike(photoId, currentlyLiked, {
      reactionsApiUrl: state.manifestMeta.reactionsApiUrl,
      basePath: BASE_PATH,
    });
    if (remote && typeof remote.likes === 'number') {
      state.reactions[photoId] = {
        likes: remote.likes,
        comments: Array.isArray(remote.comments) ? remote.comments : prev.comments,
      };
      updateCardReactionPills(photoId);
      if (state.lightboxIndex >= 0 && state.filteredPhotos[state.lightboxIndex]?.id === photoId) {
        renderLightboxReactions(state.filteredPhotos[state.lightboxIndex]);
      }
    }
  } catch {
    // Keep optimistic update
  }
}

function renderGallery() {
  const photos = state.filteredPhotos;
  const container = els['gallery-container'];
  const view = state.prefs.view || 'masonry';

  els['photo-count'].textContent = `${photos.length} photo${photos.length === 1 ? '' : 's'}`;

  container.className = `gallery-container view-${view}`;
  container.innerHTML = '';

  if (photos.length === 0) {
    els['empty-state'].classList.remove('hidden');
    return;
  }
  els['empty-state'].classList.add('hidden');

  if (view === 'masonry') {
    const cols = getColumnCount();
    const colEls = [];
    const colHeights = new Array(cols).fill(0);

    for (let i = 0; i < cols; i++) {
      const col = document.createElement('div');
      col.className = 'masonry-col';
      colEls.push(col);
      container.appendChild(col);
    }

    photos.forEach((photo, idx) => {
      let shortest = 0;
      for (let i = 1; i < cols; i++) {
        if (colHeights[i] < colHeights[shortest]) shortest = i;
      }
      const ratio = photo.width && photo.height ? photo.height / photo.width : 0.75;
      colHeights[shortest] += ratio + 0.08;
      colEls[shortest].appendChild(createPhotoCard(photo, idx, true));
    });
  } else if (view === 'grid') {
    photos.forEach((photo, idx) => {
      container.appendChild(createPhotoCard(photo, idx, false));
    });
  } else if (view === 'timeline') {
    const groups = new Map();
    photos.forEach((photo, idx) => {
      const label = formatMonthYear(photo.date);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push({ photo, idx });
    });

    for (const [label, items] of groups.entries()) {
      const section = document.createElement('section');
      const header = document.createElement('div');
      header.className = 'timeline-group-header';

      const h2 = document.createElement('h2');
      h2.className = 'timeline-group-title';
      h2.textContent = label;

      const count = document.createElement('span');
      count.className = 'timeline-group-count';
      count.textContent = `${items.length} photo${items.length === 1 ? '' : 's'}`;

      header.appendChild(h2);
      header.appendChild(count);

      const grid = document.createElement('div');
      grid.className = 'timeline-grid';
      for (const item of items) {
        grid.appendChild(createPhotoCard(item.photo, item.idx, false));
      }

      section.appendChild(header);
      section.appendChild(grid);
      container.appendChild(section);
    }
  }
}

function formatMonthYear(dateStr) {
  if (!dateStr) return 'Undated';
  const match = dateStr.match(/^(\d{4})-(\d{2})/);
  if (!match) return dateStr;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

/* Lightbox */
function openLightbox(index, focusComments = false) {
  if (index < 0 || index >= state.filteredPhotos.length) return;
  state.lightboxIndex = index;
  state.lightboxZoomed = false;
  if (focusComments) {
    state.lightboxInfoOpen = true;
  }
  els['lb-image-wrap'].classList.remove('zoomed');
  els['lightbox'].classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  renderLightbox();

  if (focusComments && els['lb-comment-text']) {
    setTimeout(() => {
      els['lb-comment-text'].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      if (els['lb-comment-author'] && !els['lb-comment-author'].value) {
        els['lb-comment-author'].focus();
      } else {
        els['lb-comment-text'].focus();
      }
    }, 60);
  }
}

function closeLightbox() {
  state.lightboxIndex = -1;
  els['lightbox'].classList.add('hidden');
  document.body.style.overflow = '';
}

function stepLightbox(delta) {
  if (state.filteredPhotos.length === 0) return;
  const next = (state.lightboxIndex + delta + state.filteredPhotos.length) % state.filteredPhotos.length;
  state.lightboxIndex = next;
  state.lightboxZoomed = false;
  els['lb-image-wrap'].classList.remove('zoomed');
  renderLightbox();
}

function setDetailRow(rowEl, valEl, value) {
  if (value) {
    rowEl.classList.remove('hidden');
    valEl.textContent = value;
  } else {
    rowEl.classList.add('hidden');
  }
}

function renderLightbox() {
  const photo = state.filteredPhotos[state.lightboxIndex];
  if (!photo) return;

  const src = resolvePhotoSrc(photo);
  els['lb-counter'].textContent = `${state.lightboxIndex + 1} / ${state.filteredPhotos.length}`;

  if (IS_ADMIN_PAGE) {
    els['lb-source-badge'].classList.remove('hidden');
    els['lb-source-badge'].textContent = photo.source === 'local' ? 'Local Draft' : 'Published';
    els['lb-source-badge'].className = `lb-source-badge${photo.source === 'local' ? ' local' : ''}`;
  } else {
    els['lb-source-badge'].classList.add('hidden');
  }

  els['lb-img'].src = src;
  els['lb-img'].alt = photo.title || 'Photo';

  els['lb-download-btn'].href = src;
  els['lb-download-btn'].download = `${(photo.title || 'photo').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.jpg`;

  els['lb-title'].textContent = photo.title || 'Untitled';
  els['lb-caption'].textContent = photo.caption || '';
  els['lb-caption'].classList.toggle('hidden', !photo.caption);

  setDetailRow(els['lb-date-row'], els['lb-date'], photo.date);
  setDetailRow(els['lb-location-row'], els['lb-location'], photo.location);
  setDetailRow(els['lb-camera-row'], els['lb-camera'], photo.camera);
  setDetailRow(els['lb-settings-row'], els['lb-settings'], photo.settings);
  setDetailRow(
    els['lb-dims-row'],
    els['lb-dims'],
    photo.width && photo.height ? `${photo.width} × ${photo.height}` : ''
  );

  els['lb-tags'].innerHTML = '';
  for (const tag of photo.tags || []) {
    const span = document.createElement('span');
    span.className = 'lb-tag';
    span.textContent = tag;
    els['lb-tags'].appendChild(span);
  }

  els['lb-sidebar'].classList.toggle('hidden', !state.lightboxInfoOpen);
  els['lb-info-btn'].classList.toggle('active', state.lightboxInfoOpen);

  renderLightboxReactions(photo);

  const strip = els['lb-filmstrip'];
  strip.innerHTML = '';
  state.filteredPhotos.forEach((p, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `filmstrip-thumb${idx === state.lightboxIndex ? ' active' : ''}`;
    btn.setAttribute('aria-label', p.title || `Photo ${idx + 1}`);
    const thumb = document.createElement('img');
    thumb.src = resolvePhotoSrc(p);
    thumb.alt = '';
    btn.appendChild(thumb);
    btn.addEventListener('click', () => {
      state.lightboxIndex = idx;
      renderLightbox();
    });
    strip.appendChild(btn);
  });

  const activeThumb = strip.children[state.lightboxIndex];
  if (activeThumb) {
    activeThumb.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }
}

function renderLightboxReactions(photo) {
  if (!photo || !els['lb-like-btn']) return;
  const { likes, comments } = getPhotoReactions(photo.id);
  const isLiked = state.likedIds.has(photo.id);

  els['lb-like-btn'].classList.toggle('liked', isLiked);
  els['lb-like-btn'].setAttribute('aria-pressed', String(isLiked));
  els['lb-like-label'].textContent = isLiked ? 'Liked' : 'Like';
  els['lb-like-count'].textContent = String(likes);

  els['lb-comments-heading'].textContent = `Comments (${comments.length})`;
  const list = els['lb-comments-list'];
  list.innerHTML = '';

  if (comments.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'lb-comments-empty';
    empty.textContent = 'No comments yet. Be the first to share a thought!';
    list.appendChild(empty);
  } else {
    for (const c of comments) {
      const item = document.createElement('div');
      item.className = 'lb-comment-item';

      const head = document.createElement('div');
      head.className = 'lb-comment-head';

      const author = document.createElement('span');
      author.className = 'lb-comment-author';
      author.textContent = c.author || 'Visitor';

      const meta = document.createElement('span');
      meta.className = 'lb-comment-meta';
      meta.textContent = formatCommentDate(c.createdAt);

      if (IS_ADMIN_PAGE) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'lb-comment-del';
        del.textContent = 'Delete';
        del.addEventListener('click', async () => {
          try {
            const res = await deletePhotoComment(photo.id, c.id, {
              reactionsApiUrl: state.manifestMeta.reactionsApiUrl,
              basePath: BASE_PATH,
            });
            const current = getPhotoReactions(photo.id);
            state.reactions[photo.id] = {
              likes: res && typeof res.likes === 'number' ? res.likes : current.likes,
              comments:
                res && Array.isArray(res.comments)
                  ? res.comments
                  : current.comments.filter((x) => x.id !== c.id),
            };
            renderLightboxReactions(photo);
            updateCardReactionPills(photo.id);
            showToast('Comment removed.', 'info');
          } catch {
            showToast('Could not remove comment.', 'error');
          }
        });
        meta.appendChild(del);
      }

      head.append(author, meta);

      const text = document.createElement('p');
      text.className = 'lb-comment-text';
      text.textContent = c.text || '';

      item.append(head, text);
      list.appendChild(item);
    }
  }

  if (els['lb-comment-author'] && !els['lb-comment-author'].value) {
    els['lb-comment-author'].value = loadSavedCommentAuthor();
  }
}

/* Modals */
function openModal(id) {
  if (!els[id]) return;
  els[id].classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeModal(id) {
  if (!els[id]) return;
  els[id].classList.add('hidden');
  if (els['lightbox'].classList.contains('hidden')) {
    document.body.style.overflow = '';
  }
}

/* Admin Deploy Polling */
function startDeployPolling(commitSha, commitUrl) {
  if (!els['deploy-status-banner']) return;
  if (state.deployPollTimer) {
    clearInterval(state.deployPollTimer);
    state.deployPollTimer = null;
  }

  els['deploy-status-banner'].classList.remove('hidden');
  els['deploy-badge'].textContent = 'Deploying';
  els['deploy-status-text'].textContent = `Committed ${commitSha.slice(0, 7)} to GitHub. Building GitHub Pages site...`;
  if (commitUrl) {
    els['deploy-commit-link'].href = commitUrl;
    els['deploy-commit-link'].classList.remove('hidden');
  }

  let attempts = 0;
  const poll = async () => {
    attempts += 1;
    try {
      const status = await fetchCommitDeployStatus(state.ghConfig, commitSha);
      if (!status) return;
      if (status.status === 'completed') {
        clearInterval(state.deployPollTimer);
        state.deployPollTimer = null;
        if (status.conclusion === 'success') {
          els['deploy-badge'].textContent = 'Live';
          els['deploy-status-text'].textContent = 'GitHub Pages deployment finished! Refreshing gallery...';
          await loadManifest();
          applyFilters();
          showToast('GitHub Pages site refreshed with your new photos!', 'success');
        } else {
          els['deploy-badge'].textContent = status.conclusion || 'Finished';
          els['deploy-status-text'].textContent = `GitHub Actions run finished (${status.conclusion || 'unknown'}).`;
        }
      } else if (attempts >= 24) {
        clearInterval(state.deployPollTimer);
        state.deployPollTimer = null;
      }
    } catch {
      // Stop silently on rate/permission issue; user still has manual Refresh button
      clearInterval(state.deployPollTimer);
      state.deployPollTimer = null;
    }
  };

  state.deployPollTimer = setInterval(poll, 5000);
}

/* Admin: Add Photos Staging */
async function stageFileList(fileList) {
  const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
  if (!files.length) {
    showToast('Please select image files (JPG, PNG, WebP, GIF, AVIF).', 'error');
    return;
  }

  for (const file of files) {
    const previewUrl = URL.createObjectURL(file);
    let dims = { width: 1200, height: 800 };
    let exif = null;
    try {
      dims = await readImageDimensions(previewUrl);
    } catch {
      // Fallback dims
    }
    try {
      const buf = await file.slice(0, 128 * 1024).arrayBuffer();
      exif = parseExifFromBuffer(buf);
    } catch {
      exif = null;
    }

    const today = new Date().toISOString().slice(0, 10);
    state.stagedItems.push({
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      blob: file,
      filename: file.name,
      previewUrl,
      title: titleFromFilename(file.name),
      caption: '',
      tags: [],
      date: (exif && exif.date) || today,
      location: '',
      camera: (exif && exif.camera) || '',
      settings: (exif && exif.settings) || '',
      width: dims.width,
      height: dims.height,
    });
  }

  renderStagingList();
}

async function stageImageUrl(url) {
  try {
    const dims = await readImageDimensions(url);
    const name = url.split('/').pop()?.split('?')[0] || 'Linked Photo';
    state.stagedItems.push({
      id: `url-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      file: null,
      blob: null,
      remoteUrl: url,
      filename: name,
      previewUrl: url,
      title: titleFromFilename(name),
      caption: '',
      tags: [],
      date: new Date().toISOString().slice(0, 10),
      location: '',
      camera: '',
      settings: '',
      width: dims.width,
      height: dims.height,
    });
    renderStagingList();
    els['url-photo-input'].value = '';
  } catch {
    showToast('Could not load that image URL. Check that it points directly to an image.', 'error');
  }
}

function renderStagingList() {
  if (!els['staging-section']) return;
  const count = state.stagedItems.length;
  els['staging-section'].classList.toggle('hidden', count === 0);
  els['staging-count'].textContent = `Staged Photos (${count})`;
  els['save-local-btn'].disabled = count === 0;

  const ghReady = isGitHubConfigured(state.ghConfig);
  els['save-github-btn'].disabled = count === 0;
  els['save-github-btn'].textContent = ghReady ? 'Save & Publish to GitHub' : 'Connect GitHub to Publish';
  els['save-destination-label'].textContent = ghReady
    ? `GitHub connected: ${state.ghConfig.owner}/${state.ghConfig.repo} (${state.ghConfig.branch})`
    : 'Save local draft in browser or connect GitHub to publish live';

  const list = els['staging-list'];
  list.innerHTML = '';

  state.stagedItems.forEach((item, idx) => {
    const card = document.createElement('div');
    card.className = 'staged-item';

    const img = document.createElement('img');
    img.className = 'staged-thumb';
    img.src = item.previewUrl;
    img.alt = item.title;

    const fields = document.createElement('div');
    fields.className = 'staged-fields';

    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.placeholder = 'Photo title';
    titleInput.value = item.title;
    titleInput.addEventListener('input', (e) => {
      item.title = e.target.value;
    });

    const tagsInput = document.createElement('input');
    tagsInput.type = 'text';
    tagsInput.placeholder = 'Tags (comma-separated)';
    tagsInput.value = item.tags.join(', ');
    tagsInput.addEventListener('input', (e) => {
      item.tags = e.target.value
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
    });

    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.value = item.date;
    dateInput.addEventListener('input', (e) => {
      item.date = e.target.value;
    });

    const locationInput = document.createElement('input');
    locationInput.type = 'text';
    locationInput.placeholder = 'Location (optional)';
    locationInput.value = item.location;
    locationInput.addEventListener('input', (e) => {
      item.location = e.target.value;
    });

    const captionInput = document.createElement('input');
    captionInput.type = 'text';
    captionInput.className = 'span-2';
    captionInput.placeholder = 'Caption or story behind this shot...';
    captionInput.value = item.caption;
    captionInput.addEventListener('input', (e) => {
      item.caption = e.target.value;
    });

    const metaInfo = document.createElement('div');
    metaInfo.className = 'staged-meta-info';
    metaInfo.textContent = [`${item.width}×${item.height}`, item.camera, item.settings]
      .filter(Boolean)
      .join(' · ');

    fields.append(titleInput, tagsInput, dateInput, locationInput, captionInput, metaInfo);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'icon-btn danger';
    removeBtn.title = 'Remove from staging';
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', () => {
      if (item.blob && item.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(item.previewUrl);
      }
      state.stagedItems.splice(idx, 1);
      renderStagingList();
    });

    card.append(img, fields, removeBtn);
    list.appendChild(card);
  });
}

async function saveStagedLocally() {
  if (!state.stagedItems.length) return;
  for (const item of state.stagedItems) {
    const record = {
      id: item.id,
      title: item.title.trim() || 'Untitled Photo',
      caption: item.caption.trim(),
      tags: item.tags,
      date: item.date,
      location: item.location.trim(),
      camera: item.camera,
      settings: item.settings,
      width: item.width,
      height: item.height,
      filename: item.filename,
      src: item.remoteUrl || '',
      blob: item.blob || null,
      createdAt: Date.now(),
    };
    await saveLocalPhoto(record);
    if (item.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(item.previewUrl);
    }
  }

  const savedCount = state.stagedItems.length;
  state.stagedItems = [];
  state.localPhotos = await getAllLocalPhotos();
  renderStagingList();
  closeModal('add-modal');
  applyFilters();
  showToast(`Saved ${savedCount} local draft${savedCount === 1 ? '' : 's'}.`, 'success');
}

function buildManifestObject(photosList) {
  const out = {
    title: state.manifestMeta.title,
    subtitle: state.manifestMeta.subtitle,
    photos: photosList.map((p) => ({
      id: p.id,
      src: p.src,
      title: p.title,
      caption: p.caption || '',
      tags: p.tags || [],
      date: p.date || '',
      location: p.location || '',
      camera: p.camera || '',
      settings: p.settings || '',
      width: p.width || 1200,
      height: p.height || 800,
    })),
  };
  if (state.manifestMeta.reactionsApiUrl) {
    out.reactionsApiUrl = state.manifestMeta.reactionsApiUrl;
  }
  return out;
}

async function publishItemsToGitHub(itemsToPublish, removeLocalIds = []) {
  if (!isGitHubConfigured(state.ghConfig)) {
    openGitHubSettingsModal();
    showToast('Enter your GitHub repository details and token to publish.', 'info');
    return;
  }

  const folder = (state.ghConfig.folder || 'photos').replace(/^\/+|\/+$/g, '');
  const newFiles = [];
  const newManifestEntries = [];

  for (const item of itemsToPublish) {
    if (item.blob) {
      const safeName = sanitizeFilename(item.filename || `${item.title}.jpg`);
      const repoPath = `${folder}/${safeName}`;
      newFiles.push({ repoPath, blob: item.blob });
      newManifestEntries.push({
        id: `gh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        src: `./${repoPath}`,
        title: item.title.trim() || 'Untitled Photo',
        caption: item.caption || '',
        tags: item.tags || [],
        date: item.date || '',
        location: item.location || '',
        camera: item.camera || '',
        settings: item.settings || '',
        width: item.width || 1200,
        height: item.height || 800,
      });
    } else if (item.remoteUrl || item.src) {
      newManifestEntries.push({
        id: `gh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        src: item.remoteUrl || item.src,
        title: item.title.trim() || 'Untitled Photo',
        caption: item.caption || '',
        tags: item.tags || [],
        date: item.date || '',
        location: item.location || '',
        camera: item.camera || '',
        settings: item.settings || '',
        width: item.width || 1200,
        height: item.height || 800,
      });
    }
  }

  const updatedPhotos = [...newManifestEntries, ...state.publishedPhotos];
  const updatedManifest = buildManifestObject(updatedPhotos);

  const res = await commitGalleryChanges(state.ghConfig, {
    newFiles,
    updatedManifest,
    commitMessage: `Add ${newManifestEntries.length} photo${newManifestEntries.length === 1 ? '' : 's'} to gallery`,
  });

  state.publishedPhotos = updatedPhotos;
  for (const localId of removeLocalIds) {
    await deleteLocalPhoto(localId);
    if (state.objectUrls.has(localId)) {
      URL.revokeObjectURL(state.objectUrls.get(localId));
      state.objectUrls.delete(localId);
    }
  }
  state.localPhotos = await getAllLocalPhotos();
  applyFilters();
  showToast(`Published ${newManifestEntries.length} photo(s) to GitHub! (${res.commitSha.slice(0, 7)})`, 'success');
  startDeployPolling(res.commitSha, res.commitUrl);
}

/* Admin: Edit & Delete */
function openEditModal(photo) {
  els['edit-photo-id'].value = photo.id;
  els['edit-title'].value = photo.title || '';
  els['edit-caption'].value = photo.caption || '';
  els['edit-tags'].value = (photo.tags || []).join(', ');
  els['edit-date'].value = photo.date || '';
  els['edit-location'].value = photo.location || '';
  els['edit-camera'].value = photo.camera || '';
  openModal('edit-modal');
}

async function handleEditSubmit(e) {
  e.preventDefault();
  const id = els['edit-photo-id'].value;
  const patch = {
    title: els['edit-title'].value.trim() || 'Untitled Photo',
    caption: els['edit-caption'].value.trim(),
    tags: els['edit-tags'].value
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
    date: els['edit-date'].value,
    location: els['edit-location'].value.trim(),
    camera: els['edit-camera'].value.trim(),
  };

  const localMatch = state.localPhotos.find((p) => p.id === id);
  if (localMatch) {
    await saveLocalPhoto({ ...localMatch, ...patch });
    state.localPhotos = await getAllLocalPhotos();
  } else {
    state.overrides[id] = { ...(state.overrides[id] || {}), ...patch };
    savePublishedOverrides(state.overrides);
    if (isGitHubConfigured(state.ghConfig)) {
      const updated = state.publishedPhotos.map((p) => (p.id === id ? { ...p, ...patch } : p));
      try {
        const res = await commitGalleryChanges(state.ghConfig, {
          newFiles: [],
          updatedManifest: buildManifestObject(updated),
          commitMessage: `Update details for ${patch.title}`,
        });
        state.publishedPhotos = updated;
        delete state.overrides[id];
        savePublishedOverrides(state.overrides);
        showToast('Saved changes to GitHub.', 'success');
        startDeployPolling(res.commitSha, res.commitUrl);
      } catch (err) {
        showToast(`Saved locally; GitHub sync failed: ${err.message}`, 'error');
      }
    }
  }

  closeModal('edit-modal');
  applyFilters();
  if (state.lightboxIndex >= 0) {
    renderLightbox();
  }
}

async function handleDeleteCurrentPhoto() {
  const photo = state.filteredPhotos[state.lightboxIndex];
  if (!photo) return;
  if (!window.confirm(`Remove "${photo.title || 'this photo'}" from the gallery?`)) return;

  if (photo.source === 'local') {
    await deleteLocalPhoto(photo.id);
    if (state.objectUrls.has(photo.id)) {
      URL.revokeObjectURL(state.objectUrls.get(photo.id));
      state.objectUrls.delete(photo.id);
    }
    state.localPhotos = await getAllLocalPhotos();
  } else {
    state.overrides[photo.id] = { deleted: true };
    savePublishedOverrides(state.overrides);
    if (isGitHubConfigured(state.ghConfig)) {
      const updated = state.publishedPhotos.filter((p) => p.id !== photo.id);
      try {
        const res = await commitGalleryChanges(state.ghConfig, {
          newFiles: [],
          updatedManifest: buildManifestObject(updated),
          commitMessage: `Remove ${photo.title || photo.id} from gallery`,
        });
        state.publishedPhotos = updated;
        delete state.overrides[photo.id];
        savePublishedOverrides(state.overrides);
        startDeployPolling(res.commitSha, res.commitUrl);
      } catch (err) {
        showToast(`Hidden locally; GitHub sync failed: ${err.message}`, 'error');
      }
    }
  }

  closeLightbox();
  applyFilters();
  showToast('Photo removed from gallery.', 'info');
}

/* GitHub Modal */
function updateGitHubStatusUI() {
  if (!els['github-status-dot']) return;
  const ready = isGitHubConfigured(state.ghConfig);
  els['github-status-dot'].classList.toggle('connected', ready);
}

function openGitHubSettingsModal() {
  els['gh-owner'].value = state.ghConfig.owner || '';
  els['gh-repo'].value = state.ghConfig.repo || '';
  els['gh-branch'].value = state.ghConfig.branch || 'main';
  els['gh-folder'].value = state.ghConfig.folder || 'photos';
  els['gh-token'].value = state.ghConfig.token || '';
  els['gh-test-result'].classList.add('hidden');
  const session = getAdminSession();
  if (els['cred-userid']) {
    els['cred-userid'].value = (session && session.userId) || 'admin';
  }
  if (els['cred-password']) {
    els['cred-password'].value = '';
  }
  if (els['reactions-api-url']) {
    els['reactions-api-url'].value = state.manifestMeta.reactionsApiUrl || '';
  }
  openModal('github-modal');
}

function readGitHubForm() {
  return {
    owner: els['gh-owner'].value.trim(),
    repo: els['gh-repo'].value.trim(),
    branch: els['gh-branch'].value.trim() || 'main',
    folder: els['gh-folder'].value.trim() || 'photos',
    token: els['gh-token'].value.trim(),
  };
}

function exportManifestJson() {
  const combined = getCombinedPhotos().map((p) => ({
    id: p.id,
    src: p.source === 'local' ? `./photos/${sanitizeFilename(p.filename || `${p.title}.jpg`)}` : p.src,
    title: p.title,
    caption: p.caption || '',
    tags: p.tags || [],
    date: p.date || '',
    location: p.location || '',
    camera: p.camera || '',
    settings: p.settings || '',
    width: p.width || 1200,
    height: p.height || 800,
  }));

  const json = JSON.stringify(
    {
      title: state.manifestMeta.title,
      subtitle: state.manifestMeta.subtitle,
      photos: combined,
    },
    null,
    2
  );

  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'photos.json';
  a.click();
  URL.revokeObjectURL(url);
  showToast('Downloaded updated photos.json manifest.', 'success');
}

/* Shared & Admin Event Binding */
function bindGalleryEvents() {
  if (state.eventsBound) return;
  state.eventsBound = true;

  els['theme-toggle'].addEventListener('click', () => {
    applyTheme(state.prefs.theme === 'dark' ? 'light' : 'dark');
  });

  document.querySelectorAll('.view-switcher .icon-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      state.prefs.view = view;
      savePrefs(state.prefs);
      document.querySelectorAll('.view-switcher .icon-btn').forEach((b) => {
        const active = b.dataset.view === view;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      renderGallery();
    });
  });

  els['sort-select'].value = state.prefs.sort || 'newest';
  els['sort-select'].addEventListener('change', (e) => {
    state.prefs.sort = e.target.value;
    savePrefs(state.prefs);
    applyFilters();
  });

  els['search-input'].addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    applyFilters();
  });

  els['empty-reset-btn'].addEventListener('click', () => {
    state.activeTag = 'all';
    state.searchQuery = '';
    els['search-input'].value = '';
    applyFilters();
  });

  // Lightbox controls (shared)
  els['lb-close-btn'].addEventListener('click', closeLightbox);
  document.querySelector('.lightbox-backdrop').addEventListener('click', closeLightbox);
  els['lb-prev-btn'].addEventListener('click', () => stepLightbox(-1));
  els['lb-next-btn'].addEventListener('click', () => stepLightbox(1));

  els['lb-info-btn'].addEventListener('click', () => {
    state.lightboxInfoOpen = !state.lightboxInfoOpen;
    renderLightbox();
  });

  const toggleZoom = () => {
    state.lightboxZoomed = !state.lightboxZoomed;
    els['lb-image-wrap'].classList.toggle('zoomed', state.lightboxZoomed);
  };
  els['lb-zoom-btn'].addEventListener('click', toggleZoom);
  els['lb-img'].addEventListener('click', toggleZoom);

  els['lb-like-btn'].addEventListener('click', () => {
    const photo = state.filteredPhotos[state.lightboxIndex];
    if (photo) handleLikeToggle(photo.id);
  });

  els['lb-comment-form'].addEventListener('submit', async (e) => {
    e.preventDefault();
    const photo = state.filteredPhotos[state.lightboxIndex];
    if (!photo) return;
    const author = els['lb-comment-author'].value.trim() || 'Visitor';
    const text = els['lb-comment-text'].value.trim();
    if (!text) return;

    saveCommentAuthor(author);
    try {
      const res = await addPhotoComment(photo.id, author, text, {
        reactionsApiUrl: state.manifestMeta.reactionsApiUrl,
        basePath: BASE_PATH,
      });
      const current = getPhotoReactions(photo.id);
      state.reactions[photo.id] = {
        likes: res && typeof res.likes === 'number' ? res.likes : current.likes,
        comments:
          res && Array.isArray(res.comments)
            ? res.comments
            : [...current.comments, res.comment],
      };
      els['lb-comment-text'].value = '';
      renderLightboxReactions(photo);
      updateCardReactionPills(photo.id);
      showToast('Comment posted.', 'success');
    } catch (err) {
      showToast(err.message || 'Could not post comment.', 'error');
    }
  });

  // Admin-only bindings
  if (IS_ADMIN_PAGE) {
    const openAdd = () => {
      renderStagingList();
      openModal('add-modal');
    };
    els['open-add-btn'].addEventListener('click', openAdd);
    els['empty-add-btn'].addEventListener('click', openAdd);
    els['footer-add-link'].addEventListener('click', openAdd);

    els['github-settings-btn'].addEventListener('click', openGitHubSettingsModal);
    els['footer-settings-link'].addEventListener('click', openGitHubSettingsModal);

    els['admin-logout-btn'].addEventListener('click', () => {
      clearAdminSession();
      state.isAdminAuthenticated = false;
      els['gallery-container'].innerHTML = '';
      els['admin-app-shell'].classList.add('hidden');
      els['admin-login-screen'].classList.remove('hidden');
      els['login-password'].value = '';
      showToast('Signed out of Admin.', 'info');
    });

    els['deploy-refresh-btn'].addEventListener('click', async () => {
      await loadManifest();
      applyFilters();
      showToast('Gallery refreshed.', 'info');
    });

    document.querySelectorAll('[data-close-modal]').forEach((el) => {
      el.addEventListener('click', () => closeModal(el.dataset.closeModal));
    });

    document.querySelectorAll('.modal-tabs .tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        document.querySelectorAll('.modal-tabs .tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === target));
      });
    });

    const dropZone = els['drop-zone'];
    dropZone.addEventListener('click', () => els['file-input'].click());
    dropZone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        els['file-input'].click();
      }
    });
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('drag-over');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
      if (e.dataTransfer?.files?.length) {
        stageFileList(e.dataTransfer.files);
      }
    });
    els['file-input'].addEventListener('change', (e) => {
      if (e.target.files?.length) {
        stageFileList(e.target.files);
        e.target.value = '';
      }
    });

    els['url-add-form'].addEventListener('submit', (e) => {
      e.preventDefault();
      const url = els['url-photo-input'].value.trim();
      if (url) stageImageUrl(url);
    });

    els['apply-batch-tags-btn'].addEventListener('click', () => {
      const tags = els['batch-tags-input'].value
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      if (!tags.length) return;
      state.stagedItems.forEach((item) => {
        const merged = new Set([...item.tags, ...tags]);
        item.tags = Array.from(merged);
      });
      renderStagingList();
      showToast(`Applied tags to ${state.stagedItems.length} staged photo(s).`, 'info');
    });

    els['save-local-btn'].addEventListener('click', saveStagedLocally);
    els['save-github-btn'].addEventListener('click', async () => {
      if (!isGitHubConfigured(state.ghConfig)) {
        openGitHubSettingsModal();
        return;
      }
      els['save-github-btn'].disabled = true;
      els['save-github-btn'].textContent = 'Publishing...';
      try {
        await publishItemsToGitHub(state.stagedItems);
        state.stagedItems.forEach((it) => {
          if (it.previewUrl.startsWith('blob:')) URL.revokeObjectURL(it.previewUrl);
        });
        state.stagedItems = [];
        renderStagingList();
        closeModal('add-modal');
      } catch (err) {
        showToast(`Publish failed: ${err.message}`, 'error');
      } finally {
        renderStagingList();
      }
    });

    els['publish-drafts-btn'].addEventListener('click', async () => {
      if (!state.localPhotos.length) return;
      if (!isGitHubConfigured(state.ghConfig)) {
        openGitHubSettingsModal();
        return;
      }
      els['publish-drafts-btn'].disabled = true;
      els['publish-drafts-btn'].textContent = 'Publishing...';
      try {
        await publishItemsToGitHub(
          state.localPhotos,
          state.localPhotos.map((p) => p.id)
        );
      } catch (err) {
        showToast(`Publish failed: ${err.message}`, 'error');
      } finally {
        els['publish-drafts-btn'].disabled = false;
        els['publish-drafts-btn'].textContent = 'Publish to GitHub';
      }
    });

    els['export-manifest-btn'].addEventListener('click', exportManifestJson);

    els['lb-edit-btn'].addEventListener('click', () => {
      const photo = state.filteredPhotos[state.lightboxIndex];
      if (photo) openEditModal(photo);
    });
    els['lb-delete-btn'].addEventListener('click', handleDeleteCurrentPhoto);

    els['edit-photo-form'].addEventListener('submit', handleEditSubmit);

    els['github-settings-form'].addEventListener('submit', (e) => {
      e.preventDefault();
      state.ghConfig = readGitHubForm();
      saveGitHubConfig(state.ghConfig);
      updateGitHubStatusUI();
      renderStagingList();
      closeModal('github-modal');
      showToast('GitHub Sync settings saved.', 'success');
    });

    els['gh-test-btn'].addEventListener('click', async () => {
      const cfg = readGitHubForm();
      const banner = els['gh-test-result'];
      banner.className = 'status-banner';
      banner.textContent = 'Testing connection...';
      banner.classList.remove('hidden');
      try {
        const info = await testGitHubConnection(cfg);
        banner.className = 'status-banner success';
        banner.textContent = `Connected to ${info.fullName} (branch ${cfg.branch}, ${info.canPush ? 'push enabled' : 'read-only'}).`;
      } catch (err) {
        banner.className = 'status-banner error';
        banner.textContent = `Connection failed: ${err.message}`;
      }
    });

    els['gh-clear-btn'].addEventListener('click', () => {
      clearGitHubConfig();
      state.ghConfig = loadGitHubConfig();
      updateGitHubStatusUI();
      renderStagingList();
      closeModal('github-modal');
      showToast('Disconnected GitHub Sync.', 'info');
    });

    els['admin-credentials-form'].addEventListener('submit', async (e) => {
      e.preventDefault();
      const newUserId = els['cred-userid'].value.trim();
      const newPassword = els['cred-password'].value;
      if (!newUserId || newPassword.length < 6) {
        showToast('Enter a user ID and password (at least 6 characters).', 'error');
        return;
      }

      const salt = generateSalt();
      const hash = await hashCredentials(newUserId, newPassword, salt);
      const nextCfg = {
        salt,
        hash,
        hint: 'Custom admin credentials configured.',
        isDefault: false,
      };
      saveLocalAdminOverride(nextCfg);
      setAdminSession(newUserId, Boolean(localStorage.getItem('atelier_admin_session_v1')));

      if (isGitHubConfigured(state.ghConfig)) {
        try {
          const res = await commitGalleryChanges(state.ghConfig, {
            textFiles: [{ repoPath: 'admin-config.json', content: `${JSON.stringify(nextCfg, null, 2)}\n` }],
            commitMessage: 'Update admin login credentials',
          });
          showToast('Updated admin credentials locally and pushed to GitHub!', 'success');
          startDeployPolling(res.commitSha, res.commitUrl);
        } catch (err) {
          showToast(`Updated locally; GitHub push failed: ${err.message}`, 'error');
        }
      } else {
        showToast('Admin credentials updated in this browser.', 'success');
      }
      els['cred-password'].value = '';
    });

    els['reactions-api-form'].addEventListener('submit', async (e) => {
      e.preventDefault();
      const apiUrl = els['reactions-api-url'].value.trim();
      state.manifestMeta.reactionsApiUrl = apiUrl;
      if (isGitHubConfigured(state.ghConfig)) {
        try {
          const res = await commitGalleryChanges(state.ghConfig, {
            updatedManifest: buildManifestObject(state.publishedPhotos),
            commitMessage: apiUrl ? 'Configure public reactions API endpoint' : 'Clear public reactions API endpoint',
          });
          showToast('Saved reactions endpoint to GitHub!', 'success');
          startDeployPolling(res.commitSha, res.commitUrl);
        } catch (err) {
          showToast(`GitHub save failed: ${err.message}`, 'error');
        }
      } else {
        showToast('Connect GitHub Sync to save reactions endpoint to photos.json.', 'info');
      }
    });
  }

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = e.target && e.target.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (!els['lightbox'].classList.contains('hidden')) {
      if (e.key === 'Escape') closeLightbox();
      else if (isTyping) return;
      else if (e.key === 'ArrowLeft') stepLightbox(-1);
      else if (e.key === 'ArrowRight') stepLightbox(1);
      else if (e.key.toLowerCase() === 'i') {
        state.lightboxInfoOpen = !state.lightboxInfoOpen;
        renderLightbox();
      } else if (e.key.toLowerCase() === 'z') {
        toggleZoom();
      }
      return;
    }

    if (IS_ADMIN_PAGE && e.key === 'Escape') {
      ['add-modal', 'edit-modal', 'github-modal'].forEach((id) => {
        if (els[id] && !els[id].classList.contains('hidden')) closeModal(id);
      });
    }
  });

  let lastCols = getColumnCount();
  window.addEventListener('resize', () => {
    const cols = getColumnCount();
    if (cols !== lastCols && state.prefs.view === 'masonry') {
      lastCols = cols;
      renderGallery();
    }
  });
}

async function loadManifest() {
  try {
    const res = await fetch(`${BASE_PATH}/photos.json`, { cache: 'no-cache' });
    if (!res.ok) throw new Error('Manifest unavailable');
    const data = await res.json();
    state.manifestMeta = {
      title: data.title || 'Still & Light',
      subtitle: data.subtitle || 'Curated Light & Moments',
      reactionsApiUrl: data.reactionsApiUrl || '',
    };
    state.publishedPhotos = Array.isArray(data.photos) ? data.photos : [];
  } catch {
    state.publishedPhotos = [];
  }

  els['gallery-title'].textContent = state.manifestMeta.title;
  els['gallery-subtitle'].textContent = state.manifestMeta.subtitle;
  document.title = IS_ADMIN_PAGE
    ? `${state.manifestMeta.title} Admin — Photo Gallery`
    : `${state.manifestMeta.title} — Photo Gallery`;
}

async function loadReactions() {
  const res = await fetchAllReactions({
    reactionsApiUrl: state.manifestMeta.reactionsApiUrl,
    basePath: BASE_PATH,
  });
  state.reactions = res.data || {};
}

async function enterGalleryWorkspace() {
  const activeView = state.prefs.view || 'masonry';
  document.querySelectorAll('.view-switcher .icon-btn').forEach((btn) => {
    const active = btn.dataset.view === activeView;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  bindGalleryEvents();
  updateGitHubStatusUI();

  await loadManifest();
  const tasks = [loadReactions()];
  if (IS_ADMIN_PAGE && state.isAdminAuthenticated) {
    tasks.push(
      getAllLocalPhotos().then((items) => {
        state.localPhotos = items;
      })
    );
  }
  await Promise.all(tasks);
  applyFilters();
}

async function initAdminGate() {
  const cfg = await loadAdminConfig(BASE_PATH);
  if (cfg && cfg.isDefault && els['login-default-hint']) {
    els['login-default-hint'].classList.remove('hidden');
  }

  const session = getAdminSession();
  if (session && session.authenticated) {
    state.isAdminAuthenticated = true;
    els['admin-login-screen'].classList.add('hidden');
    els['admin-app-shell'].classList.remove('hidden');
    await enterGalleryWorkspace();
    return;
  }

  els['admin-login-screen'].classList.remove('hidden');
  els['admin-app-shell'].classList.add('hidden');

  els['admin-login-form'].addEventListener('submit', async (e) => {
    e.preventDefault();
    els['login-error'].classList.add('hidden');
    const userId = els['login-userid'].value.trim();
    const password = els['login-password'].value;
    const remember = Boolean(els['login-remember'].checked);

    try {
      const ok = await verifyAdminLogin(userId, password, BASE_PATH);
      if (!ok) {
        els['login-error'].textContent = 'Invalid Admin User ID or Password.';
        els['login-error'].classList.remove('hidden');
        return;
      }
      setAdminSession(userId, remember);
      state.isAdminAuthenticated = true;
      els['admin-login-screen'].classList.add('hidden');
      els['admin-app-shell'].classList.remove('hidden');
      await enterGalleryWorkspace();
      showToast(`Welcome back, ${userId}.`, 'success');
    } catch (err) {
      els['login-error'].textContent = err.message || 'Sign in failed.';
      els['login-error'].classList.remove('hidden');
    }
  });
}

async function init() {
  cacheElements();
  applyTheme(state.prefs.theme || 'dark');

  if (IS_ADMIN_PAGE) {
    await initAdminGate();
  } else {
    await enterGalleryWorkspace();
  }
}

init();

const copyrightYearEl = document.getElementById('copyright-year');
if (copyrightYearEl) {
  copyrightYearEl.textContent = String(new Date().getFullYear());
}