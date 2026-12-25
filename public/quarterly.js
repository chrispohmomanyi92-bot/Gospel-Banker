// Sabbath School quarterly: this quarter's lessons, each week's daily readings with the
// full lesson text, and Bible texts that open in the app's KJV Bible.
// The Adult Sabbath School Bible Study Guide is © General Conference of SDA.
import { api, esc } from './app.js';
import { parseRef } from './bible.js';

const $ = (sel, el = document) => el.querySelector(sel);
const SAVED = 'gb_quarterly';
const CREDIT = 'Adult Sabbath School Bible Study Guide © General Conference of Seventh-day Adventists®.';
const DAYS = ['Sabbath', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

export const savedQuarterly = () => { try { return JSON.parse(localStorage.getItem(SAVED) || 'null'); } catch { return null; } };
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// The quarter for today. Falls back to the copy saved on this phone when offline.
export async function loadQuarterly() {
  const day = localDay();
  const saved = savedQuarterly();
  if (saved && saved.start <= day && day <= saved.end && saved._at && Date.now() - saved._at < 12 * 3600e3) return saved;
  try {
    const q = await api(`/quarterly?today=${day}`);
    try { localStorage.setItem(SAVED, JSON.stringify({ ...q, _at: Date.now() })); } catch {}
    return q;
  } catch (err) {
    if (saved) return saved;
    throw err;
  }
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

export async function renderQuarterly(view, args) {
  if (args[1]) return renderDay(view, Number(args[0]), Number(args[1]));
  view.innerHTML = '<div class="page narrow"><div class="empty">Loading the Sabbath School lesson…</div></div>';
  const q = await loadQuarterly();
  const today = localDay();
  const now = weekFor(q, today);
  const w = q.weeks.find((x) => x.n === Number(args[0])) || now;
  const isNow = w === now;
  const [reading, memory] = await Promise.all([refLinks(w.reading), refLinks(w.memory_ref)]);
  const dayRow = (d) => {
    const on = d.date === today;
    return `<li class="${on ? 'today' : ''}"><a href="#/quarterly/${w.n}/${d.n}"><span class="q-day">${DAYS[d.n - 1] || ''}<small>${d.date ? esc(fmt(d.date, { month: 'short', day: 'numeric' })) : ''}</small></span>
      <span class="q-dt">${esc(d.title)}${on ? ' <span class="tag">Today</span>' : ''}</span><span class="q-go">›</span></a></li>`;
  };
  view.innerHTML = `<div class="page narrow quarterly" style="--q:${esc(q.color)}">
    <a href="#/feed" class="muted small" style="text-decoration:none">← Home</a>
    <header class="q-cover" style="--q:${esc(q.color)}">
      <img src="/api/quarterly/${esc(q.id)}/cover.png" alt="Cover of ${esc(q.title)}" loading="lazy" onerror="this.remove()">
      <div class="q-cover-text">
        <div class="q-kicker">Adult Sabbath School<br>Bible Study Guide</div>
        <div class="q-dates">${esc(q.human_date.replace(/ · /g, ' | '))}</div>
        <h2>${esc(q.title)}</h2>
      </div>
    </header>
    <section class="card q-week">
      <div class="eyebrow">${isNow ? 'This week' : 'Lesson'} · Lesson ${w.n} · ${esc(range(w.start, w.end))}</div>
      <h3>${esc(w.title)}</h3>
      ${memory ? `<div class="q-line"><b>Memory text</b><div class="q-refs">${memory}</div></div>` : ''}
      ${reading ? `<div class="q-line"><b>Read for this week's study</b><div class="q-refs">${reading}</div></div>` : ''}
      <ol class="q-days">${w.days.map(dayRow).join('')}</ol>
      <div class="q-actions">
        <a class="btn" href="#/quarterly/${w.n}/${(w.days.find((d) => d.date === today) || w.days[0] || { n: 1 }).n}">${w.days.some((d) => d.date === today) ? "Read today's lesson ›" : 'Start reading ›'}</a>
      </div>
      <p class="muted small" style="margin:8px 0 0">Tap a day to read it, or a Bible text to open it in the King James Version.</p>
    </section>
    <h3 class="bible-h">All lessons this quarter</h3>
    <div class="q-list">${q.weeks.map((x) => `<a class="card row ${x === now ? 'now' : ''} ${x === w ? 'open' : ''}" href="#/quarterly/${x.n}">
      <span class="q-num">${x.n}</span><div style="flex:1;min-width:0"><b>${esc(x.title)}</b><div class="muted small">${esc(range(x.start, x.end))}${x === now ? ' · This week' : ''}</div></div><span>›</span></a>`).join('')}</div>
    <p class="muted small">${CREDIT}</p>
  </div>`;
  if (args[0]) $('.q-week', view)?.scrollIntoView({ block: 'start' });
  saveWeekOffline(q, now);
}

// ---------- one day's lesson ----------
const dayKey = (id, w, d) => `gb_ss_${id}_${w}_${d}`;
async function lessonDay(id, w, d) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(dayKey(id, w, d)) || 'null'); } catch {}
  if (saved) return saved;
  const day = await api(`/quarterly/${id}/${w}/${d}`);
  try { localStorage.setItem(dayKey(id, w, d), JSON.stringify(day)); } catch {}
  return day;
}
// Keep this week's seven days on the phone so they can be read offline; drop older ones.
async function saveWeekOffline(q, w) {
  if (!w || !navigator.onLine) return;
  try {
    const keep = new Set(w.days.map((d) => dayKey(q.id, w.n, d.n)));
    for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k?.startsWith('gb_ss_') && !keep.has(k)) localStorage.removeItem(k); }
  } catch {}
  for (const d of w.days) await lessonDay(q.id, w.n, d.n).catch(() => {});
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

async function renderDay(view, wn, dn) {
  view.innerHTML = '<div class="page narrow"><div class="empty">Loading the lesson…</div></div>';
  const q = await loadQuarterly();
  const w = q.weeks.find((x) => x.n === wn);
  if (!w) { location.hash = '#/quarterly'; return; }
  const day = await lessonDay(q.id, wn, dn);
  const body = await linkRefs(lessonHtml(day.md));
  const flat = q.weeks.flatMap((x) => x.days.map((d) => ({ w: x.n, d: d.n, title: d.title })));
  const i = flat.findIndex((x) => x.w === wn && x.d === dn);
  const prev = flat[i - 1], next = flat[i + 1];
  const navLink = (x, label) => x ? `<a class="btn ghost small" href="#/quarterly/${x.w}/${x.d}">${label}</a>` : '<span></span>';
  const dayName = dn === 1 ? 'Sabbath Afternoon' : DAYS[dn - 1] || '';
  const longDate = day.date ? fmt(day.date, { month: 'long', day: 'numeric' }) : '';
  view.innerHTML = `<div class="page narrow quarterly q-reader" style="--q:${esc(q.color)}">
    <a href="#/quarterly/${wn}" class="muted small" style="text-decoration:none">← Lesson ${wn}: ${esc(w.title)}</a>
    <article class="q-sheet">
      <div class="q-runhead"><span>${dayName}${day.date === localDay() ? ' · Today' : ''}</span><span>${esc(longDate)}</span></div>
      ${dn === 1 ? `<div class="q-lessonno"><span>Lesson ${wn}</span><i>*${esc(range(w.start, w.end).replace(/ – /, '–'))}</i></div>` : ''}
      <h2 class="q-title">${esc(day.title)}</h2>
      <div class="q-text">${body}</div>
    </article>
    <div class="row q-nav">${navLink(prev, `‹ ${prev ? DAYS[prev.d - 1] : ''}`)}${navLink(next, `${next ? DAYS[next.d - 1] : ''} ›`)}</div>
    <p class="muted small">${CREDIT}</p>
  </div>`;
  const asks = view.querySelectorAll('.q-question');
  if (asks.length > 1 && dn > 1 && dn < 7) asks[asks.length - 1].classList.add('q-apply');
}
