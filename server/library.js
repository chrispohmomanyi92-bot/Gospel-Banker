// The list of Bible and hymnal files the app can save on a phone, each with a
// short fingerprint of its contents. Phones compare it with what they saved
// and download only the files that are new or changed (public/library-offline.js).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));

function listFiles(dir) {
  const abs = path.join(PUBLIC, dir);
  return readdirSync(abs).flatMap((name) => {
    const rel = `${dir}/${name}`;
    return statSync(path.join(PUBLIC, rel)).isDirectory() ? listFiles(rel) : [rel];
  });
}

function fingerprint(files) {
  const out = {};
  let bytes = 0;
  for (const rel of files.sort()) {
    const buf = readFileSync(path.join(PUBLIC, rel));
    bytes += buf.length;
    out['/' + rel.split(path.sep).join('/')] = createHash('sha256').update(buf).digest('hex').slice(0, 16);
  }
  return { files: out, bytes };
}

// The files only change when a new version is deployed (and the server restarts),
// so this is worked out once.
let manifest = null;
export function libraryManifest() {
  if (!manifest) {
    const bible = fingerprint(listFiles('bible'));
    const vendor = readdirSync(path.join(PUBLIC, 'vendor')).filter((f) => f.startsWith('abcjs')).map((f) => `vendor/${f}`);
    const hymnal = fingerprint([...listFiles('hymnal'), ...vendor]);
    manifest = { bible, hymnal };
  }
  return manifest;
}

export function registerLibraryRoutes(app) {
  app.get('/api/library/manifest', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.json(libraryManifest());
  });
}
