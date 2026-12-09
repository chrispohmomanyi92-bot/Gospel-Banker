// King James Version Bible reader. The text (public domain) is served as static
// files, one per book, so chapters you have read stay available offline.
import { api, esc, toast, state } from './app.js';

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

// EGW commentary: on by default; the reader can hide it and the choice is remembered.
const EGW_KEY = 'gb_bible_egw';
const egwOn = () => { try { return localStorage.getItem(EGW_KEY) !== 'off'; } catch { return true; } };
const setEgw = (on) => { try { localStorage.setItem(EGW_KEY, on ? 'on' : 'off'); } catch {} };
const isStaff = () => ['admin', 'moderator'].includes(state.user?.role);
const span = (n) => (n.verse_to > n.verse_from ? `${n.verse_from}–${n.verse_to}` : `${n.verse_from}`);

async function renderChapter(view, list, book, chapter) {
  const verse = Number(new URLSearchParams(location.hash.split('?')[1] || '').get('v')) || null;
  view.innerHTML = '<div class="page narrow"><div class="empty">Opening…</div></div>';
  const on = egwOn();
  const [text, notes] = await Promise.all([bookText(book.id), on ? api(`/bible-notes/${book.id}/${chapter}`).catch(() => []) : []]);
  const verses = text[chapter - 1] || [];
  saveLast(book.id, chapter, book.name);
  const prev = chapter > 1 ? [book.id, chapter - 1] : book.id > 1 ? [book.id - 1, list[book.id - 2].chapters] : null;
  const next = chapter < book.chapters ? [book.id, chapter + 1] : book.id < list.length ? [book.id + 1, 1] : null;
  const label = ([b, c]) => `${list[b - 1].name} ${c}`;
  const nav = `<div class="row chapter-nav">
    ${prev ? `<a class="btn ghost small" href="#/bible/${prev[0]}/${prev[1]}">‹ ${esc(label(prev))}</a>` : '<span></span>'}
    <span class="spacer"></span>
    ${next ? `<a class="btn ghost small" href="#/bible/${next[0]}/${next[1]}">${esc(label(next))} ›</a>` : ''}</div>`;
  const noted = new Set(notes.flatMap((n) => Array.from({ length: n.verse_to - n.verse_from + 1 }, (_, i) => n.verse_from + i)));
  const ref = `${book.name} ${chapter}`;
  const egwSearch = (r) => `https://egwwritings.org/search?query=${encodeURIComponent(r)}`;
  const noteHtml = (n) => `<article class="egw-note" data-from="${n.verse_from}" data-to="${n.verse_to}">
      <a class="egw-ref" href="#/bible/${book.id}/${chapter}?v=${n.verse_from}" data-jump="${n.verse_from}">${esc(ref)}:${span(n)}</a>
      ${n.title ? `<b class="egw-title">${esc(n.title)}</b>` : ''}
      <p>${esc(n.text)}</p>
      <div class="muted small egw-src">${esc(n.source)}${n.link ? ` · <a href="${esc(n.link)}" target="_blank" rel="noopener">Read the full comment ↗</a>` : ''}
        ${isStaff() && !n.starter ? ` · <button type="button" class="linkbtn" data-edit="${n.id}">Edit</button>` : ''}</div></article>`;
  view.innerHTML = `<div class="page bible-reader${on ? ' split' : ' narrow'}">
    <div class="row bible-top"><a href="#/bible" class="muted small" style="text-decoration:none">← Books</a><span class="spacer"></span>
      <button type="button" class="egw-toggle${on ? ' on' : ''}" id="egwToggle" aria-pressed="${on}">📜 EGW commentary: <b>${on ? 'On' : 'Off'}</b></button>
      <a href="#/bible/${book.id}" class="muted small" style="text-decoration:none">Chapters</a></div>
    <div class="bible-panes">
      <div class="scripture-pane" id="scrPane">
        <h2 style="margin:6px 0 2px">${esc(ref)}</h2>
        <div class="muted small" style="margin-bottom:10px">King James Version · tap a verse to share it${on ? ' or see its commentary' : ''}</div>
        ${refForm()}
        <div class="scripture">${verses.map((v, i) => `<p class="verse${verse === i + 1 ? ' hl' : ''}${on && noted.has(i + 1) ? ' has-note' : ''}" id="v${i + 1}" data-v="${i + 1}"><sup>${i + 1}</sup>${esc(v)}${on && noted.has(i + 1) ? '<span class="note-dot" title="EGW comment">📜</span>' : ''}</p>`).join('')}</div>
        ${nav}
        <div class="verse-bar" id="verseBar" hidden><b></b><button class="btn gold small" type="button">Share ↗</button></div>
      </div>
      ${on ? `<aside class="egw-pane" aria-label="Ellen G. White commentary">
        <div class="egw-head"><span>📜 <b>EGW</b> <span class="muted small" id="egwAt"></span></span><span class="spacer"></span>
          ${isStaff() ? '<button type="button" class="btn small gold" id="egwAdd">+ Add</button>' : ''}
          <button type="button" class="btn small ghost" id="egwHide" aria-label="Hide commentary">Hide ✕</button></div>
        <div class="egw-status muted small" id="egwStatus"></div>
        <div class="egw-list" id="egwList">${notes.length ? notes.map(noteHtml).join('') : `<div class="empty small-empty"><b>No EGW comments on ${esc(ref)} here yet</b>
          <p><a href="${egwSearch(ref)}" target="_blank" rel="noopener">Search EGW Writings for ${esc(ref)} ↗</a></p></div>`}
          ${notes.length ? `<p class="muted small egw-foot">Short excerpts from the Ellen G. White Comments in the SDA Bible Commentary. © Ellen G. White Estate. <a href="${egwSearch(ref)}" target="_blank" rel="noopener">More on ${esc(ref)} ↗</a></p>` : ''}</div>
      </aside>` : ''}
    </div></div>`;
  wireRefForm(view);
  const scr = $('#scrPane', view);
  const bar = $('#verseBar', view);
  $('#egwToggle', view).onclick = () => { setEgw(!on); renderChapter(view, list, book, chapter); };
  const hide = $('#egwHide', view);
  if (hide) hide.onclick = () => { setEgw(false); renderChapter(view, list, book, chapter); };

  // Keep the commentary beside the verse being read: the first verse in view (or the one tapped).
  let shown = null;
  const syncTo = (v, smooth = true) => {
    if (!on || !notes.length || v === shown) return;
    shown = v;
    $('#egwAt', view).textContent = `· ${ref}:${v}`;
    const cards = [...view.querySelectorAll('.egw-note')];
    cards.forEach((c) => c.classList.toggle('cur', Number(c.dataset.from) <= v && v <= Number(c.dataset.to)));
    const target = cards.find((c) => c.classList.contains('cur')) || cards.find((c) => Number(c.dataset.from) > v);
    const status = $('#egwStatus', view);
    status.textContent = cards.some((c) => c.classList.contains('cur')) ? '' : target ? `No comment on verse ${v}. Next: verse ${target.dataset.from}.` : `No comment on verse ${v}.`;
    const listEl = $('#egwList', view);
    if (target) listEl.scrollTo({ top: target.offsetTop - 4, behavior: smooth ? 'smooth' : 'auto' });
  };
  let ticking = false;
  let pinnedUntil = 0; // a tapped verse wins over the scroll position for a moment
  const onScroll = () => {
    if (ticking || Date.now() < pinnedUntil) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const top = scr.getBoundingClientRect().top + 8;
      const first = [...scr.querySelectorAll('.verse')].find((p) => p.getBoundingClientRect().bottom > top);
      if (first) syncTo(Number(first.dataset.v));
    });
  };
  if (on) scr.addEventListener('scroll', onScroll, { passive: true });

  if (verse) $(`#v${verse}`, view)?.scrollIntoView({ block: on ? 'start' : 'center' });
  syncTo(verse || 1, false);
  let picked = verse && verse <= verses.length ? verse : null;
  if (picked) { bar.hidden = false; $('b', bar).textContent = `${book.name} ${chapter}:${picked}`; }
  $('.scripture', view).onclick = (e) => {
    const p = e.target.closest('.verse');
    if (!p) return;
    view.querySelectorAll('.verse.hl').forEach((x) => x !== p && x.classList.remove('hl'));
    picked = p.classList.toggle('hl') ? Number(p.dataset.v) : null;
    bar.hidden = !picked;
    if (picked) { $('b', bar).textContent = `${book.name} ${chapter}:${picked}`; pinnedUntil = Date.now() + 800; shown = null; syncTo(picked); }
  };
  view.querySelectorAll('[data-jump]').forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    const p = $(`#v${a.dataset.jump}`, view);
    p?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }));
  $('button', bar).onclick = async () => {
    if (!picked) return;
    const r = `${book.name} ${chapter}:${picked}`;
    const body = `“${verses[picked - 1]}” (${r}, KJV). Shared from The Gospel Banker`;
    try {
      if (navigator.share) await navigator.share({ text: body });
      else { await navigator.clipboard.writeText(body); toast(`${r} copied. Paste it anywhere to share.`); }
    } catch { /* cancelled */ }
  };
  const reload = () => renderChapter(view, list, book, chapter);
  const add = $('#egwAdd', view);
  if (add) add.onclick = () => noteDialog(book, chapter, { verse_from: picked || shown || 1 }, reload);
  view.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => noteDialog(book, chapter, notes.find((n) => String(n.id) === b.dataset.edit), reload)));
}

function noteDialog(book, chapter, n, done) {
  const saved = Boolean(n?.id);
  const dlg = document.createElement('dialog');
  dlg.innerHTML = `<form><h3>${saved ? 'Edit' : 'Add'} EGW comment · ${esc(book.name)} ${chapter}</h3>
    <p class="muted small">The EGW Bible Commentary is copyrighted by the Ellen G. White Estate. Add short quotes with their reference, or longer text only if you have permission.</p>
    <div class="row"><label class="field" style="flex:1"><span>From verse</span><input type="number" name="verse_from" min="1" max="200" required value="${n?.verse_from ?? 1}"></label>
      <label class="field" style="flex:1"><span>To verse (optional)</span><input type="number" name="verse_to" min="1" max="200" value="${n?.verse_to && n.verse_to !== n.verse_from ? n.verse_to : ''}"></label></div>
    <label class="field"><span>Heading (optional)</span><input type="text" name="title" maxlength="160" value="${esc(n?.title || '')}" placeholder="e.g. The Eternity of Christ"></label>
    <label class="field"><span>Comment</span><textarea name="text" rows="6" required maxlength="6000">${esc(n?.text || '')}</textarea></label>
    <label class="field"><span>Source</span><input type="text" name="source" required maxlength="300" value="${esc(n?.source || '')}" placeholder="e.g. SDA Bible Commentary, vol. 5, p. 1126"></label>
    <label class="field"><span>Link to the full comment (optional)</span><input type="url" name="link" maxlength="500" value="${esc(n?.link || '')}" placeholder="https://egwwritings.org/…"></label>
    <div class="row">${saved ? '<button class="btn danger small" type="button" id="delNote">Delete</button>' : ''}<span class="spacer"></span>
      <button class="btn ghost" type="button" id="cancelNote">Cancel</button><button class="btn">${saved ? 'Save' : 'Add comment'}</button></div></form>`;
  document.body.append(dlg); dlg.showModal();
  dlg.onclose = () => dlg.remove();
  $('#cancelNote', dlg).onclick = () => dlg.close();
  const del = $('#delNote', dlg);
  if (del) del.onclick = async () => {
    if (!confirm('Delete this comment?')) return;
    try { await api('/bible-notes/' + n.id, { method: 'DELETE' }); dlg.close(); done(); } catch (err) { toast(err.message, true); }
  };
  $('form', dlg).onsubmit = async (e) => {
    e.preventDefault();
    const body = { ...Object.fromEntries(new FormData(e.target)), book: book.id, chapter };
    try { await api(saved ? '/bible-notes/' + n.id : '/bible-notes', { method: saved ? 'PUT' : 'POST', body }); dlg.close(); done(); toast('Comment saved.'); } catch (err) { toast(err.message, true); }
  };
}
