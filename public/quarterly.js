// Sabbath School quarterly: this quarter's lessons, each week's daily readings with the
// full lesson text, and Bible texts that open in the app's KJV Bible.
// The Adult Sabbath School Bible Study Guide is © General Conference of SDA.
import { api, esc, toast } from './app.js';
import { parseRef, highlightSheet, hlStyle } from './bible.js';
import { swipeNav, takeSlideIn } from './hymnal.js';

const $ = (sel, el = document) => el.querySelector(sel);
const SAVED = 'gb_quarterly';
const CREDIT = 'Adult Sabbath School Bible Study Guide © General Conference of Seventh-day Adventists®.';
const DAYS = ['Sabbath', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

export const savedQuarterly = () => { try { return JSON.parse(localStorage.getItem(SAVED) || 'null'); } catch { return null; } };
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// The quarter for today. Falls back to the copy saved on this phone when offline,
// including the next quarter once it has started (it is saved in the last days of the old one).
const NEXT = 'gb_quarterly_next';
const readJson = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const FIRST_QUARTER = '2026-01'; // the oldest quarter the lesson source still has
export const prevQuarterId = (id) => { const [y, q] = id.split('-').map(Number); return q === 1 ? `${y - 1}-04` : `${y}-0${q - 1}`; };
export const nextQuarterId = (id) => { const [y, q] = id.split('-').map(Number); return q === 4 ? `${y + 1}-01` : `${y}-0${q + 1}`; };
const daysBetween = (a, b) => Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 864e5);

export async function loadQuarterly() {
  const day = localDay();
  const saved = savedQuarterly();
  if (saved && saved.start <= day && day <= saved.end && saved._at && Date.now() - saved._at < 12 * 3600e3) return saved;
  try {
    const q = await api(`/quarterly?today=${day}`);
    writeJson(SAVED, { ...q, _at: Date.now() });
    afterLoad(q, day);
    return q;
  } catch (err) {
    const next = readJson(NEXT);
    if (next && saved && day > saved.end && next.start <= day) { writeJson(SAVED, next); return next; }
    if (saved) return saved;
    throw err;
  }
}
// Save this quarter for offline reading and, in its last 10 days, the next one too,
// so the new lessons are on the phone on the first Sabbath even without internet.
function afterLoad(q, day) {
  saveQuarterOffline(q).then(async () => {
    if (daysBetween(day, q.end) > 10) return;
    const next = await api(`/quarterly?id=${nextQuarterId(q.id)}`).catch(() => null);
    if (next?.weeks?.length) { writeJson(NEXT, next); await saveQuarterOffline(next); }
  }).catch(() => {});
}

// The lesson that covers a day (or the next one, or the last one).
export function weekFor(q, day = localDay()) {
  return q.weeks.find((w) => w.start <= day && day <= w.end) || q.weeks.find((w) => w.start > day) || q.weeks[q.weeks.length - 1];
}
// Short line for the home tile.
export function homeLabel() {
  const q = savedQuarterly();
  const w = q && q.weeks?.length && weekFor(q);
  return w ? `Lesson ${w.n}` : 'Bible study guide';
}

const fmt = (iso, opts) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, opts);
const range = (a, b) => `${fmt(a, { month: 'short', day: 'numeric' })} – ${fmt(b, { month: 'short', day: 'numeric' })}`;

// "Dan. 2:28; Matt. 24:15, 16; 7:10" -> [{ text, ref }] where ref is the first verse to open.
export function splitRefs(text) {
  const out = [];
  let book = '';
  for (const raw of String(text || '').replace(/[–—]/g, '-').split(/\s*;\s*|\s*,\s*|\s+and\s+/)) {
    const t = raw.trim().replace(/\.$/, '');
    if (!t) continue;
    const m = t.match(/^((?:\d\s*)?[A-Za-z][A-Za-z. ]*?)\.?\s*(\d.*)?$/);
    if (m && /[a-z]/i.test(t)) { book = m[1]; out.push({ text: t, ref: `${m[1]} ${(m[2] || '1').split('-')[0]}` }); }
    else if (/:/.test(t) && book) out.push({ text: t, ref: `${book} ${t.split('-')[0]}` });
    else if (out.length) out[out.length - 1].text += `, ${t}`;
  }
  return out;
}
async function refLinks(text) {
  const parts = await Promise.all(splitRefs(text).map(async (p) => {
    const r = await parseRef(p.ref).catch(() => null);
    return r ? `<a class="q-ref" href="#/bible/${r.book}/${r.chapter}${r.verse ? '?v=' + r.verse : ''}">${esc(p.text)}</a>` : `<span class="q-ref plain">${esc(p.text)}</span>`;
  }));
  return parts.join('');
}

// A quarter by id (past quarters): online, or from this phone's saved copy.
async function loadById(id) {
  try { return await api(`/quarterly?id=${id}`); } catch (err) {
    const all = await cachedAll(id);
    if (all) return all;
    throw err;
  }
}
const ID_RE = /^\d{4}-0[1-4]$/;

// Routes: #/quarterly[/<week>[/<day>]] for the current quarter,
// #/quarterly/<YYYY-0Q>[/<week>[/<day>]] for a past one, #/quarterly/past for the list.
export async function renderQuarterly(view, args) {
  if (args[0] === 'past') return renderPast(view);
  const qid = ID_RE.test(args[0] || '') ? args[0] : null;
  if (qid) args = args.slice(1);
  view.innerHTML = '<div class="page narrow"><div class="empty">Loading the Sabbath School lesson…</div></div>';
  const current = await loadQuarterly();
  const q = qid && qid !== current.id ? await loadById(qid) : current;
  const base = q === current ? '#/quarterly' : `#/quarterly/${q.id}`;
  // ".../end" = the last day of that quarter (swiping back from the next quarter lands here).
  if (args[0] === 'end') { const lw = q.weeks[q.weeks.length - 1]; args = [String(lw.n), String(lw.days[lw.days.length - 1].n)]; }
  if (args[1]) return renderDay(view, q, base, Number(args[0]), Number(args[1]), current.id);
  const today = localDay();
  const now = q === current ? weekFor(q, today) : q.weeks[0];
  const w = q.weeks.find((x) => x.n === Number(args[0])) || now;
  const isNow = w === now;
  const [reading, memory] = await Promise.all([refLinks(w.reading), refLinks(w.memory_ref)]);
  const dayRow = (d) => {
    const on = d.date === today;
    return `<li class="${on ? 'today' : ''}"><a href="${base}/${w.n}/${d.n}"><span class="q-day">${DAYS[d.n - 1] || ''}<small>${d.date ? esc(fmt(d.date, { month: 'short', day: 'numeric' })) : ''}</small></span>
      <span class="q-dt">${esc(d.title)}${on ? ' <span class="tag">Today</span>' : ''}</span><span class="q-go">›</span></a></li>`;
  };
  view.innerHTML = `<div class="page narrow quarterly" style="--q:${esc(q.color)}">
    <div class="row q-top">${q === current ? '<a href="#/feed" class="muted small" style="text-decoration:none">← Home</a>' : '<a href="#/quarterly/past" class="muted small" style="text-decoration:none">← Past quarters</a>'}<span class="spacer"></span>
      ${q === current ? '<a class="q-notes-toggle" href="#/quarterly/past" style="text-decoration:none">🗂 Past quarters</a>' : '<a class="q-notes-toggle on" href="#/quarterly" style="text-decoration:none">This quarter ›</a>'}</div>
    <header class="q-cover" style="--q:${esc(q.color)}">
      <img src="/api/quarterly/${esc(q.id)}/cover.png" alt="Cover of ${esc(q.title)}" loading="lazy" onerror="this.remove()">
      <div class="q-cover-text">
        <div class="q-kicker">Adult Sabbath School<br>Bible Study Guide</div>
        <div class="q-dates">${esc(q.human_date.replace(/ · /g, ' | '))}</div>
        <h2>${esc(q.title)}</h2>
      </div>
    </header>
    <section class="card q-week">
      <div class="eyebrow">${isNow && q === current ? 'This week · ' : ''}Lesson ${w.n} · ${esc(range(w.start, w.end))}</div>
      <h3>${esc(w.title)}</h3>
      ${memory ? `<div class="q-line"><b>Memory text</b><div class="q-refs">${memory}</div></div>` : ''}
      ${reading ? `<div class="q-line"><b>Read for this week's study</b><div class="q-refs">${reading}</div></div>` : ''}
      <ol class="q-days">${w.days.map(dayRow).join('')}</ol>
      <div class="q-actions">
        <a class="btn" href="${base}/${w.n}/${(w.days.find((d) => d.date === today) || w.days[0] || { n: 1 }).n}">${w.days.some((d) => d.date === today) ? "Read today's lesson ›" : 'Start reading ›'}</a>
      </div>
      <p class="muted small" style="margin:8px 0 0">Tap a day to read it, or a Bible text to open it in the King James Version.</p>
    </section>
    ${q === current ? `<p class="offline-status small" data-ss-status>${statusLine(q.id)}</p>` : ''}
    <h3 class="bible-h">All lessons ${q === current ? 'this quarter' : 'in this quarter'}</h3>
    <div class="q-list">${q.weeks.map((x) => `<a class="card row ${x === now && q === current ? 'now' : ''} ${x === w ? 'open' : ''}" href="${base}/${x.n}">
      <span class="q-num">${x.n}</span><div style="flex:1;min-width:0"><b>${esc(x.title)}</b><div class="muted small">${esc(range(x.start, x.end))}${x === now && q === current ? ' · This week' : ''}</div></div><span>›</span></a>`).join('')}</div>
    <a class="btn ghost" href="#/quarterly/past" style="display:block;text-align:center;text-decoration:none;margin:4px 0 12px">🗂 Past quarters</a>
    <p class="muted small">${CREDIT}</p>
  </div>`;
  if (args[0]) $('.q-week', view)?.scrollIntoView({ block: 'start' });
  if (q === current) saveQuarterOffline(q).catch(() => {});
}

// ---------- offline copy of the whole quarter ----------
// One file per quarter (/api/quarterly/<id>/all) in the same "gospel-banker-library" cache as
// the Bible and EGW commentary, so it survives app updates. Old quarters are removed.
const LIBRARY = 'gospel-banker-library';
const OFF_KEY = 'gb_ss_offline'; // { "<quarter id>": saved time }
const allUrl = (id) => `/api/quarterly/${id}/all`;
const memAll = new Map();
let saving = null;
const offStatus = () => readJson(OFF_KEY) || {};

async function cachedAll(id) {
  if (memAll.has(id)) return memAll.get(id);
  if (!('caches' in window)) return null;
  try {
    const hit = await (await caches.open(LIBRARY)).match(allUrl(id));
    const all = hit ? await hit.json() : null;
    if (all) memAll.set(id, all);
    return all;
  } catch { return null; }
}
export async function saveQuarterOffline(q, { force = false } = {}) {
  if (!q?.id || !('caches' in window) || !navigator.onLine) return;
  if (!force && offStatus()[q.id]) return;
  if (saving) return saving;
  saving = (async () => {
    const cache = await caches.open(LIBRARY);
    const res = await fetch(allUrl(q.id));
    if (!res.ok) throw new Error('not saved');
    await cache.put(allUrl(q.id), res.clone());
    memAll.set(q.id, await res.json());
    await cache.add(`/api/quarterly/${q.id}/cover.png`).catch(() => {});
    // Keep only this quarter and the next one.
    const keep = [q.id, nextQuarterId(q.id), savedQuarterly()?.id].filter(Boolean);
    for (const req of await cache.keys()) {
      const m = new URL(req.url).pathname.match(/^\/api\/quarterly\/(\d{4}-0\d)\//);
      if (m && !keep.includes(m[1])) await cache.delete(req);
    }
    const st = offStatus();
    for (const k of Object.keys(st)) if (!keep.includes(k)) delete st[k];
    writeJson(OFF_KEY, { ...st, [q.id]: Date.now() });
    document.querySelectorAll('[data-ss-status]').forEach((el) => { el.textContent = statusLine(q.id); });
  })().finally(() => { saving = null; });
  return saving;
}
const statusLine = (id) => ('caches' in window ? (offStatus()[id] ? '✓ Whole quarter saved on this phone. Works without internet.' : '⬇️ Saving this quarter for offline reading…') : '');

async function lessonDay(id, w, d) {
  const all = await cachedAll(id);
  const hit = all?.days?.find((x) => x.week === w && x.day === d);
  if (hit) return hit;
  return api(`/quarterly/${id}/${w}/${d}`);
}

// ---------- highlights and my notes (kept on this phone) ----------
const HL = 'gb_ss_hl', NOTES = 'gb_ss_notes', NOTES_ON = 'gb_ss_notes_on';
const pageKey = (id, w, d) => `${id}:${w}:${d}`;
const getMarks = (store, key) => (readJson(store) || {})[key] || {};
function setMarks(store, key, marks) {
  const all = readJson(store) || {};
  if (Object.keys(marks).length) all[key] = marks; else delete all[key];
  writeJson(store, all);
}
const notesShown = () => localStorage.getItem(NOTES_ON) !== '0';
const noteBox = (p, text) => `<aside class="q-note" data-note="${p}"${notesShown() ? '' : ' hidden'}><span class="q-note-tag">📝 My note</span><p>${esc(text).replace(/\n/g, '<br>')}</p></aside>`;

function noteDialog(text, onSave) {
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet q-note-dlg';
  // Save sits at the top, so the phone keyboard can never hide it.
  dlg.innerHTML = `<form method="dialog"><div class="sheet-head"><button type="button" class="btn ghost small" data-cancel>Cancel</button><h3>${text ? 'Edit my note' : 'Add a note'}</h3><button class="btn small" data-save>Save</button></div>
    <p class="muted small" style="margin:0 0 8px">Only you can see your notes. They are saved on this phone.</p>
    <textarea name="t" rows="6" maxlength="4000" placeholder="Write your thoughts on this paragraph…">${esc(text || '')}</textarea>
    ${text ? '<div class="row" style="margin-top:10px"><button type="button" class="btn ghost small" data-del>🗑 Delete note</button></div>' : ''}</form>`;
  const ta = dlg.querySelector('textarea');
  dlg.querySelector('[data-cancel]').onclick = () => dlg.close();
  dlg.querySelector('[data-del]')?.addEventListener('click', () => { dlg.close(); onSave(''); });
  dlg.querySelector('form').onsubmit = (e) => { e.preventDefault(); dlg.close(); onSave(ta.value.trim()); };
  document.body.append(dlg); dlg.showModal(); ta.focus();
  dlg.onclose = () => dlg.remove();
}

// The lesson Markdown -> HTML. Text is escaped first; only the few marks lessons use are kept.
function inline(t) {
  return t
    .replace(/`([^`]+)`/g, '<span class="q-ask">$1</span>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[\s(“"])_([^_]+)_(?=[\s.,;:!?)”"]|$)/g, '$1<i>$2</i>')
    .replace(/(^|[\s(“"])\*([^*\s][^*]*)\*(?=[\s.,;:!?)”"]|$)/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\\\n/g, '<br>').replace(/\\$/gm, '');
}
export function lessonHtml(md) {
  const src = String(md).replace(/\r/g, '').replace(/<p>(.*?)<\/p>/g, '**$1**').replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  const blocks = src.split(/\n{2,}/);
  return blocks.map((block, k) => {
    const b = block.trim();
    if (!b) return '';
    if (/^#+\s+Read for This Week/i.test(b)) { const refs = (blocks[k + 1] || '').trim(); blocks[k + 1] = ''; return `<p class="q-readfor"><b>Read for This Week’s Study:</b> <i>${inline(esc(refs))}</i></p>`; }
    if (/^_\*?Study this week/i.test(b)) return `<p class="q-prepare">${inline(esc(b.replace(/^_\*?/, '*').replace(/_$/, '')))}</p>`;
    if (/^-{3,}$/.test(b)) return '<hr>';
    const h = b.match(/^(#{1,6})\s+(.*)$/);
    if (h && !b.includes('\n')) return `<h4 class="q-h">${inline(esc(h[2]))}</h4>`;
    if (/^>/.test(b)) return `<p class="q-memory">${b.split('\n').map((l) => inline(esc(l.replace(/^>\s?/, '')))).filter(Boolean).join(' ')}</p>`;
    if (/^`[^`]+`$/.test(b)) return `<p class="q-question">${inline(esc(b.slice(1, -1)))}</p>`;
    if (b.split('\n').every((l) => /^\s*(\d+\.|[-*])\s+/.test(l))) {
      const ol = /^\s*\d+\./.test(b);
      return `<${ol ? 'ol' : 'ul'}>${b.split('\n').map((l) => `<li>${inline(esc(l.replace(/^\s*(\d+\.|[-*])\s+/, '')))}</li>`).join('')}</${ol ? 'ol' : 'ul'}>`;
    }
    const n = b.match(/^(\d+)\.\s+([\s\S]*)$/);
    if (n) return `<p class="q-numbered"><b>${n[1]}.</b> ${inline(esc(n[2]))}</p>`;
    return `<p>${inline(esc(b))}</p>`;
  }).join('\n');
}
// Turn Bible references in the text ("Dan. 2:38", "Matt. 24:15, 16", "1 John 1:9") into links.
async function linkRefs(html) {
  const re = /\b((?:[1-3]\s)?[A-Z][a-z]{1,14}\.?)\s(\d{1,3}):(\d{1,3})/g;
  const books = new Map();
  for (const m of html.matchAll(re)) if (!books.has(m[1])) books.set(m[1], null);
  await Promise.all([...books.keys()].map(async (name) => {
    const plain = name.replace(/\.$/, '').replace(/\s/g, '').toLowerCase();
    if (plain.length < 3 && !/^[1-3]/.test(name)) return;
    const r = await parseRef(`${name} 1:1`).catch(() => null);
    if (r) books.set(name, r.book);
  }));
  // Only outside tags.
  return html.split(/(<[^>]+>)/).map((part) => part.startsWith('<') ? part : part.replace(re, (all, name, c, v) => {
    const b = books.get(name);
    return b ? `<a class="q-inref" href="#/bible/${b}/${c}?v=${v}">${all}</a>` : all;
  })).join('');
}

// Wrap each sentence of a paragraph in spans with data-s="<paragraph>.<sentence>", so a
// sentence can be picked and highlighted. A sentence can run across links and italics, so
// each piece of text gets its own span with the same id.
const SENT_END = /[.!?]["”’')\]]*\s+(?=["“‘(\[]?[A-Z])/g;
function splitSentences(el, p) {
  let n = 0;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((node, k) => {
    const t = node.nodeValue;
    if (!t.trim()) return;
    const frag = document.createDocumentFragment();
    let last = 0;
    const cut = (end, bump) => {
      if (end > last) { const sp = document.createElement('span'); sp.dataset.s = `${p}.${n}`; sp.textContent = t.slice(last, end); frag.append(sp); }
      last = end; if (bump) n++;
    };
    for (const m of t.matchAll(SENT_END)) cut(m.index + m[0].length, true);
    // Text ending a sentence right before the next piece (e.g. before a link) starts a new one.
    const ends = /[.!?]["”’')\]]*\s+$/.test(t) && k < nodes.length - 1 && /^\s*["“‘(\[]?[A-Z]/.test(nodes[k + 1].nodeValue);
    cut(t.length, ends);
    node.replaceWith(frag);
  });
}

let dayNav = null;
document.addEventListener('keydown', (e) => {
  if (!dayNav || !/^#\/quarterly\/(\d{4}-0\d\/)?\d+\/\d+/.test(location.hash)) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]') || e.altKey || e.ctrlKey || e.metaKey) return;
  const to = e.key === 'ArrowLeft' ? dayNav.prev : e.key === 'ArrowRight' ? dayNav.next : null;
  if (to) { e.preventDefault(); location.hash = to; }
});

// Bible texts in a lesson open in the KJV, the version the lesson quotes, even when the
// reader has picked Kiswahili for the Bible. The KJV is saved on the phone, so this works offline.
document.addEventListener('click', (e) => {
  if (e.target.closest?.('a.q-ref, a.q-inref')) { try { sessionStorage.setItem('gb_bible_kjv', '1'); } catch {} }
}, true);

// ---------- reading place ----------
// Remembers which paragraph was on screen (and how far down) for each lesson day, so
// coming back from a Bible text, or the next time it opens, lands on the same paragraph.
const POS = 'gb_ss_pos', RETURN = 'gb_ss_return';
const scrollerOf = (view) => (view.scrollHeight > view.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(view).overflowY) ? view : document.scrollingElement);
function keepReadingPlace(view, text, label) {
  const hash = location.hash.split('?')[0];
  const scroller = scrollerOf(view);
  const top0 = () => (scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top);
  const save = () => {
    if (!text.isConnected || location.hash.split('?')[0] !== hash) return;
    const els = [...text.querySelectorAll('[data-p]')];
    const el = els.find((e) => e.getBoundingClientRect().bottom > top0() + 70) || els[0];
    if (!el) return;
    const all = readJson(POS) || {};
    all[hash] = { p: el.dataset.p, off: el.getBoundingClientRect().top - top0(), at: Date.now() };
    // Keep the 60 most recent days only.
    const keys = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
    for (const k of keys.slice(60)) delete all[k];
    writeJson(POS, all);
  };
  // Go back to the saved paragraph.
  const pos = (readJson(POS) || {})[hash];
  const el = pos && text.querySelector(`[data-p="${pos.p}"]`);
  if (el) requestAnimationFrame(() => { scroller.scrollTop += el.getBoundingClientRect().top - top0() - pos.off; });
  sessionStorage.removeItem(RETURN);
  let t = 0;
  const onScroll = () => { if (!text.isConnected) return (scroller === document.scrollingElement ? window : scroller).removeEventListener('scroll', onScroll); clearTimeout(t); t = setTimeout(save, 250); };
  (scroller === document.scrollingElement ? window : scroller).addEventListener('scroll', onScroll, { passive: true });
  // Opening a Bible text: save the place now and let the Bible page offer a way back.
  text.addEventListener('click', (e) => {
    if (!e.target.closest('a.q-inref')) return;
    save();
    try { sessionStorage.setItem(RETURN, JSON.stringify({ hash, label })); } catch {}
  }, true);
}

async function renderDay(view, q, base, wn, dn, currentId) {
  const w = q.weeks.find((x) => x.n === wn);
  if (!w) { location.hash = base; return; }
  const day = await lessonDay(q.id, wn, dn);
  const key = pageKey(q.id, wn, dn);
  const hl = getMarks(HL, key), notes = getMarks(NOTES, key);
  // Every paragraph, question and heading gets a number, used for its highlight and note.
  const tmp = document.createElement('div');
  tmp.innerHTML = await linkRefs(lessonHtml(day.md));
  [...tmp.children].filter((el) => el.tagName !== 'HR').forEach((el, i) => {
    el.dataset.p = i;
    splitSentences(el, i);
    if (hl[i]) el.dataset.hl = hl[i]; // older whole-paragraph highlight
    el.querySelectorAll('[data-s]').forEach((sp) => { if (hl[sp.dataset.s]) sp.dataset.hl = hl[sp.dataset.s]; });
    if (notes[i]) el.insertAdjacentHTML('afterend', noteBox(i, notes[i]));
  });
  const flat = q.weeks.flatMap((x) => x.days.map((d) => ({ w: x.n, d: d.n, title: d.title })));
  const i = flat.findIndex((x) => x.w === wn && x.d === dn);
  // Within the quarter, or on into the next / back into the previous quarter.
  const qBase = (id) => (id === currentId ? '#/quarterly' : `#/quarterly/${id}`);
  const nextQ = nextQuarterId(q.id), prevQ = prevQuarterId(q.id);
  const nextOk = nextQ <= currentId || readJson(NEXT)?.id === nextQ;
  const prevOk = prevQ >= FIRST_QUARTER;
  const prev = flat[i - 1] ? { href: `${base}/${flat[i - 1].w}/${flat[i - 1].d}`, label: DAYS[flat[i - 1].d - 1] }
    : prevOk ? { href: `${qBase(prevQ)}/end`, label: 'Previous quarter' } : null;
  const next = flat[i + 1] ? { href: `${base}/${flat[i + 1].w}/${flat[i + 1].d}`, label: DAYS[flat[i + 1].d - 1] }
    : nextOk ? { href: `${qBase(nextQ)}/1/1`, label: 'Next quarter' } : null;
  const navLink = (x, label) => x ? `<a class="btn ghost small" href="${x.href}">${label}</a>` : '<span></span>';
  const dayName = dn === 1 ? 'Sabbath Afternoon' : DAYS[dn - 1] || '';
  const longDate = day.date ? fmt(day.date, { month: 'long', day: 'numeric' }) : '';
  const count = Object.keys(notes).length;
  view.innerHTML = `<div class="page narrow quarterly q-reader" style="--q:${esc(q.color)};${hlStyle}">
    <div class="row q-top"><a href="${base}/${wn}" class="muted small" style="text-decoration:none">← Lesson ${wn}</a>
      <span class="q-top-btns"><button type="button" class="q-notes-toggle on" id="lessonPick">📑 Lessons ▾</button>
      <button type="button" class="q-notes-toggle${notesShown() ? ' on' : ''}" id="notesToggle" aria-pressed="${notesShown()}">📝 Notes${count ? ` (${count})` : ''}: <b>${notesShown() ? 'Shown' : 'Hidden'}</b></button></span></div>
    <article class="q-sheet">
      <div class="q-runhead"><span>${dayName}${day.date === localDay() ? ' · Today' : ''}</span><span>${esc(longDate)}</span></div>
      ${dn === 1 ? `<div class="q-lessonno"><span>Lesson ${wn}</span><i>*${esc(range(w.start, w.end).replace(/ – /, '–'))}</i></div>` : ''}
      <h2 class="q-title">${esc(day.title)}</h2>
      <div class="q-text" id="qText">${tmp.innerHTML}</div>
    </article>
    <p class="muted small" style="margin:8px 2px 0">Swipe left or right for the next or previous day. Tap a sentence to highlight it or to write your own note under its paragraph.</p>
    <div class="row q-nav">${navLink(prev, `‹ ${prev?.label || ''}`)}${navLink(next, `${next?.label || ''} ›`)}</div>
    <p class="muted small">${CREDIT}</p>
    <div class="verse-bar q-bar" id="qBar" hidden><div class="vb-top"><b></b><span class="spacer"></span>
      <button class="btn small hl-open" type="button" data-hlopen>🖍 Highlight</button><button class="btn small hl-open" type="button" data-para title="Pick the whole paragraph">¶ All</button><button class="btn small hl-open" type="button" data-note-add>📝 Note</button>
      <button type="button" class="vb-x" data-clear aria-label="Clear selection">✕</button></div></div>
  </div>`;
  const text = $('#qText', view), bar = $('#qBar', view);
  keepReadingPlace(view, text, `${dayName}, Lesson ${wn}`);
  $('#lessonPick', view).onclick = () => lessonPicker(q, base, wn, dn);
  fitOneLine($('.q-top', view));
  // Swipe the page (or use the arrow keys on a computer) for the next or previous day.
  const sheet = $('.q-sheet', view);
  dayNav = { prev: prev?.href, next: next?.href };
  swipeNav(sheet, dayNav);
  const from = takeSlideIn();
  if (from) sheet.classList.add('slide-in-' + from);
  const asks = text.querySelectorAll('.q-question');
  if (asks.length > 1 && dn > 1 && dn < 7) asks[asks.length - 1].classList.add('q-apply');
  // Picked sentences, as "paragraph.sentence" ids.
  const picked = new Set();
  const paraOf = (id) => id.split('.')[0];
  const refresh = () => {
    text.querySelectorAll('[data-s]').forEach((sp) => sp.classList.toggle('picked', picked.has(sp.dataset.s)));
    const paras = new Set([...picked].map(paraOf));
    bar.hidden = !picked.size;
    $('b', bar).textContent = `✓ ${picked.size}`;
    // A "write a note here" button right under the paragraph that was tapped.
    text.querySelectorAll('.q-gap').forEach((g) => g.remove());
    const lastP = [...paras].pop();
    if (lastP != null) {
      const at = text.querySelector(`.q-note[data-note="${lastP}"]`) || text.querySelector(`[data-p="${lastP}"]`);
      at.insertAdjacentHTML('afterend', `<button type="button" class="q-gap" data-gap="${lastP}">📝 ${notes[lastP] ? 'Edit my note here' : 'Write a note here'}</button>`);
    }
  };
  text.onclick = (e) => {
    if (e.target.closest('a')) return;
    const gap = e.target.closest('.q-gap');
    if (gap) { picked.clear(); refresh(); return editNote(gap.dataset.gap); }
    const note = e.target.closest('.q-note');
    if (note) return editNote(note.dataset.note);
    const sp = e.target.closest('[data-s]');
    if (!sp) return;
    const id = sp.dataset.s;
    picked.has(id) ? picked.delete(id) : picked.add(id);
    refresh();
  };
  $('[data-clear]', bar).onclick = () => { picked.clear(); refresh(); };
  // Pick every sentence of the paragraphs already touched.
  $('[data-para]', bar).onclick = () => {
    for (const p of new Set([...picked].map(paraOf))) text.querySelectorAll(`[data-p="${p}"] [data-s]`).forEach((sp) => picked.add(sp.dataset.s));
    refresh();
  };
  $('[data-hlopen]', bar).onclick = () => {
    const now = picked.size === 1 ? hl[[...picked][0]] || hl[paraOf([...picked][0])] || '' : '';
    highlightSheet(`${dayName}, Lesson ${wn}`, now, (colour) => {
      for (const id of picked) {
        const p = paraOf(id);
        // A whole-paragraph mark from before becomes marks on each of its sentences.
        if (hl[p]) {
          text.querySelectorAll(`[data-p="${p}"] [data-s]`).forEach((sp) => { hl[sp.dataset.s] = hl[sp.dataset.s] || hl[p]; sp.dataset.hl = hl[sp.dataset.s]; });
          delete hl[p]; delete text.querySelector(`[data-p="${p}"]`).dataset.hl;
        }
        if (colour) hl[id] = colour; else delete hl[id];
        text.querySelectorAll(`[data-s="${id}"]`).forEach((sp) => { if (colour) sp.dataset.hl = colour; else delete sp.dataset.hl; });
      }
      setMarks(HL, key, hl);
      picked.clear(); refresh();
    });
  };
  const editNote = (p) => noteDialog(notes[p] || '', (val) => {
    if (val) notes[p] = val; else delete notes[p];
    setMarks(NOTES, key, notes);
    if (val && !notesShown()) localStorage.setItem(NOTES_ON, '1');
    if (val) toast('Note saved.');
    renderDay(view, q, base, wn, dn);
  });
  $('[data-note-add]', bar).onclick = () => { const p = paraOf([...picked].pop()); picked.clear(); refresh(); editNote(p); };
  $('#notesToggle', view).onclick = () => {
    localStorage.setItem(NOTES_ON, notesShown() ? '0' : '1');
    const on = notesShown(), t = $('#notesToggle', view);
    text.querySelectorAll('.q-note').forEach((n) => { n.hidden = !on; });
    t.classList.toggle('on', on); t.setAttribute('aria-pressed', on); $('b', t).textContent = on ? 'Shown' : 'Hidden';
  };
}

// ---------- past quarters ----------
async function renderPast(view) {
  view.innerHTML = '<div class="page narrow"><div class="empty">Loading past quarters…</div></div>';
  const current = await loadQuarterly().catch(() => null);
  let list = [];
  try { list = await api(`/quarterly/list?today=${localDay()}`); } catch {}
  const past = list.filter((x) => x.id !== current?.id);
  view.innerHTML = `<div class="page narrow quarterly">
    <a href="#/quarterly" class="muted small" style="text-decoration:none">← This quarter</a>
    <h2 style="margin:6px 0 2px">🗂 Past quarters</h2>
    <p class="muted" style="margin-top:0">Open any earlier Sabbath School quarter and read its lessons.</p>
    ${past.length ? `<div class="q-past">${past.map((x) => `<a class="q-past-item" href="#/quarterly/${esc(x.id)}" style="--q:${esc(x.color)}">
      <img src="/api/quarterly/${esc(x.id)}/cover.png" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
      <div><div class="q-past-date">${esc(x.human_date.replace(/ · /g, ' | '))}</div><b>${esc(x.title)}</b><div class="muted small">${x.lessons} lessons</div></div><span>›</span></a>`).join('')}</div>`
      : `<div class="empty">${navigator.onLine ? 'No past quarters yet.' : 'Connect to the internet to see past quarters.'}</div>`}
    <p class="muted small">${CREDIT}</p>
  </div>`;
}

// Lesson picker: pick a lesson of this quarter, then a day. Opens on the lesson being read.
// Keep the top row (back link, Lessons, Notes) on one line, even with a large phone
// text size: shrink the whole row just enough to fit instead of wrapping.
function fitOneLine(row) {
  const fit = () => {
    if (!row.isConnected) { removeEventListener('resize', fit); return; }
    row.style.zoom = '';
    const need = [...row.children].reduce((w, c) => w + c.getBoundingClientRect().width, 0) + 6 * (row.children.length - 1);
    const have = row.clientWidth;
    if (need > have) row.style.zoom = Math.max(0.6, Math.floor((have / need) * 100) / 100);
  };
  requestAnimationFrame(fit);
  addEventListener('resize', fit);
}

function lessonPicker(q, base, wn, dn) {
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet q-picker';
  const today = localDay();
  const go = (w, d) => { dlg.close(); location.hash = `${base}/${w}/${d}`; };
  const showLessons = () => {
    dlg.innerHTML = `<div class="sheet-head"><h3>Choose a lesson</h3><button class="btn small ghost" type="button" data-close>Close</button></div>
      <p class="muted small" style="margin:0 0 8px">${esc(q.title)} · ${esc(q.human_date.replace(/ · /g, ', '))}</p>
      <div class="q-pick-list">${q.weeks.map((w) => `<button type="button" data-w="${w.n}" class="${w.n === wn ? 'on' : ''}">
        <span class="q-num">${w.n}</span><span class="q-pick-t"><b>${esc(w.title)}</b><small>${esc(range(w.start, w.end))}${w.start <= today && today <= w.end ? ' · This week' : ''}</small></span><span>›</span></button>`).join('')}</div>
      <a class="btn ghost small" href="#/quarterly/past" data-close style="display:block;text-align:center;text-decoration:none;margin-top:10px">🗂 Other quarters</a>`;
    dlg.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => dlg.close()));
    dlg.querySelectorAll('[data-w]').forEach((b) => (b.onclick = () => showDays(q.weeks.find((w) => w.n === Number(b.dataset.w)))));
    dlg.querySelector('.on')?.scrollIntoView({ block: 'center' });
  };
  const showDays = (w) => {
    dlg.innerHTML = `<div class="sheet-head"><button class="btn small ghost" type="button" data-back>‹ Lessons</button><h3>Lesson ${w.n}</h3><button class="btn small ghost" type="button" data-close>Close</button></div>
      <p style="margin:0 0 8px"><b>${esc(w.title)}</b></p>
      <div class="q-pick-list">${w.days.map((d) => `<button type="button" data-d="${d.n}" class="${w.n === wn && d.n === dn ? 'on' : ''}">
        <span class="q-pick-day">${d.n === 1 ? 'Sabbath' : DAYS[d.n - 1]}<small>${d.date ? esc(fmt(d.date, { month: 'short', day: 'numeric' })) : ''}</small></span><span class="q-pick-t">${esc(d.title)}${d.date === today ? ' <span class="tag">Today</span>' : ''}</span><span>›</span></button>`).join('')}</div>`;
    dlg.querySelector('[data-close]').onclick = () => dlg.close();
    dlg.querySelector('[data-back]').onclick = showLessons;
    dlg.querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => go(w.n, Number(b.dataset.d))));
  };
  showLessons();
  document.body.append(dlg); dlg.showModal();
  dlg.querySelector('.on')?.scrollIntoView({ block: 'center' });
  dlg.onclose = () => dlg.remove();
  dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); };
}
