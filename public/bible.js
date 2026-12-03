// King James Version Bible reader. The text (public domain) is served as static
// files, one per book, so chapters you have read stay available offline.
import { esc, toast } from './app.js';

const $ = (sel, el = document) => el.querySelector(sel);
const BASE = '/bible/kjv';
const LAST_KEY = 'gb_bible_last';
let books = null;
const bookCache = new Map();

export async function bibleBooks() {
  if (!books) books = await fetch(`${BASE}/books.json`).then((r) => { if (!r.ok) throw new Error('Could not load the Bible.'); return r.json(); });
  return books;
}
async function bookText(id) {
  if (!bookCache.has(id)) {
    const p = fetch(`${BASE}/${id}.json`).then((r) => { if (!r.ok) throw new Error('Could not load this book.'); return r.json(); });
    bookCache.set(id, p);
    p.catch(() => bookCache.delete(id));
  }
  return bookCache.get(id);
}

export function lastRead() {
  try { return JSON.parse(localStorage.getItem(LAST_KEY) || 'null'); } catch { return null; }
}
const saveLast = (book, chapter, name) => { try { localStorage.setItem(LAST_KEY, JSON.stringify({ book, chapter, name })); } catch {} };

// "John 3:16", "1 cor 13", "ps 23:1-6", "Gen 1" -> { book, chapter, verse }
export async function parseRef(text) {
  const m = String(text).trim().toLowerCase().replace(/\s+/g, ' ').match(/^(\d\s?)?([a-z][a-z .]*?)\.?\s*(\d+)?(?:\s*[:.]\s*(\d+))?(?:\s*-\s*\d+)?$/);
  if (!m) return null;
  const name = ((m[1] || '').replace(/\s/g, '') + ' ' + m[2]).trim().replace(/\s+/g, ' ');
  const flat = name.replace(/[ .]/g, '');
  const list = await bibleBooks();
  const alias = { psalm: 'psalms', ps: 'psalms', song: 'song of solomon', songs: 'song of solomon', sos: 'song of solomon', jn: 'john', mt: 'matthew', mk: 'mark', lk: 'luke', rev: 'revelation', revelations: 'revelation', jas: 'james', phil: 'philippians', phm: 'philemon', jud: 'judges', judg: 'judges' };
  const target = (alias[flat] || name).replace(/[ .]/g, '');
  const b = list.find((x) => x.name.toLowerCase().replace(/ /g, '') === target)
    || list.find((x) => x.abbrev === target)
    || list.find((x) => x.name.toLowerCase().replace(/ /g, '').startsWith(target) && target.length >= 2);
  if (!b) return null;
  const chapter = Math.min(Math.max(Number(m[3]) || 1, 1), b.chapters);
  return { book: b.id, chapter, verse: Number(m[4]) || null };
}

export async function renderBible(view, args) {
  const [bookArg, chapterArg] = args;
  const list = await bibleBooks();
  if (!bookArg) return renderIndex(view, list);
  const book = list.find((b) => b.id === Number(bookArg));
  if (!book) { location.hash = '#/bible'; return; }
  if (!chapterArg) return renderChapters(view, book);
  return renderChapter(view, list, book, Math.min(Math.max(Number(chapterArg) || 1, 1), book.chapters));
}

function refForm() {
  return `<form class="row bible-go" id="bibleGo"><input type="search" name="ref" placeholder="Go to… e.g. John 3:16, Psalm 23" autocomplete="off" aria-label="Go to a Bible reference"><button class="btn">Go</button></form>`;
}
function wireRefForm(view) {
  $('#bibleGo', view).onsubmit = async (e) => {
    e.preventDefault();
    const ref = await parseRef(new FormData(e.target).get('ref'));
    if (!ref) return toast('Try a reference like "John 3:16" or "Psalm 23".', true);
    location.hash = `#/bible/${ref.book}/${ref.chapter}${ref.verse ? '?v=' + ref.verse : ''}`;
  };
}

function renderIndex(view, list) {
  const last = lastRead();
  const group = (t, label) => `<h3 class="bible-h">${label}</h3><div class="book-grid">${list.filter((b) => b.testament === t)
    .map((b) => `<a href="#/bible/${b.id}">${esc(b.name)}</a>`).join('')}</div>`;
  view.innerHTML = `<div class="page narrow">
    <a href="#/feed" class="muted small" style="text-decoration:none">← Home</a>
    <h2 style="margin:6px 0 2px">📖 Holy Bible</h2>
    <p class="muted" style="margin-top:0">King James Version</p>
    ${refForm()}
    ${last ? `<a class="card row continue" href="#/bible/${last.book}/${last.chapter}"><span style="font-size:1.5rem">🔖</span><div style="flex:1"><b>Continue reading</b><div class="muted small">${esc(last.name)} ${last.chapter}</div></div><span>›</span></a>` : ''}
    ${group('OT', 'Old Testament')}${group('NT', 'New Testament')}
    <p class="muted small">The King James Version is in the public domain.</p></div>`;
  wireRefForm(view);
}

function renderChapters(view, book) {
  view.innerHTML = `<div class="page narrow">
    <a href="#/bible" class="muted small" style="text-decoration:none">← All books</a>
    <h2 style="margin:6px 0 12px">${esc(book.name)}</h2>
    <div class="chapter-grid">${Array.from({ length: book.chapters }, (_, i) => `<a href="#/bible/${book.id}/${i + 1}">${i + 1}</a>`).join('')}</div></div>`;
}

async function renderChapter(view, list, book, chapter) {
  const verse = Number(new URLSearchParams(location.hash.split('?')[1] || '').get('v')) || null;
  view.innerHTML = '<div class="page narrow"><div class="empty">Opening…</div></div>';
  const text = await bookText(book.id);
  const verses = text[chapter - 1] || [];
  saveLast(book.id, chapter, book.name);
  const prev = chapter > 1 ? [book.id, chapter - 1] : book.id > 1 ? [book.id - 1, list[book.id - 2].chapters] : null;
  const next = chapter < book.chapters ? [book.id, chapter + 1] : book.id < list.length ? [book.id + 1, 1] : null;
  const label = ([b, c]) => `${list[b - 1].name} ${c}`;
  const nav = `<div class="row chapter-nav">
    ${prev ? `<a class="btn ghost small" href="#/bible/${prev[0]}/${prev[1]}">‹ ${esc(label(prev))}</a>` : '<span></span>'}
    <span class="spacer"></span>
    ${next ? `<a class="btn ghost small" href="#/bible/${next[0]}/${next[1]}">${esc(label(next))} ›</a>` : ''}</div>`;
  view.innerHTML = `<div class="page narrow bible-reader">
    <div class="row"><a href="#/bible" class="muted small" style="text-decoration:none">← Books</a><span class="spacer"></span><a href="#/bible/${book.id}" class="muted small" style="text-decoration:none">Chapters</a></div>
    <h2 style="margin:6px 0 2px">${esc(book.name)} ${chapter}</h2>
    <div class="muted small" style="margin-bottom:10px">King James Version · tap a verse to share it</div>
    ${refForm()}
    <div class="scripture">${verses.map((v, i) => `<p class="verse${verse === i + 1 ? ' hl' : ''}" id="v${i + 1}" data-v="${i + 1}"><sup>${i + 1}</sup>${esc(v)}</p>`).join('')}</div>
    ${nav}
    <div class="verse-bar" id="verseBar" hidden><b></b><button class="btn gold small" type="button">Share ↗</button></div></div>`;
  wireRefForm(view);
  if (verse) $(`#v${verse}`, view)?.scrollIntoView({ block: 'center' });
  const bar = $('#verseBar', view);
  let picked = verse && verse <= verses.length ? verse : null;
  if (picked) { bar.hidden = false; $('b', bar).textContent = `${book.name} ${chapter}:${picked}`; }
  $('.scripture', view).onclick = (e) => {
    const p = e.target.closest('.verse');
    if (!p) return;
    view.querySelectorAll('.verse.hl').forEach((x) => x !== p && x.classList.remove('hl'));
    picked = p.classList.toggle('hl') ? Number(p.dataset.v) : null;
    bar.hidden = !picked;
    if (picked) $('b', bar).textContent = `${book.name} ${chapter}:${picked}`;
  };
  $('button', bar).onclick = async () => {
    if (!picked) return;
    const ref = `${book.name} ${chapter}:${picked}`;
    const body = `“${verses[picked - 1]}” (${ref}, KJV). Shared from The Gospel Banker`;
    try {
      if (navigator.share) await navigator.share({ text: body });
      else { await navigator.clipboard.writeText(body); toast(`${ref} copied. Paste it anywhere to share.`); }
    } catch { /* cancelled */ }
  };
}
