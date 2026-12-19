import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PORT || 4173);
const REACTIONS_FILE = path.join(ROOT, 'reactions.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
};

export function readReactionsFile(filePath = REACTIONS_FILE) {
  try {
    if (!fs.existsSync(filePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeReactionsFile(data, filePath = REACTIONS_FILE) {
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

export function applyLikeUpdate(reactions, photoId, delta) {
  const current = reactions[photoId] || { likes: 0, comments: [] };
  const step = delta < 0 ? -1 : 1;
  current.likes = Math.max(0, (current.likes || 0) + step);
  current.comments = Array.isArray(current.comments) ? current.comments : [];
  reactions[photoId] = current;
  return current;
}

export function applyCommentAdd(reactions, photoId, author, text) {
  const cleanText = String(text || '').trim().slice(0, 500);
  if (!cleanText) throw new Error('Comment text is required.');
  const cleanAuthor = String(author || '').trim().slice(0, 60) || 'Visitor';
  const current = reactions[photoId] || { likes: 0, comments: [] };
  const comment = {
    id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    author: cleanAuthor,
    text: cleanText,
    createdAt: new Date().toISOString(),
  };
  current.likes = current.likes || 0;
  current.comments = [...(Array.isArray(current.comments) ? current.comments : []), comment];
  reactions[photoId] = current;
  return { entry: current, comment };
}

export function applyCommentDelete(reactions, photoId, commentId) {
  const current = reactions[photoId] || { likes: 0, comments: [] };
  current.comments = (current.comments || []).filter((c) => c.id !== commentId);
  reactions[photoId] = current;
  return current;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 64 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const reqPath = (req.url || '/').split('?')[0];

    // Local Reactions API (/api/reactions and /admin/api/reactions via relative ../api/reactions)
    if (reqPath === '/api/reactions' && req.method === 'GET') {
      return sendJson(res, 200, readReactionsFile());
    }

    if (reqPath === '/api/reactions/like' && req.method === 'POST') {
      try {
        const { photoId, delta } = await readJsonBody(req);
        if (!photoId) return sendJson(res, 400, { error: 'photoId is required' });
        const reactions = readReactionsFile();
        const entry = applyLikeUpdate(reactions, String(photoId), Number(delta) || 1);
        writeReactionsFile(reactions);
        return sendJson(res, 200, { photoId, ...entry });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (reqPath === '/api/reactions/comment' && req.method === 'POST') {
      try {
        const { photoId, author, text } = await readJsonBody(req);
        if (!photoId) return sendJson(res, 400, { error: 'photoId is required' });
        const reactions = readReactionsFile();
        const { entry, comment } = applyCommentAdd(reactions, String(photoId), author, text);
        writeReactionsFile(reactions);
        return sendJson(res, 201, { photoId, ...entry, comment });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (reqPath === '/api/reactions/comment' && req.method === 'DELETE') {
      try {
        const { photoId, commentId } = await readJsonBody(req);
        if (!photoId || !commentId) return sendJson(res, 400, { error: 'photoId and commentId are required' });
        const reactions = readReactionsFile();
        const entry = applyCommentDelete(reactions, String(photoId), String(commentId));
        writeReactionsFile(reactions);
        return sendJson(res, 200, { photoId, ...entry });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (reqPath === '/admin') {
      res.writeHead(301, { Location: '/admin/' });
      res.end();
      return;
    }

    let mapped = reqPath;
    if (mapped === '/') mapped = '/index.html';
    else if (mapped === '/admin/') mapped = '/admin/index.html';

    const safeRel = path.normalize(mapped).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = path.join(ROOT, safeRel);

    if (!fullPath.startsWith(ROOT) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(fullPath).pipe(res);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createServer();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Still & Light Photo Gallery running at http://127.0.0.1:${PORT}`);
  });
}
