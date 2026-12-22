import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.MEDIA_DIR = (await import('node:os')).tmpdir() + '/gb-test-media';
const { server, io } = await import('../server/index.js');
const { splitVerses } = await import('../server/hymns.js');

let base;
before(async () => { await new Promise((r) => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}/api`; });
after(() => { io.close(); server.close(); });

const login = async (username, password) => (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) })).json()).token;
const form = (fields) => { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.set(k, v); return fd; };

test('the English hymnal index is complete, with the supplement after 695', () => {
  const en = JSON.parse(readFileSync(new URL('../public/hymnal/en.json', import.meta.url)));
  assert.equal(en.hymns.length, 952);
  assert.deepEqual(en.hymns.map((h) => h.n), Array.from({ length: 952 }, (_, i) => i + 1));
  assert.equal(en.hymns.find((h) => h.n === 108).t, 'Amazing Grace');
  assert.ok(en.hymns.find((h) => h.n === 73).v.length >= 4);
  assert.ok(en.sections.some((s) => s.title === 'Supplement' && s.first === 696));
  const scores = new Set(readdirSync(new URL('../public/hymnal/scores/', import.meta.url)));
  for (const h of en.hymns.filter((x) => x.s)) assert.ok(scores.has(`en-${h.n}.abc`), `score for ${h.n}`);
});

test('the KJV has 66 books and the right verse counts', () => {
  const books = JSON.parse(readFileSync(new URL('../public/bible/kjv/books.json', import.meta.url)));
  assert.equal(books.length, 66);
  const john = JSON.parse(readFileSync(new URL('../public/bible/kjv/43.json', import.meta.url)));
  assert.equal(books[42].name, 'John');
  assert.equal(john.length, 21);
  assert.match(john[2][15], /^For God so loved the world/);
});

test('verses are split on blank lines', () => {
  assert.deepEqual(splitVerses('one\nline two\n\n\n two \r\n\r\nthree'), ['one\nline two', 'two', 'three']);
});

test('moderators add a translated hymn linked to its English number', async () => {
  const admin = await login('admin', 'changeme123');
  const auth = { authorization: 'Bearer ' + admin };
  const bad = await fetch(base + '/hymns', { method: 'POST', headers: auth, body: form({ lang: 'sw', number: 1, title: 'X', english_number: 999, source: 's' }) });
  assert.equal(bad.status, 400);
  const noSource = await fetch(base + '/hymns', { method: 'POST', headers: auth, body: form({ lang: 'sw', number: 1, title: 'X' }) });
  assert.equal(noSource.status, 400);
  const res = await fetch(base + '/hymns', { method: 'POST', headers: auth, body: form({ lang: 'sw', number: 5, title: 'Mfano', english_number: 108, words: 'a\n\nb', source: 'Test' }) });
  const h = await res.json();
  assert.equal(res.status, 200, JSON.stringify(h));
  assert.equal(h.english_title, 'Amazing Grace');
  assert.deepEqual(h.verses, ['a', 'b']);
  const dup = await fetch(base + '/hymns', { method: 'POST', headers: auth, body: form({ lang: 'sw', number: 5, title: 'Again', source: 'Test' }) });
  assert.equal(dup.status, 409);
  const list = await (await fetch(base + '/hymns?lang=sw', { headers: auth })).json();
  assert.equal(list[0].english_number, 108);
  const also = await (await fetch(base + '/hymns/english/108', { headers: auth })).json();
  assert.equal(also[0].lang, 'sw');
  const langs = await (await fetch(base + '/hymnal/languages')).json();
  assert.equal(langs.find((l) => l.code === 'sw').count, 1);
  assert.equal(langs.find((l) => l.code === 'en').count, 695);
});

test('members cannot add hymns', async () => {
  const reg = await (await fetch(base + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'singer', password: 'password123', display_name: 'Singer', email: 'singer@example.com' }) })).json();
  const res = await fetch(base + '/hymns', { method: 'POST', headers: { authorization: 'Bearer ' + reg.token }, body: form({ lang: 'fr', number: 1, title: 'X', source: 's' }) });
  assert.equal(res.status, 403);
});

test('admins add words and music to an English hymn, and add new English hymns', async () => {
  const admin = await login('admin', 'changeme123');
  const auth = { authorization: 'Bearer ' + admin };
  const png = new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' });
  const fd = form({ lang: 'en', number: 86, title: 'How Great Thou Art', english_number: 5, words: 'O Lord my God\n\nWhen through the woods', refrain: 'Then sings my soul', source: 'Used with permission' });
  fd.set('score', png, 'score.png');
  const res = await fetch(base + '/hymns', { method: 'POST', headers: auth, body: fd });
  const h = await res.json();
  assert.equal(res.status, 200, JSON.stringify(h));
  assert.equal(h.english_number, null, 'English hymns are not linked to another English number');
  assert.equal(h.verses.length, 2);
  assert.match(h.score_url, /^\/media\/scores\/.+\.png$/);
  const added = await fetch(base + '/hymns', { method: 'POST', headers: auth, body: form({ lang: 'en', number: 953, title: 'A New Hymn', words: 'v1', source: 'Own composition' }) });
  assert.equal(added.status, 200);
  const langs = await (await fetch(base + '/hymnal/languages')).json();
  assert.equal(langs.find((l) => l.code === 'en').count, 953);
  const link = await fetch(base + '/hymns', { method: 'POST', headers: auth, body: form({ lang: 'fr', number: 3, title: 'Nouveau', english_number: 953, source: 'Permission' }) });
  assert.equal((await link.json()).english_title, 'A New Hymn');
});

test('EGW Bible comments: bundled commentary for John 1, staff can add with a source', async () => {
  const admin = await login('admin', 'changeme123');
  const h = (t) => ({ 'content-type': 'application/json', authorization: 'Bearer ' + t });
  const john1 = await (await fetch(base + '/bible-notes/43/1', { headers: h(admin) })).json();
  assert.ok(john1.length >= 3);
  assert.equal(john1[0].verse_from, 1);
  assert.ok(john1.every((n) => n.starter && /^SDA Bible Commentary, vol\. 5, p\. \d+/.test(n.source)), 'bundled comments carry their source');
  const bad = await fetch(base + '/bible-notes', { method: 'POST', headers: h(admin), body: JSON.stringify({ book: 43, chapter: 3, verse_from: 16, text: 'x' }) });
  assert.equal(bad.status, 400, 'a source is required');
  const ok = await fetch(base + '/bible-notes', { method: 'POST', headers: h(admin), body: JSON.stringify({ book: 43, chapter: 3, verse_from: 16, text: 'A comment', source: 'DA 175' }) });
  assert.equal(ok.status, 200);
  const john3 = await (await fetch(base + '/bible-notes/43/3', { headers: h(admin) })).json();
  assert.equal(john3.filter((n) => !n.starter).length, 1);
  assert.equal(john3.find((n) => !n.starter).verse_to, 16);
});

test('a reader\'s own Bible notes are private; admin comments are shared', async () => {
  const h = (t) => ({ 'content-type': 'application/json', authorization: 'Bearer ' + t });
  const reg = async (u) => (await (await fetch(base + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: 'password123', display_name: u, email: u + '@example.com' }) })).json()).token;
  const ann = await reg('reader_ann'), ben = await reg('reader_ben');
  const admin = await login('admin', 'changeme123');
  const mine = await fetch(base + '/bible-notes', { method: 'POST', headers: h(ann), body: JSON.stringify({ book: 1, chapter: 1, verse_from: 1, text: 'My own thought', shared: true }) });
  assert.equal(mine.status, 200, 'a member needs no source for a private note');
  const note = await mine.json();
  assert.equal(note.mine, true, 'a member cannot share with everyone');
  await fetch(base + '/bible-notes', { method: 'POST', headers: h(admin), body: JSON.stringify({ book: 1, chapter: 1, verse_from: 2, text: 'For all', source: 'PP 44' }) });
  const forAnn = await (await fetch(base + '/bible-notes/1/1', { headers: h(ann) })).json();
  const forBen = await (await fetch(base + '/bible-notes/1/1', { headers: h(ben) })).json();
  assert.deepEqual(forAnn.filter((n) => !n.starter).map((n) => n.text).sort(), ['For all', 'My own thought']);
  assert.deepEqual(forBen.filter((n) => !n.starter).map((n) => n.text), ['For all']);
  assert.ok(forBen.some((n) => n.starter && n.title === 'A Reservoir of Means'), 'bundled EGW vol. 1 comments are shown');
  assert.equal((await fetch(base + '/bible-notes/' + note.id, { method: 'DELETE', headers: h(ben) })).status, 404, "others cannot touch it");
  const shared = forBen.find((n) => !n.starter);
  assert.equal((await fetch(base + '/bible-notes/' + shared.id, { method: 'DELETE', headers: h(ann) })).status, 403, 'members cannot delete shared comments');
  assert.equal((await fetch(base + '/bible-notes/' + note.id, { method: 'DELETE', headers: h(ann) })).status, 200);
});

test('the hymn list can include the words, for searching by a line', async () => {
  const token = await login('admin', 'changeme123');
  const h = { authorization: 'Bearer ' + token };
  const add = await fetch(base + '/hymns', { method: 'POST', headers: h, body: form({ lang: 'sw', number: '901', title: 'Wimbo wa Jaribio', words: 'Bwana ni mchungaji wangu\nsitapungukiwa\n\nMstari wa pili', source: 'Test, used with permission' }) });
  assert.ok(add.ok, await add.clone().text());
  const plain = await (await fetch(base + '/hymns?lang=sw', { headers: h })).json();
  assert.equal(plain.find((x) => x.number === 901).words, undefined);
  const withWords = await (await fetch(base + '/hymns?lang=sw&words=1', { headers: h })).json();
  assert.match(withWords.find((x) => x.number === 901).words, /mchungaji wangu[\s\S]*Mstari wa pili/);
});
