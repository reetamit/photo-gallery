/**
 * Optional Cloudflare Worker for sharing public Likes & Comments globally on GitHub Pages.
 *
 * Setup (free Cloudflare Workers tier):
 * 1. Create a KV Namespace named `REACTIONS_KV` and bind it to this Worker.
 * 2. Deploy this file as a Worker (e.g. via `wrangler deploy` or Cloudflare Dashboard).
 * 3. Paste the Worker URL into `/admin/` -> GitHub Sync -> Public Likes & Comments Backend.
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    const url = new URL(request.url);
    const kvKey = 'gallery_reactions_v1';
    const raw = await env.REACTIONS_KV.get(kvKey);
    const store = raw ? JSON.parse(raw) : {};

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/api/reactions')) {
      return json(store);
    }

    if (request.method === 'POST' && url.pathname.endsWith('/like')) {
      const { photoId, delta } = await request.json();
      if (!photoId) return json({ error: 'photoId is required' }, 400);
      const entry = store[photoId] || { likes: 0, comments: [] };
      entry.likes = Math.max(0, (entry.likes || 0) + (delta < 0 ? -1 : 1));
      store[photoId] = entry;
      await env.REACTIONS_KV.put(kvKey, JSON.stringify(store));
      return json({ photoId, ...entry });
    }

    if (request.method === 'POST' && url.pathname.endsWith('/comment')) {
      const { photoId, author, text } = await request.json();
      const cleanText = String(text || '').trim().slice(0, 500);
      if (!photoId || !cleanText) return json({ error: 'photoId and text are required' }, 400);
      const cleanAuthor = String(author || '').trim().slice(0, 60) || 'Visitor';
      const entry = store[photoId] || { likes: 0, comments: [] };
      const comment = {
        id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        author: cleanAuthor,
        text: cleanText,
        createdAt: new Date().toISOString(),
      };
      entry.comments = [...(entry.comments || []), comment];
      store[photoId] = entry;
      await env.REACTIONS_KV.put(kvKey, JSON.stringify(store));
      return json({ photoId, ...entry, comment }, 201);
    }

    if (request.method === 'DELETE' && url.pathname.endsWith('/comment')) {
      const { photoId, commentId } = await request.json();
      if (!photoId || !commentId) return json({ error: 'photoId and commentId are required' }, 400);
      const entry = store[photoId] || { likes: 0, comments: [] };
      entry.comments = (entry.comments || []).filter((c) => c.id !== commentId);
      store[photoId] = entry;
      await env.REACTIONS_KV.put(kvKey, JSON.stringify(store));
      return json({ photoId, ...entry });
    }

    return json({ error: 'Not found' }, 404);
  },
};
