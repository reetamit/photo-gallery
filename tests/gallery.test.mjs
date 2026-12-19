import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  readImageDimensionsFromBuffer,
  syncPhotosDirectory,
  titleFromFilename,
} from '../scripts/sync-photos.mjs';
import { parseExifFromBuffer } from '../js/exif.js';
import { hashCredentialsNode, writeAdminConfig } from '../scripts/set-admin.mjs';
import { applyLikeUpdate, applyCommentAdd, applyCommentDelete } from '../scripts/serve.mjs';

test('titleFromFilename formats clean titles', () => {
  assert.equal(titleFromFilename('alpine-sunrise_01.jpg'), 'Alpine Sunrise 01');
  assert.equal(titleFromFilename('my__vacation-shot.webp'), 'My Vacation Shot');
});

test('readImageDimensionsFromBuffer parses PNG and JPEG headers', () => {
  const pngHeader = Buffer.alloc(24);
  pngHeader.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  pngHeader.writeUInt32BE(1920, 16);
  pngHeader.writeUInt32BE(1080, 20);
  assert.deepEqual(readImageDimensionsFromBuffer(pngHeader), { width: 1920, height: 1080 });

  // Minimal JPEG SOI + SOF0 segment (1248x832)
  const jpgHeader = Buffer.alloc(13);
  jpgHeader[0] = 0xff;
  jpgHeader[1] = 0xd8;
  jpgHeader[2] = 0xff;
  jpgHeader[3] = 0xc0;
  jpgHeader.writeUInt16BE(9, 4);
  jpgHeader[6] = 8;
  jpgHeader.writeUInt16BE(832, 7);
  jpgHeader.writeUInt16BE(1248, 9);
  assert.deepEqual(readImageDimensionsFromBuffer(jpgHeader), { width: 1248, height: 832 });
});

test('syncPhotosDirectory indexes new images while preserving existing metadata', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-sync-'));
  const photosDir = path.join(tmpDir, 'photos');
  fs.mkdirSync(photosDir, { recursive: true });

  fs.writeFileSync(
    path.join(tmpDir, 'photos.json'),
    JSON.stringify({
      title: 'My Gallery',
      subtitle: 'Snapshots',
      photos: [
        {
          id: 'existing-1',
          src: './photos/existing.png',
          title: 'Custom Existing Title',
          tags: ['Travel'],
          width: 800,
          height: 600,
        },
      ],
    })
  );

  // Create two minimal PNGs
  const makePng = (w, h) => {
    const b = Buffer.alloc(24);
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    b.writeUInt32BE(w, 16);
    b.writeUInt32BE(h, 20);
    return b;
  };
  fs.writeFileSync(path.join(photosDir, 'existing.png'), makePng(800, 600));
  fs.writeFileSync(path.join(photosDir, 'golden-hour.png'), makePng(1600, 900));

  const res = syncPhotosDirectory(tmpDir);
  assert.equal(res.addedCount, 1);
  assert.equal(res.totalCount, 2);

  const updated = JSON.parse(fs.readFileSync(path.join(tmpDir, 'photos.json'), 'utf8'));
  assert.equal(updated.title, 'My Gallery');
  const added = updated.photos.find((p) => p.src === './photos/golden-hour.png');
  assert.ok(added);
  assert.equal(added.title, 'Golden Hour');
  assert.equal(added.width, 1600);
  assert.equal(added.height, 900);

  const existing = updated.photos.find((p) => p.src === './photos/existing.png');
  assert.equal(existing.title, 'Custom Existing Title');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('parseExifFromBuffer handles minimal/non-EXIF buffers safely', () => {
  const empty = new ArrayBuffer(16);
  assert.equal(parseExifFromBuffer(empty), null);
});

test('writeAdminConfig writes salted SHA-256 hash matching hashCredentialsNode', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-admin-'));
  const cfg = writeAdminConfig(tmpDir, 'reetam', 'supersecret99', false);
  const disk = JSON.parse(fs.readFileSync(path.join(tmpDir, 'admin-config.json'), 'utf8'));
  assert.equal(disk.isDefault, false);
  assert.equal(disk.hash, hashCredentialsNode('reetam', 'supersecret99', cfg.salt));
  assert.notEqual(disk.hash, hashCredentialsNode('reetam', 'wrongpass', cfg.salt));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('applyLikeUpdate, applyCommentAdd, and applyCommentDelete manage public reactions', () => {
  const reactions = {};
  const afterLike = applyLikeUpdate(reactions, 'p1', 1);
  assert.equal(afterLike.likes, 1);
  applyLikeUpdate(reactions, 'p1', -1);
  applyLikeUpdate(reactions, 'p1', -1);
  assert.equal(reactions.p1.likes, 0);

  const { entry, comment } = applyCommentAdd(reactions, 'p1', 'Alex', 'Great light!');
  assert.equal(entry.comments.length, 1);
  assert.equal(comment.author, 'Alex');
  assert.equal(comment.text, 'Great light!');

  applyCommentDelete(reactions, 'p1', comment.id);
  assert.equal(reactions.p1.comments.length, 0);
});
