// YouTube-style media section: videos, audio and files on members' channels.
// Browse by topic, by preacher/author, or by channel; watch, listen, upload.
import { api, esc, initials, toast, linkify, state } from './app.js';
import { offlineSupported, listDownloads, isDownloaded, downloading, downloadVideo, removeDownload, offlineUrl, fmtSize } from './offline.js';
import { storeCardHtml } from './stores.js';
import { openReport } from './safety.js';
import { countryOptions, countryLabel, flag } from './countries.js';

const $ = (sel, el = document) => el.querySelector(sel);
let categories = [];

export const KINDS = [
  { key: 'video', label: 'Videos', one: 'video', icon: '🎬' },
  { key: 'audio', label: 'Audio', one: 'audio', icon: '🎧' },
  { key: 'file', label: 'Files', one: 'file', icon: '📄' },
];
const kindOf = (key) => KINDS.find((k) => k.key === key) || KINDS[0];
const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;

export const fmtDuration = (s) => {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const fmtViews = (n, kind = 'video') => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : String(n))
  + (kind === 'file' ? (n === 1 ? ' download' : ' downloads') : kind === 'audio' ? (n === 1 ? ' listen' : ' listens') : (n === 1 ? ' view' : ' views'));
export const ago = (iso) => {
  const s = (Date.now() - new Date(iso.replace(' ', 'T') + 'Z')) / 1000;
  for (const [u, n] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (s >= n) { const k = Math.floor(s / n); return `${k} ${u}${k > 1 ? 's' : ''} ago`; }
  }
  return 'just now';
};
const fileExt = (v) => ((v.original_name || v.file || '').match(/\.([a-z0-9]{1,5})$/i)?.[1] || 'file').toUpperCase();
const speakerHref = (name) => '#/videos/preacher/' + encodeURIComponent(name);

// ---- Resume playback: remember where each video/audio stopped, on this device ----
const RESUME_KEY = 'gb_resume';
const RESUME_MAX = 200;
const readResume = () => { try { return JSON.parse(localStorage.getItem(RESUME_KEY)) || {}; } catch { return {}; } };
const writeResume = (all) => {
  const ids = Object.keys(all);
  if (ids.length > RESUME_MAX) ids.sort((a, b) => all[a].at - all[b].at).slice(0, ids.length - RESUME_MAX).forEach((k) => delete all[k]);
  try { localStorage.setItem(RESUME_KEY, JSON.stringify(all)); } catch {}
};
export const resumePoint = (id) => readResume()[id] || null;
const watchedFraction = (id) => { const r = resumePoint(id); return r && r.d ? Math.min(1, r.t / r.d) : 0; };

// Saves the position while playing and when the app is left, and jumps back to it
// when the same video is opened again (or the page reloads after being away).
export function rememberPlayback(el, id) {
  if (!el || !id) return () => {};
  const save = () => {
    if (!el.duration && !el.currentTime) return;
    const t = el.currentTime || 0, d = el.duration || 0;
    const all = readResume();
    // Nearly finished (or barely started): start from the top next time.
    if (t < 5 || (d && d - t < 10)) delete all[id];
    else all[id] = { t: Math.floor(t), d: Math.floor(d), at: Date.now() };
    writeResume(all);
  };
  let last = 0, wasPlaying = false, restored = false;
  const restore = () => {
    if (el.currentTime > 1) return;
    const r = resumePoint(id);
    if (!r || (el.duration && r.t >= el.duration - 10)) return;
    el.currentTime = r.t;
    if (!restored) { restored = true; resumeNotice(el, r.t); }
  };
  if (el.readyState >= 1) restore();
  el.addEventListener('loadedmetadata', restore);
  el.addEventListener('timeupdate', () => { if (Date.now() - last > 3000) { last = Date.now(); save(); } });
  el.addEventListener('pause', save);
  el.addEventListener('seeked', save);
  el.addEventListener('ended', () => { const all = readResume(); delete all[id]; writeResume(all); });
  const onHide = () => {
    if (!el.isConnected) return cleanup();
    if (document.hidden) { wasPlaying = !el.paused; save(); }
    // Back in the app: carry on playing if it was playing when they left.
    else if (wasPlaying && el.paused) el.play().catch(() => {});
  };
  const onLeave = () => save();
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onLeave);
  // Leaving the page inside the app: save, and stop listening once the player is gone.
  const onNav = () => { save(); setTimeout(() => { if (!el.isConnected) cleanup(); }, 2000); };
  window.addEventListener('hashchange', onNav);
  function cleanup() { document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', onLeave); window.removeEventListener('hashchange', onNav); }
  return save;
}

function resumeNotice(el, t) {
  const box = el.closest('.player') || el.parentElement;
  if (!box || box.querySelector('.resume-note')) return;
  const n = document.createElement('div');
  n.className = 'resume-note';
  n.innerHTML = `↻ Resuming from ${fmtDuration(t)} <button type="button">Start over</button>`;
  n.querySelector('button').onclick = () => { el.currentTime = 0; n.remove(); };
  box.appendChild(n);
  setTimeout(() => n.remove(), 6000);
}

async function loadCategories() {
  categories = await api('/videos/categories');
  return categories;
}
const catIcon = (key) => categories.find((c) => c.key === key)?.icon || '🎬';
const hasTopic = (v, key) => (v.topics?.length ? v.topics.some((t) => t.key === key) : v.category === key);
const MAX_TOPICS = 5;

// Type-to-search topic picker. Shows matching topics as you type, offers to add
// the typed text as a new topic when nothing matches, and keeps several picks as
// removable chips. `get()` returns existing keys and { label } for new topics.
export function topicPicker(root, all, initial = []) {
  let picked = initial.map((t) => ({ key: t.key, label: t.label, icon: t.icon || '🏷️', pending: t.pending }));
  let hi = 0, options = [];
  root.classList.add('topic-picker');
  root.innerHTML = `<div class="tp-box"><input type="text" maxlength="40" autocomplete="off" aria-label="Topics"></div>
    <div class="tp-list" role="listbox" hidden></div><div class="muted small tp-hint"></div>`;
  const box = $('.tp-box', root), input = $('input', root), list = $('.tp-list', root), hint = $('.tp-hint', root);
  const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim();
  const clean = (s) => s.trim().replace(/\s+/g, ' ').slice(0, 40);
  const isPicked = (t) => picked.some((p) => (t.key ? p.key === t.key : !p.key && norm(p.label) === norm(t.label)));
  const mark = (label, term) => {
    const i = term ? norm(label).indexOf(norm(term)) : -1;
    return i < 0 ? esc(label) : esc(label.slice(0, i)) + '<mark>' + esc(label.slice(i, i + term.length)) + '</mark>' + esc(label.slice(i + term.length));
  };
  const drawChips = () => {
    box.querySelectorAll('.tp-chip').forEach((c) => c.remove());
    picked.forEach((t, i) => input.insertAdjacentHTML('beforebegin',
      `<button type="button" class="tp-chip ${t.key ? '' : 'new'}" data-i="${i}" title="Remove">${t.icon} ${esc(t.label)}${t.key ? '' : ' (new)'} <b aria-label="Remove">×</b></button>`));
    const full = picked.length >= MAX_TOPICS;
    input.placeholder = full ? '' : picked.length ? 'Add another topic…' : 'Type a topic, e.g. Sabbath School';
    input.disabled = full;
    hint.textContent = full ? `That's the most: ${MAX_TOPICS} topics.` : `Pick up to ${MAX_TOPICS}. Can't find yours? Type it and choose "Add".`;
  };
  const drawList = () => {
    const term = clean(input.value);
    const n = norm(term);
    const pool = all.filter((t) => !isPicked(t));
    const found = n ? pool.filter((t) => norm(t.label).includes(n)).sort((a, b) => norm(b.label).startsWith(n) - norm(a.label).startsWith(n)) : pool;
    const exact = all.some((t) => norm(t.label) === n) || picked.some((t) => norm(t.label) === n);
    options = found.slice(0, 8).map((t) => ({ t }));
    if (term.length >= 2 && !exact) options.push({ add: term });
    hi = Math.min(hi, Math.max(options.length - 1, 0));
    list.innerHTML = options.length ? options.map((o, i) => o.add
      ? `<button type="button" class="tp-opt add ${i === hi ? 'hi' : ''}" data-o="${i}">➕ Add "${esc(o.add)}" as a new topic</button>`
      : `<button type="button" class="tp-opt ${i === hi ? 'hi' : ''}" data-o="${i}">${o.t.icon} ${mark(o.t.label, term)}${o.t.pending ? ' <span class="muted small">(awaiting review)</span>' : ''}</button>`).join('')
      : `<div class="muted small tp-empty">${n ? 'Keep typing to add it as a new topic.' : 'All topics picked.'}</div>`;
    list.hidden = picked.length >= MAX_TOPICS;
  };
  const choose = (o) => {
    if (!o || picked.length >= MAX_TOPICS) return;
    picked.push(o.add ? { label: o.add, icon: '🏷️' } : o.t);
    input.value = ''; hi = 0;
    // Close the list after a pick so it doesn't cover the rest of the form;
    // typing or tapping the box opens it again.
    drawChips(); input.focus(); list.hidden = true;
  };
  box.onclick = (e) => {
    const chip = e.target.closest('.tp-chip');
    if (chip) { picked.splice(Number(chip.dataset.i), 1); drawChips(); drawList(); input.focus(); return; }
    input.focus();
  };
  list.onmousedown = (e) => e.preventDefault(); // keep focus in the input
  list.onclick = (e) => { const b = e.target.closest('[data-o]'); if (b) choose(options[Number(b.dataset.o)]); };
  input.onfocus = () => drawList();
  input.onclick = () => drawList();
  input.oninput = () => { hi = 0; drawList(); };
  input.onblur = () => { list.hidden = true; };
  input.onkeydown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % Math.max(options.length, 1); drawList();
    } else if (e.key === 'Enter' || (e.key === ',' && input.value.trim())) {
      e.preventDefault();
      if (input.value.trim() || !list.hidden) choose(options[hi]);
    } else if (e.key === 'Backspace' && !input.value && picked.length) {
      picked.pop(); drawChips(); drawList();
    } else if (e.key === 'Escape') list.hidden = true;
  };
  drawChips();
  return {
    get: () => picked.map((t) => (t.key ? t.key : { label: t.label })),
    count: () => picked.length,
    focus: () => input.focus(),
  };
}
const topicChipsHtml = (v) => (v.topics?.length ? v.topics : [{ key: v.category, label: v.category_label, icon: catIcon(v.category) }])
  .map((t) => `<a class="chip" href="#/videos/c/${encodeURIComponent(t.key)}">${t.icon || '🏷️'} ${esc(t.label)}${t.pending ? ' (awaiting review)' : ''}</a>`).join('');

function thumbHtml(v) {
  const kind = v.kind || 'video';
  const ph = kind === 'audio' ? '🎧' : kind === 'file' ? '📄' : catIcon(v.category);
  return `<div class="vthumb k-${kind}">${v.thumb_url ? `<img src="${esc(v.thumb_url)}" alt="" loading="lazy">` : `<div class="vthumb-ph">${ph}${kind === 'file' ? `<span class="ext">${esc(fileExt(v))}</span>` : ''}</div>`}
    ${v.youtube_id ? `<span class="vkind yt">▶ YouTube</span>` : ''}${kind !== 'video' ? `<span class="vkind">${kind === 'audio' ? '🎧 Audio' : '📄 ' + esc(fileExt(v))}</span>` : ''}
    ${v.duration && kind !== 'file' ? `<span class="vdur">${fmtDuration(v.duration)}</span>` : ''}${v.status !== 'approved' ? `<span class="vstatus">${v.status === 'pending' ? 'Awaiting review' : 'Rejected'}</span>` : ''}${kind !== 'file' && watchedFraction(v.id) ? `<span class="vprog"><i style="width:${Math.round(watchedFraction(v.id) * 100)}%"></i></span>` : ''}</div>`;
}

function cardHtml(v, { compact = false, showChannel = true } = {}) {
  return `<a class="vcard ${compact ? 'compact' : ''}" href="#/videos/watch/${v.id}">${thumbHtml(v)}
    <div class="vmeta">${compact || !showChannel ? '' : `<div class="avatar sm">${esc(initials(v.channel_name))}</div>`}
      <div style="min-width:0"><div class="vtitle">${esc(v.title)}</div>
      <div class="muted small">${v.speaker ? `🎤 ${esc(v.speaker)}<br>` : ''}${showChannel ? esc(v.channel_name) + '<br>' : ''}${fmtViews(v.views, v.kind)}${v.likes ? ` · 👍 ${v.likes}` : ''} · ${ago(v.created_at)}</div></div></div></a>`;
}

async function renderDownloads(view, playId) {
  const list = listDownloads();
  const total = list.reduce((n, d) => n + (d.size || 0), 0);
  view.innerHTML = `<div class="page wide">
    <a href="#/videos" class="muted small" style="text-decoration:none">← Videos</a>
    <h2 style="margin-top:6px">⬇️ Downloads</h2>
    <p class="muted small" style="margin-top:0">Videos and audio saved on this device. They play without internet.${list.length ? ` Using ${fmtSize(total)}.` : ''}</p>
    ${offlineSupported() ? '' : '<div class="card">This browser cannot save videos for offline watching. Try Chrome or Safari.</div>'}
    <div id="dlPlayer"></div>
    ${list.length ? `<div class="dl-list">${list.map((d) => `<div class="dl-item" data-id="${d.id}">
      <button class="dl-thumb" data-act="play" title="Play"><span class="vthumb">${d.thumb_url ? `<img data-thumb="${esc(d.thumb_url)}" alt="">` : `<span class="vthumb-ph">${d.kind === 'audio' ? '🎧' : '🎬'}</span>`}
        ${d.duration ? `<span class="vdur">${fmtDuration(d.duration)}</span>` : ''}</span></button>
      <div style="min-width:0;flex:1"><div class="vtitle">${esc(d.title)}</div>
        <div class="muted small">${esc(d.channel_name || '')}${d.size ? ' · ' + fmtSize(d.size) : ''}</div>
        <div class="row" style="margin-top:6px;gap:6px"><button class="btn small" data-act="play">▶ Play</button>
          <button class="btn small ghost" data-act="file" title="Save a copy to your phone's files">💾 Save file</button>
          <button class="btn small ghost" data-act="remove" title="Remove">🗑️</button></div></div></div>`).join('')}</div>`
      : `<div class="empty">No downloads yet. Open any video or audio and tap <b>⬇️ Download</b> to play it later without internet.</div>`}
  </div>`;
  // Thumbnails come from the saved copies too.
  view.querySelectorAll('img[data-thumb]').forEach(async (img) => { img.src = (await offlineUrl(img.dataset.thumb).catch(() => null)) || img.dataset.thumb; });
  const play = async (d) => {
    const url = await offlineUrl(d.src);
    if (!url) return toast('This download is missing. Please download it again.', true);
    $('#dlPlayer').innerHTML = d.kind === 'audio'
      ? `<div class="card" style="margin-bottom:10px"><h3>🎧 ${esc(d.title)}</h3><audio src="${url}" controls autoplay style="width:100%"></audio></div>`
      : `<div class="player" style="margin-bottom:10px"><video src="${url}" controls autoplay playsinline></video></div><h3>${esc(d.title)}</h3>`;
    rememberPlayback($('#dlPlayer video, #dlPlayer audio'), d.id);
    $('#dlPlayer').scrollIntoView({ behavior: 'smooth' });
  };
  view.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const d = list.find((x) => x.id === Number(b.closest('[data-id]').dataset.id));
    if (b.dataset.act === 'play') play(d);
    else if (b.dataset.act === 'file') {
      const url = await offlineUrl(d.src);
      if (!url) return;
      const ext = d.src.match(/\.[a-z0-9]+$/i)?.[0] || '.mp4';
      const a = Object.assign(document.createElement('a'), { href: url, download: `${d.title.replace(/[^\w\- ]+/g, '').trim() || 'download'}${ext}` });
      document.body.append(a); a.click(); a.remove();
    } else if (b.dataset.act === 'remove' && confirm('Remove this from your downloads?')) {
      await removeDownload(d.id); toast('Removed'); renderDownloads(view);
    }
  };
  const first = list.find((d) => d.id === playId);
  if (first) play(first);
}

// Small video cards for the home screen shelf.
export async function videoShelfHtml(vids) {
  if (!categories.length) await loadCategories().catch(() => {});
  return vids.map((v) => cardHtml(v)).join('');
}

const gridHtml = (vids, empty = 'Nothing here yet. Be the first to upload!') =>
  vids.length ? `<div class="vgrid">${vids.map((v) => cardHtml(v)).join('')}</div>` : `<div class="empty">${empty}</div>`;

const hashParams = () => new URLSearchParams(location.hash.split('?')[1] || '');

export async function renderVideos(view, [sub, arg] = []) {
  if (sub === 'downloads') return renderDownloads(view, Number(arg) || 0);
  if (!categories.length) await loadCategories();
  if (sub === 'watch') return renderWatch(view, Number(arg));
  if (sub === 'upload') return renderUpload(view);
  if (sub === 'channel') return renderChannel(view, Number(arg));
  if (sub === 'channels') return renderChannels(view);
  if (sub === 'topics') return renderTopics(view);
  if (sub === 'preachers') return renderPreachers(view);
  if (sub === 'preacher') return renderPreacher(view, decodeURIComponent(arg || ''));
  return renderBrowse(view, sub, arg);
}

// Search box and the "browse by" bar shared by the browse pages.
function browseHead(active, term = '') {
  const nav = [['', '🏠 Home', '#/videos'], ['topics', '🗂️ Topics', '#/videos/topics'], ['preachers', '🎤 Preachers & authors', '#/videos/preachers'],
    ['channels', '📺 Channels', '#/videos/channels'], ['subs', '⭐ Subscriptions', '#/videos/subs'], ['downloads', '⬇️ Downloads', '#/videos/downloads']];
  return `<form class="row" id="vSearch" style="margin-bottom:12px"><input type="search" name="q" value="${esc(term)}" placeholder="Search videos, audio, files, preachers">
      <button class="btn">Search</button><a class="btn gold" href="#/videos/upload" style="text-decoration:none;white-space:nowrap">⬆ Upload</a></form>
    <nav class="seg vnav">${nav.map(([k, l, h]) => `<a class="${active === k ? 'active' : ''}" href="${h}">${l}${k === 'downloads' && listDownloads().length ? ` (${listDownloads().length})` : ''}</a>`).join('')}</nav>`;
}
function wireSearch() {
  $('#vSearch').onsubmit = (e) => {
    e.preventDefault();
    const t = new FormData(e.target).get('q').trim();
    location.hash = t ? '#/videos/search?q=' + encodeURIComponent(t) : '#/videos';
  };
}
// "All / Videos / Audio / Files" filter that keeps the current page.
function kindChips(kind) {
  const base = location.hash.split('?')[0] || '#/videos';
  const p = hashParams();
  const link = (k) => { const q = new URLSearchParams(p); k ? q.set('kind', k) : q.delete('kind'); const s = q.toString(); return base + (s ? '?' + s : ''); };
  return `<a class="chip ${!kind ? 'active' : ''}" href="${link('')}">All types</a>` +
    KINDS.map((k) => `<a class="chip ${kind === k.key ? 'active' : ''}" href="${link(k.key)}">${k.icon} ${k.label}</a>`).join('');
}
const withKind = (path, kind) => path + (kind ? (path.includes('?') ? '&' : '?') + 'kind=' + kind : '');

async function renderBrowse(view, sub, arg) {
  const cat = sub === 'c' ? arg : '';
  const mode = sub === 'subs' ? 'subs' : sub === 'popular' ? 'popular' : '';
  const params = hashParams();
  const term = params.get('q') || '';
  const kind = KINDS.some((k) => k.key === params.get('kind')) ? params.get('kind') : '';
  const kq = kind ? '&kind=' + kind : '';
  view.innerHTML = `<div class="page wide">${browseHead(mode === 'subs' ? 'subs' : cat ? 'topics' : term || mode ? '-' : '', term)}
    <div class="chips">${kindChips(kind)}<span class="chip-sep"></span>
      <a class="chip ${mode === 'popular' ? 'active' : ''}" href="${withKind('#/videos/popular', kind)}">🔥 Popular</a>
      ${categories.map((c) => `<a class="chip ${cat === c.key ? 'active' : ''}" href="${withKind('#/videos/c/' + encodeURIComponent(c.key), kind)}">${c.icon} ${esc(c.label)}</a>`).join('')}
    </div><div id="vBody"><div class="empty">Loading…</div></div></div>`;
  wireSearch();
  const body = $('#vBody');
  if (term) {
    const [vids, speakers] = await Promise.all([api('/videos?q=' + encodeURIComponent(term) + kq), api('/videos/speakers?q=' + encodeURIComponent(term)).catch(() => [])]);
    body.innerHTML = (speakers.length ? `<div class="chips" style="margin-top:4px">${speakers.slice(0, 8).map((s) => `<a class="chip" href="${speakerHref(s.name)}">🎤 ${esc(s.name)} (${s.count})</a>`).join('')}</div>` : '')
      + `<h3>Results for "${esc(term)}"</h3>` + gridHtml(vids, 'Nothing matches your search.');
  } else if (mode === 'subs') {
    body.innerHTML = gridHtml(await api('/videos-feed/subscriptions'), 'Subscribe to channels and their new uploads will appear here.');
  } else if (mode === 'popular') {
    body.innerHTML = gridHtml(await api('/videos?sort=popular' + kq));
  } else if (cat) {
    const c = categories.find((x) => x.key === cat);
    body.innerHTML = `<h2>${c?.icon || '🏷️'} ${esc(c?.label || cat)}</h2>` + gridHtml(await api('/videos?category=' + encodeURIComponent(cat) + kq));
  } else {
    // Home: a shelf per topic that has uploads, YouTube-style.
    const latest = await api('/videos?limit=100' + kq);
    if (!latest.length) { body.innerHTML = gridHtml([]); return; }
    // Each video shows only once here: the newest under "Latest", the rest on the shelf of
    // their first topic. Topic pages and "See all" still list every video with that topic.
    const top = latest.slice(0, 8);
    const homeTopic = (v) => categories.find((c) => hasTopic(v, c.key) && (v.topics?.[0]?.key ?? v.category) === c.key)
      || categories.find((c) => hasTopic(v, c.key));
    const rest = latest.slice(8);
    const shelves = categories.filter((c) => rest.some((v) => homeTopic(v) === c));
    body.innerHTML = `<h3>Latest</h3>${gridHtml(top)}` + shelves.map((c) => {
      const vids = rest.filter((v) => homeTopic(v) === c).slice(0, 4);
      return `<div class="row" style="margin-top:24px"><h3 style="flex:1;margin:0">${c.icon} ${esc(c.label)}</h3><a href="${withKind('#/videos/c/' + c.key, kind)}" class="small">See all ›</a></div>${gridHtml(vids)}`;
    }).join('');
  }
}

async function renderTopics(view) {
  categories = await loadCategories();
  view.innerHTML = `<div class="page wide">${browseHead('topics')}
    <h2>Browse by topic</h2>
    <div class="grid">${categories.map((c) => `<a class="tile" href="#/videos/c/${encodeURIComponent(c.key)}"><span class="ico">${c.icon}</span><span class="label">${esc(c.label)}</span><span class="muted small">${plural(c.count, 'upload')}</span></a>`).join('')}</div></div>`;
  wireSearch();
}

async function renderPreachers(view) {
  view.innerHTML = `<div class="page wide">${browseHead('preachers')}
    <div class="row" style="margin-bottom:8px"><h2 style="flex:1;margin:0">Preachers, authors & artists</h2></div>
    <input type="search" id="spFilter" placeholder="Find a preacher, author or choir" style="margin-bottom:12px">
    <div id="spList"><div class="empty">Loading…</div></div></div>`;
  wireSearch();
  const list = await api('/videos/speakers');
  const draw = (term = '') => {
    const t = term.toLowerCase();
    const rows = list.filter((s) => s.name.toLowerCase().includes(t));
    $('#spList').innerHTML = rows.length ? `<div class="people">${rows.map((s) => `<a class="person" href="${speakerHref(s.name)}">
        <div class="avatar">${s.thumb_url ? `<img src="${esc(s.thumb_url)}" alt="">` : esc(initials(s.name))}</div>
        <div style="min-width:0"><b>${esc(s.name)}</b><div class="muted small">${[s.videos && plural(s.videos, 'video'), s.audio && plural(s.audio, 'audio', 'audio'), s.files && plural(s.files, 'file')].filter(Boolean).join(' · ')}</div></div></a>`).join('')}</div>`
      : `<div class="empty">${list.length ? 'No one matches.' : 'No preachers or authors yet. When you upload, fill in "Preacher, author or artist" and they will be listed here.'}</div>`;
  };
  $('#spFilter').oninput = (e) => draw(e.target.value);
  draw();
}

async function renderPreacher(view, name) {
  const kind = KINDS.some((k) => k.key === hashParams().get('kind')) ? hashParams().get('kind') : '';
  const vids = await api('/videos?limit=100&speaker=' + encodeURIComponent(name) + (kind ? '&kind=' + kind : ''));
  view.innerHTML = `<div class="page wide">${browseHead('preachers')}
    <div class="channel-banner"><div class="avatar" style="width:72px;height:72px;font-size:1.5rem">${esc(initials(name))}</div>
      <div style="flex:1;min-width:0"><div class="small" style="opacity:.8">🎤 Preacher · author · artist</div><h2 style="margin:0">${esc(vids[0]?.speaker || name)}</h2>
      <div class="small" style="opacity:.85">${plural(vids.length, 'upload')}${kind ? ' · ' + kindOf(kind).label : ''}</div></div></div>
    <div class="chips">${kindChips(kind)}</div>
    ${gridHtml(vids, 'Nothing here yet.')}</div>`;
  wireSearch();
}

async function renderChannels(view) {
  view.innerHTML = `<div class="page wide">${browseHead('channels')}
    <div class="row" style="margin-bottom:8px"><h2 style="flex:1;margin:0">Channels</h2><a class="btn small ghost" href="#/videos/channel/${state.user.id}" style="text-decoration:none">📺 My channel</a></div>
    <form class="row" id="chSearch" style="margin-bottom:10px"><input type="search" name="q" placeholder="Find a channel, church or ministry"><button class="btn small">Find</button></form>
    <label class="country-filter"><span>Country</span><select id="chCountry"><option value="">🌍 All countries</option></select></label>
    <div id="chList"><div class="empty">Loading…</div></div></div>`;
  wireSearch();
  let term = '';
  let country = hashParams().get('country') || '';
  const countries = await api('/channels/countries').catch(() => []);
  if (country && !countries.some((c) => c.code === country)) countries.unshift({ code: country, count: 0 });
  $('#chCountry').insertAdjacentHTML('beforeend', countries.map((c) => `<option value="${c.code}" ${c.code === country ? 'selected' : ''}>${countryLabel(c.code)}${c.count ? ` (${c.count})` : ''}</option>`).join(''));
  $('#chCountry').onchange = (e) => {
    country = e.target.value;
    history.replaceState(null, '', '#/videos/channels' + (country ? '?country=' + country : ''));
    draw();
  };
  const draw = async () => {
    const qs = new URLSearchParams();
    if (term) qs.set('q', term);
    if (country) qs.set('country', country);
    const list = await api('/channels?' + qs);
    $('#chList').innerHTML = list.length ? `<div class="people">${list.map((c) => `<a class="person" href="#/videos/channel/${c.id}">
        <div class="avatar">${esc(initials(c.channel_name))}</div>
        <div style="min-width:0"><b>${esc(c.channel_name)}</b><div class="muted small">${c.channel_country ? flag(c.channel_country) + ' · ' : ''}${plural(c.subscribers, 'subscriber')} · ${plural(c.uploads, 'upload')}</div>
        ${c.channel_about || c.church ? `<div class="muted small clamp1">${esc(c.channel_about || c.church)}</div>` : ''}</div></a>`).join('')}</div>`
      : `<div class="empty">${term ? 'No channels match.' : country ? 'No channels in this country yet.' : 'No channels yet.'}</div>`;
  };
  $('#chSearch').onsubmit = (e) => { e.preventDefault(); term = new FormData(e.target).get('q').trim(); draw(); };
  draw();
}

function mediaPlayerHtml(v) {
  if (v.kind === 'audio') {
    return `<div class="player audio-player">${v.thumb_url ? `<img src="${esc(v.thumb_url)}" alt="">` : `<div class="art">🎧</div>`}
      <div class="ap-body"><div class="small" style="opacity:.8">${v.speaker ? '🎤 ' + esc(v.speaker) : esc(v.category_label)}</div>
      <audio id="player" src="${esc(v.src)}" controls preload="metadata"></audio></div></div>`;
  }
  if (v.kind === 'file') {
    const inline = /^(PDF|JPG|JPEG|PNG|WEBP)$/.test(fileExt(v));
    return `<div class="file-view">${v.thumb_url ? `<img src="${esc(v.thumb_url)}" alt="">` : `<div class="art">📄<span class="ext">${esc(fileExt(v))}</span></div>`}
      <div style="min-width:0"><b class="clamp1">${esc(v.original_name || v.title)}</b><div class="muted small">${esc(fileExt(v))} file${v.size ? ' · ' + fmtSize(v.size) : ''}</div>
      <div class="row wrap" style="margin-top:10px">${inline ? `<a class="btn small" id="openFile" href="${esc(v.src)}" target="_blank" rel="noopener" style="text-decoration:none">📖 Open</a>` : ''}
        <a class="btn small gold" id="getFile" href="${esc(v.src)}" download="${esc(v.original_name || v.title)}" style="text-decoration:none">⬇️ Download</a></div></div></div>`;
  }
  if (v.youtube_id) {
    // youtube-nocookie: YouTube sets no tracking cookies until the person presses play.
    return `<div class="player yt-player"><iframe id="ytFrame" src="https://www.youtube-nocookie.com/embed/${esc(v.youtube_id)}?rel=0&modestbranding=1&playsinline=1"
      title="${esc(v.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
      referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>`;
  }
  return `<div class="player"><video id="player" src="${esc(v.src)}" controls playsinline preload="metadata" ${v.thumb_url ? `poster="${esc(v.thumb_url)}"` : ''}></video></div>`;
}

const likeLabel = (liked, n) => `<span class="like-ico">👍</span> ${liked ? 'Liked' : 'Like'}${n ? ` · <b>${n}</b>` : ''}`;

async function renderWatch(view, id) {
  const v = await api('/videos/' + id);
  const mine = v.uploader_id === state.user.id;
  const staff = ['admin', 'moderator'].includes(state.user.role);
  const what = kindOf(v.kind).one;
  view.innerHTML = `<div class="page wide watch">
    <div class="watch-main">
      ${mediaPlayerHtml(v)}
      ${v.processing || (v.kind === 'video' && v.processed === 0) ? `<div class="card small" style="margin-top:10px">⚙️ Getting this video ready to play on phones. This can take a few minutes for long videos; refresh later if it doesn't play yet.</div>` : ''}
      ${v.status !== 'approved' ? `<div class="card small" style="margin-top:10px">⏳ ${v.status === 'pending' ? `This ${what} is waiting for a moderator. Only you and moderators can see it.` : `This ${what} was not approved.`}</div>` : ''}
      <h2 style="margin-top:12px">${esc(v.title)}</h2>
      ${v.speaker ? `<a class="speaker-link" href="${speakerHref(v.speaker)}">🎤 ${esc(v.speaker)} <span class="muted small">· more from them ›</span></a>` : ''}
      <div class="row wrap" style="gap:12px">
        <a class="row" href="#/videos/channel/${v.uploader_id}" style="text-decoration:none;color:inherit;gap:10px"><div class="avatar">${esc(initials(v.channel_name))}</div>
          <div><b>${esc(v.channel_name)}</b><div class="muted small" id="subCount">${plural(v.subscribers, 'subscriber')}</div></div></a>
        ${mine ? '' : `<button class="btn small ${v.subscribed ? 'ghost' : ''}" id="subBtn">${v.subscribed ? 'Subscribed ✓' : 'Subscribe'}</button>`}
        <span class="spacer"></span>
        <button class="btn small like-btn ${v.liked ? 'on' : ''}" id="likeBtn" aria-pressed="${v.liked}">${likeLabel(v.liked, v.likes)}</button>
        <button class="btn small ghost" id="shareBtn">↗ Share</button>
        ${offlineSupported() && v.status === 'approved' && v.kind !== 'file' && !v.youtube_id ? `<button class="btn small ghost" id="dlBtn"></button>` : ''}
        ${v.youtube_url ? `<a class="btn small ghost" href="${esc(v.youtube_url)}" target="_blank" rel="noopener" style="text-decoration:none">▶ Open in YouTube</a>` : ''}
        ${mine ? '' : `<button class="btn small ghost" id="dmBtn">✉️ Message</button>`}
        ${mine || staff ? `<button class="btn small ghost" id="delBtn">🗑️</button>` : ''}
        ${mine ? '' : `<button class="btn small ghost" id="reportBtn" title="Report this upload">⚑ Report</button>`}
      </div>
      <div class="card" style="margin-top:12px"><div class="small"><b id="viewCount">${fmtViews(v.views, v.kind)}</b> · ${ago(v.created_at)}</div>
        <div class="vtopics" id="vTopics">${topicChipsHtml(v)}${mine || staff ? `<button class="chip" id="editTopics" type="button">✏️ Edit topics</button>` : ''}</div>
        <div id="topicEdit" hidden style="margin-top:10px"><div id="topicEditPicker"></div>
          <div class="row" style="margin-top:8px;justify-content:flex-end"><button class="btn small ghost" id="topicCancel" type="button">Cancel</button><button class="btn small" id="topicSave" type="button">Save topics</button></div></div>
        ${v.description ? `<div class="post-body" style="margin-top:6px">${linkify(v.description)}</div>` : ''}</div>
      <h3 style="margin-top:16px">Comments</h3>
      <form class="row" id="vComment"><input type="text" name="body" placeholder="Add a kind comment…" required><button class="btn small">Post</button></form>
      <div id="vComments" style="margin-top:10px"></div>
    </div>
    <aside class="watch-side"><h3 id="relTitle">More ${esc(v.category_label)}</h3><div id="related"></div></aside></div>`;

  let counted = false;
  const countView = async () => {
    if (counted) return;
    counted = true;
    const r = await api(`/videos/${id}/view`, { method: 'POST' }).catch(() => null);
    if (r && $('#viewCount')) $('#viewCount').textContent = fmtViews(r.views, v.kind);
  };
  const player = $('#player');
  if (player) player.addEventListener('timeupdate', () => {
    if (player.currentTime >= Math.min(10, (player.duration || 30) / 3)) countView();
  });
  rememberPlayback(player, id);
  // A YouTube video plays inside YouTube's frame, so the app can't see playback:
  // count a view once the person has stayed on it for 10 seconds.
  if (v.youtube_id) setTimeout(() => { if ($('#ytFrame')) countView(); }, 10000);
  ['#openFile', '#getFile'].forEach((s) => { const a = $(s); if (a) a.addEventListener('click', countView); });

  const lb = $('#likeBtn');
  let liked = v.liked, likes = v.likes;
  const paintLike = () => { lb.innerHTML = likeLabel(liked, likes); lb.classList.toggle('on', liked); lb.setAttribute('aria-pressed', liked); };
  lb.onclick = async () => {
    // Show the change at once; the server's count wins when it answers.
    liked = !liked; likes += liked ? 1 : -1; paintLike();
    if (liked) { lb.classList.remove('pop'); void lb.offsetWidth; lb.classList.add('pop'); }
    try { const r = await api(`/videos/${id}/like`, { method: 'POST' }); liked = r.liked; likes = r.likes; }
    catch (err) { liked = !liked; likes += liked ? 1 : -1; toast(err.message, true); }
    paintLike();
  };
  const sb = $('#subBtn');
  if (sb) sb.onclick = async () => {
    const r = await api(`/channels/${v.uploader_id}/subscribe`, { method: 'POST' });
    sb.textContent = r.subscribed ? 'Subscribed ✓' : 'Subscribe'; sb.classList.toggle('ghost', r.subscribed);
    $('#subCount').textContent = plural(r.subscribers, 'subscriber');
  };
  $('#shareBtn').onclick = async () => {
    const url = location.href;
    try { if (navigator.share) await navigator.share({ title: v.title, url }); else { await navigator.clipboard.writeText(url); toast('Link copied'); } } catch {}
  };
  const dl = $('#dlBtn');
  if (dl) {
    const paint = (txt) => { dl.textContent = txt || (isDownloaded(id) ? '✓ Downloaded' : '⬇️ Download'); };
    paint(downloading(id) ? '⬇️ Downloading…' : '');
    // Play the saved copy when there is one, so it works without internet.
    if (isDownloaded(id) && player) offlineUrl(v.src).then((u) => { if (u && player.paused && (!player.currentTime || player.currentTime === resumePoint(id)?.t)) player.src = u; }).catch(() => {});
    dl.onclick = async () => {
      if (downloading(id)) return;
      if (isDownloaded(id)) {
        if (!confirm('Remove this from your downloads?')) return;
        await removeDownload(id); paint(); toast('Removed from downloads'); return;
      }
      paint('⬇️ 0%');
      try {
        await downloadVideo(v, (f) => { if (dl.isConnected) paint(f == null ? '⬇️ Downloading…' : `⬇️ ${Math.round(f * 100)}%`); });
        paint(); toast('Saved! Play it any time from Videos › Downloads, even offline.');
      } catch (err) {
        paint(); toast(/quota/i.test(err.name + err.message) ? 'Not enough space on this device to save it.' : err.message, true);
      }
    };
  }
  const dm = $('#dmBtn');
  if (dm) dm.onclick = async () => {
    const { id: cid } = await api('/conversations', { method: 'POST', body: { user_ids: [v.uploader_id] } });
    location.hash = '#/chats/' + cid;
  };
  const rpt = $('#reportBtn');
  if (rpt) rpt.onclick = () => openReport('video', Number(id), { id: v.uploader_id, name: v.channel_name });
  $('#vComments').onclick = (e) => {
    const b = e.target.closest('[data-rc]');
    if (b) openReport('video_comment', Number(b.dataset.rc), { id: Number(b.dataset.author), name: b.dataset.name });
  };
  const del = $('#delBtn');
  if (del) del.onclick = async () => {
    if (!confirm(`Delete this ${what} permanently?`)) return;
    await api('/videos/' + id, { method: 'DELETE' }); toast('Deleted'); location.hash = '#/videos';
  };
  const editBtn = $('#editTopics');
  if (editBtn) {
    let picker = null;
    editBtn.onclick = async () => {
      picker = topicPicker($('#topicEditPicker'), await api('/videos/topics'), v.topics || []);
      $('#topicEdit').hidden = false; editBtn.hidden = true; picker.focus();
    };
    $('#topicCancel').onclick = () => { $('#topicEdit').hidden = true; editBtn.hidden = false; };
    $('#topicSave').onclick = async () => {
      if (!picker.count()) return toast('Pick at least one topic.', true);
      try {
        const r = await api(`/videos/${id}/topics`, { method: 'PUT', body: { topics: picker.get() } });
        v.topics = r.topics; toast(r.message);
        $('#vTopics').querySelectorAll('a.chip').forEach((a) => a.remove());
        editBtn.insertAdjacentHTML('beforebegin', topicChipsHtml(v));
        $('#topicEdit').hidden = true; editBtn.hidden = false;
        categories = await loadCategories();
      } catch (err) { toast(err.message, true); }
    };
  }

  const loadComments = async () => {
    const list = await api(`/videos/${id}/comments`);
    $('#vComments').innerHTML = list.length ? list.map((c) => `<div class="row" style="align-items:flex-start;margin-bottom:12px"><div class="avatar sm">${esc(initials(c.author_name))}</div>
      <div><b class="small">${esc(c.author_name)}</b> <span class="muted small">${ago(c.created_at)}</span>${c.author_id === state.user.id ? ''
        : ` <button type="button" class="linkbtn report-link" data-rc="${c.id}" data-author="${c.author_id}" data-name="${esc(c.author_name)}">Report</button>`}<div>${linkify(c.body)}</div></div></div>`).join('') : '<div class="muted small">No comments yet. Be the first to encourage them.</div>';
  };
  $('#vComment').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api(`/videos/${id}/comments`, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      if (r.notice) toast(r.notice);
      e.target.reset(); loadComments();
    } catch (err) { toast(err.message, true); }
  };
  loadComments();
  // Side list: more from the same preacher first, otherwise the same topic.
  let related = v.speaker ? await api(`/videos?speaker=${encodeURIComponent(v.speaker)}&exclude=${id}&limit=12`) : [];
  if (related.length) $('#relTitle').textContent = `More from ${v.speaker}`;
  else related = await api(`/videos?category=${encodeURIComponent(v.category)}&exclude=${id}&limit=12`);
  $('#related').innerHTML = related.length ? related.map((r) => cardHtml(r, { compact: true })).join('') : '<div class="muted small">Nothing else in this topic yet.</div>';
}

async function renderChannel(view, uid) {
  const [ch, vids, stores] = await Promise.all([api('/channels/' + uid), api('/videos?channel=' + uid + '&limit=100'), api('/stores?owner=' + uid).catch(() => [])]);
  const mine = uid === state.user.id;
  const counts = Object.fromEntries(KINDS.map((k) => [k.key, vids.filter((x) => x.kind === k.key).length]));
  view.innerHTML = `<div class="page wide">
    <div class="channel-banner"><div class="avatar" style="width:72px;height:72px;font-size:1.5rem">${esc(initials(ch.channel_name))}</div>
      <div style="flex:1;min-width:0"><h2 style="margin:0">${esc(ch.channel_name)}</h2>
        <div class="small" style="opacity:.85">${ch.has_custom_name ? `by ${esc(ch.display_name)} · ` : ''}@${esc(ch.username)} · ${ch.channel_country ? countryLabel(ch.channel_country) + ' · ' : ''}<span id="subCount">${plural(ch.subscribers, 'subscriber')}</span> · ${plural(vids.length, 'upload')}</div>
        ${ch.channel_about ? `<div class="small" style="opacity:.9;margin-top:4px;white-space:pre-wrap">${esc(ch.channel_about)}</div>` : ch.headline ? `<div class="small" style="opacity:.85">${esc(ch.headline)}${ch.church ? ' · ' + esc(ch.church) : ''}</div>` : ''}
        ${mine && !ch.channel_country ? '<div class="small" style="margin-top:6px"><a class="on-dark" href="#" id="addCountry">📍 Add your country</a> so people near you can find your channel.</div>' : ''}</div>
      ${mine ? `<div class="row wrap"><button class="btn ghost on-dark" id="editCh">✏️ Edit channel</button><a class="btn gold" href="#/videos/upload" style="text-decoration:none">⬆ Upload</a></div>`
        : `<div class="row wrap"><button class="btn gold" id="subBtn">${ch.subscribed ? 'Subscribed ✓' : 'Subscribe'}</button><button class="btn ghost on-dark" id="dmCh">✉️ Message</button></div>`}</div>
    ${stores.length || mine ? `<div class="sec-head"><h3 style="margin:0">🛍️ ${mine ? 'My stores' : 'Stores'}</h3>${mine ? '<a href="#/stores/new">+ Open a store</a>' : ''}</div>
      ${stores.length ? `<div class="shelf" style="margin-bottom:12px">${stores.map(storeCardHtml).join('')}</div>` : '<p class="muted small">Sell books, health foods, crafts or services to the community. <a href="#/stores/new">Open your store</a>.</p>'}` : ''}
    <nav class="seg" id="chTabs" style="max-width:520px">${[['', 'All', vids.length], ...KINDS.map((k) => [k.key, `${k.icon} ${k.label}`, counts[k.key]])].map(([k, l, n]) =>
      `<a href="#" data-k="${k}" class="${k ? '' : 'active'}">${l} <span class="muted">${n}</span></a>`).join('')}</nav>
    <div id="chGrid">${gridHtml(vids, mine ? 'You have not uploaded anything yet. Share a sermon, a song, a study guide…' : 'Nothing uploaded yet.')}</div></div>`;
  $('#chTabs').onclick = (e) => {
    const a = e.target.closest('[data-k]');
    if (!a) return;
    e.preventDefault();
    view.querySelectorAll('#chTabs a').forEach((x) => x.classList.toggle('active', x === a));
    const list = a.dataset.k ? vids.filter((x) => x.kind === a.dataset.k) : vids;
    $('#chGrid').innerHTML = gridHtml(list, 'Nothing here yet.');
  };
  const sb = $('#subBtn');
  if (sb) sb.onclick = async () => {
    const r = await api(`/channels/${uid}/subscribe`, { method: 'POST' });
    sb.textContent = r.subscribed ? 'Subscribed ✓' : 'Subscribe';
    $('#subCount').textContent = plural(r.subscribers, 'subscriber');
  };
  const dm = $('#dmCh');
  if (dm) dm.onclick = async () => {
    const { id: cid } = await api('/conversations', { method: 'POST', body: { user_ids: [uid] } });
    location.hash = '#/chats/' + cid;
  };
  const ed = $('#editCh');
  const addC = $('#addCountry');
  if (addC) addC.onclick = (e) => { e.preventDefault(); ed.click(); };
  if (ed) ed.onclick = () => {
    const dlg = document.createElement('dialog');
    dlg.innerHTML = `<form method="dialog"><h3>Your channel</h3>
      <label class="field"><span>Channel name (leave empty to use your own name)</span><input type="text" name="channel_name" maxlength="60" value="${esc(ch.has_custom_name ? ch.channel_name : '')}" placeholder="${esc(ch.display_name)}"></label>
      <label class="field"><span>Country</span><select name="channel_country" required><option value="">Choose your country…</option>${countryOptions(ch.channel_country)}</select></label>
      <label class="field"><span>About the channel</span><textarea name="channel_about" maxlength="1000" placeholder="What you share: sermons, music, health talks… Your church or ministry.">${esc(ch.channel_about)}</textarea></label>
      <div class="row"><span class="spacer"></span><button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn" value="ok">Save</button></div></form>`;
    document.body.append(dlg); dlg.showModal();
    dlg.onclose = async () => {
      const body = Object.fromEntries(new FormData($('form', dlg)));
      dlg.remove();
      if (dlg.returnValue !== 'ok') return;
      try { await api('/channels/me', { method: 'PATCH', body }); toast('Channel saved'); renderChannel(view, uid); }
      catch (err) { toast(err.message, true); }
    };
  };
}

// Grab a frame from the chosen video to use as its thumbnail.
function captureThumb(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const vid = document.createElement('video');
    vid.muted = true; vid.playsInline = true; vid.preload = 'auto'; vid.src = url;
    const done = (blob, duration = 0) => { URL.revokeObjectURL(url); resolve({ blob, duration }); };
    const timer = setTimeout(() => done(null, vid.duration || 0), 8000);
    vid.onloadedmetadata = () => { vid.currentTime = Math.min(2, (vid.duration || 0) / 3); };
    vid.onseeked = () => {
      const w = 640, h = Math.round(w * (vid.videoHeight / vid.videoWidth || 9 / 16));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(vid, 0, 0, w, h);
      c.toBlob((b) => { clearTimeout(timer); done(b, vid.duration); }, 'image/jpeg', 0.82);
    };
    vid.onerror = () => { clearTimeout(timer); done(null, 0); };
  });
}
function audioDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    const done = (d) => { URL.revokeObjectURL(url); resolve(Number.isFinite(d) ? d : 0); };
    const timer = setTimeout(() => done(0), 6000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => { clearTimeout(timer); done(a.duration); };
    a.onerror = () => { clearTimeout(timer); done(0); };
    a.src = url;
  });
}
const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|wav|weba|flac|amr|3ga|mpeg)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|3gp)$/i;
const detectKind = (f) => (f.type.startsWith('video/') || (!f.type.startsWith('audio/') && VIDEO_EXT.test(f.name)) ? 'video'
  : f.type.startsWith('audio/') || AUDIO_EXT.test(f.name) ? 'audio' : 'file');
const ACCEPT = 'video/*,audio/*,.mp3,.m4a,.aac,.ogg,.wav,.flac,.amr,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.odt,.epub,.txt,.rtf,.jpg,.jpeg,.png,.webp';

async function renderUpload(view) {
  const staff = ['admin', 'moderator'].includes(state.user.role);
  const [speakers, allTopics] = await Promise.all([api('/videos/speakers').catch(() => []), api('/videos/topics').catch(() => categories)]);
  view.innerHTML = `<div class="page"><a href="#/videos" class="muted small" style="text-decoration:none">← Videos</a>
    <h2 style="margin-top:6px">Upload to your channel</h2>
    <p class="muted small">Share a video, an audio (sermon, song, podcast) or a file (study guide, book, poster). ${staff ? '' : 'A moderator reviews uploads before they go public, to keep the platform Adventist and family-friendly.'}</p>
    <nav class="seg up-mode" style="margin-bottom:12px"><a href="#/videos/upload" class="active" data-mode="file">📁 Upload a file</a><a href="#/videos/upload?yt=1" data-mode="yt">▶ Add a YouTube video</a></nav>
    <form class="card" id="upForm">
      <div id="ytBox" hidden>
        <label class="field"><span>YouTube link</span><input type="url" name="yturl" inputmode="url" placeholder="Paste the link, e.g. https://youtu.be/…" autocomplete="off"></label>
        <div id="ytPreview" class="muted small" style="margin:-4px 0 12px"></div>
      </div>
      <label class="dropzone" id="drop"><input type="file" name="media" accept="${ACCEPT}" multiple required hidden>
        <div id="dropText">📁 Tap to choose a file, or several at once<br><span class="muted small">🎬 Video (MP4, MOV) · 🎧 Audio (MP3, M4A, WAV) · 📄 PDF, Word, PowerPoint, EPUB</span></div></label>
      <div id="preview" hidden style="margin:12px 0"><div class="row" style="align-items:flex-start;gap:12px">
        <div id="thumbBox" style="width:160px;aspect-ratio:16/9;border-radius:8px;background:var(--brand);display:grid;place-items:center;font-size:2rem;overflow:hidden;flex:none"></div>
        <div class="small"><div id="fileInfo"></div><label class="btn small ghost" style="margin-top:6px;display:inline-block"><span id="thumbLabel">Change thumbnail</span><input type="file" id="thumbPick" accept="image/jpeg,image/png,image/webp" hidden></label></div></div></div>
      <div id="manyList" hidden style="margin:12px 0"></div>
      <label class="field" id="titleField"><span>Title</span><input type="text" name="title" maxlength="120" required></label>
      <label class="field"><span>Preacher, author or artist (optional)</span><input type="text" name="speaker" maxlength="80" list="speakerList" placeholder="e.g. Pr. Mark Finley, Heritage Singers, Ellen G. White">
        <datalist id="speakerList">${speakers.map((s) => `<option value="${esc(s.name)}">`).join('')}</datalist></label>
      <div class="field"><span>Topics</span><div id="topicPick"></div></div>
      <label class="field"><span>Description</span><textarea name="description" placeholder="What is it about? Church, event, Bible texts…"></textarea></label>
      <div id="upError" class="card" hidden style="border-color:var(--danger,#b3261e);color:var(--danger,#b3261e);margin-bottom:12px"></div>
      <button class="btn gold" id="upBtn" style="width:100%">${staff ? 'Publish' : 'Upload for review'}</button></form>
    <div class="card up-list" id="upList" hidden style="margin-top:12px"></div></div>`;
  const topics = topicPicker($('#topicPick'), allTopics);
  // The chosen files. One file: the usual preview with thumbnail and title field.
  // Several: a list with a title box for each; speaker, topics and description are shared.
  let picked = [];
  const fileInput = $('input[name=media]');
  const form0 = $('#upForm');
  const label = () => `${staff ? 'Publish' : 'Upload for review'}${picked.length > 1 ? ` ${picked.length} uploads` : picked[0] ? ' ' + kindOf(picked[0].kind).one : ''}`;
  const showThumb = (blob) => { $('#thumbBox').innerHTML = `<img src="${URL.createObjectURL(blob)}" alt="Thumbnail" style="width:100%;height:100%;object-fit:cover">`; };
  const resumeNote = async (p, el) => {
    const id = savedUploadId(p.file);
    const st = id && await api('/uploads/' + id).catch(() => null);
    if (st && st.received > 0 && el.isConnected) el.textContent += ` · ${Math.floor((st.received / st.size) * 100)}% already uploaded, it will carry on from there`;
  };
  const sizeInfo = (p) => `${kindOf(p.kind).one[0].toUpperCase() + kindOf(p.kind).one.slice(1)} · ${(p.file.size / 1048576).toFixed(1)} MB${p.duration ? ' · ' + fmtDuration(p.duration) : ''}`;
  const drawMany = () => {
    $('#manyList').innerHTML = `<div class="small muted" style="margin-bottom:6px">${picked.length} files. Check each title; the preacher, topics and description below are used for all of them.</div>` +
      picked.map((p, i) => `<div class="many-row" data-i="${i}"><div class="many-thumb">${p.thumbBlob ? `<img src="${URL.createObjectURL(p.thumbBlob)}" alt="">` : kindOf(p.kind).icon}</div>
        <div style="flex:1;min-width:0"><input type="text" maxlength="120" value="${esc(p.title)}" aria-label="Title" required><div class="muted small" data-info>${esc(sizeInfo(p))}</div></div>
        <button class="btn small ghost" type="button" data-rm title="Leave this one out">✕</button></div>`).join('');
    picked.forEach((p, i) => resumeNote(p, $(`.many-row[data-i="${i}"] [data-info]`)));
  };
  const reset = () => {
    picked = []; fileInput.value = '';
    form0.title.value = ''; form0.description.value = '';
    $('#preview').hidden = true; $('#manyList').hidden = true; $('#titleField').hidden = false; form0.title.required = true;
    $('#dropText').innerHTML = `📁 Tap to choose more files<br><span class="muted small">The preacher and topics are kept for the next upload</span>`;
    $('#upBtn').textContent = label(); $('#upBtn').disabled = false;
  };
  $('#manyList').onclick = (e) => {
    const b = e.target.closest('[data-rm]');
    if (!b) return;
    picked.splice(Number(b.closest('.many-row').dataset.i), 1);
    if (picked.length === 1) { const p = picked[0]; showOne(p); } else if (!picked.length) reset(); else drawMany();
    $('#upBtn').textContent = label();
  };
  $('#manyList').oninput = (e) => { const r = e.target.closest('.many-row'); if (r) picked[Number(r.dataset.i)].title = e.target.value; };
  const showOne = (p) => {
    $('#manyList').hidden = true; $('#titleField').hidden = false; form0.title.required = true;
    $('#dropText').innerHTML = `${kindOf(p.kind).icon} ${esc(p.file.name)}<br><span class="muted small">Tap to choose a different file</span>`;
    if (!form0.title.value) form0.title.value = p.title;
    $('#preview').hidden = false;
    $('#thumbLabel').textContent = p.kind === 'video' ? 'Change thumbnail' : 'Add a cover picture';
    if (p.thumbBlob) showThumb(p.thumbBlob); else $('#thumbBox').textContent = p.kind === 'audio' ? '🎧' : p.kind === 'file' ? '📄' : '🎬';
    $('#fileInfo').textContent = sizeInfo(p);
    resumeNote(p, $('#fileInfo'));
  };
  fileInput.onchange = async () => {
    const files = [...fileInput.files];
    if (!files.length) return;
    picked = files.map((file) => ({ file, kind: detectKind(file), title: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim(), thumbBlob: null, duration: 0 }));
    $('#upBtn').textContent = label();
    if (picked.length === 1) {
      $('#thumbBox').textContent = picked[0].kind === 'video' ? '⏳' : '';
      $('#preview').hidden = false; $('#manyList').hidden = true;
    } else {
      $('#preview').hidden = true; $('#titleField').hidden = true; form0.title.required = false;
      $('#manyList').hidden = false;
      $('#dropText').innerHTML = `📁 ${picked.length} files chosen<br><span class="muted small">Tap to choose different files</span>`;
      drawMany();
    }
    // Thumbnails and lengths, one file at a time so a phone isn't overloaded.
    const batch = picked;
    for (const p of batch) {
      if (p.kind === 'video') { const r = await captureThumb(p.file); p.thumbBlob = r.blob; p.duration = r.duration; }
      else if (p.kind === 'audio') p.duration = await audioDuration(p.file);
      if (picked !== batch) return; // a different choice was made meanwhile
      // Fill in just this row, so a title being typed isn't disturbed.
      const row = picked.length > 1 && $(`.many-row[data-i="${picked.indexOf(p)}"]`);
      if (row) {
        if (p.thumbBlob) $('.many-thumb', row).innerHTML = `<img src="${URL.createObjectURL(p.thumbBlob)}" alt="">`;
        if (p.duration) { const info = $('[data-info]', row); info.textContent = sizeInfo(p); resumeNote(p, info); }
      }
    }
    if (picked.length === 1 && picked === batch) showOne(picked[0]);
  };
  $('#thumbPick').onchange = (e) => {
    const f = e.target.files[0];
    if (f && picked[0]) { picked[0].thumbBlob = f; showThumb(f); }
  };
  form0.onsubmit = (e) => {
    e.preventDefault();
    if (!picked.length) { toast('Please choose a file.', true); return; }
    if (!topics.count()) { toast('Please pick at least one topic.', true); topics.focus(); return; }
    if (picked.length > 1 && picked.some((p) => !p.title.trim())) { toast('Please give every file a title.', true); return; }
    const shared = { speaker: form0.speaker.value, description: form0.description.value, topics: JSON.stringify(topics.get()) };
    let added = 0;
    for (const p of picked) {
      const title = picked.length === 1 ? form0.title.value : p.title;
      if (startUpload({ file: p.file, fields: { ...shared, title, duration: String(p.duration || 0) }, thumbBlob: p.thumbBlob, what: kindOf(p.kind).one })) added++;
    }
    if (!added) toast('That file is already uploading.', true);
    else toast(added > 1 ? `${added} uploads started` : 'Upload started. You can add another one now.');
    reset();
  };
  // ----- YouTube link mode -----
  const form = $('#upForm');
  let ytMode = false, ytId = null;
  const setMode = (yt) => {
    ytMode = yt;
    view.querySelectorAll('.up-mode a').forEach((a) => a.classList.toggle('active', (a.dataset.mode === 'yt') === yt));
    $('#ytBox').hidden = !yt; $('#drop').hidden = yt; if (yt) $('#preview').hidden = true;
    fileInput.required = !yt && !picked.length; form.yturl.required = yt;
    $('#titleField').hidden = !yt && picked.length > 1; $('#manyList').hidden = yt || picked.length < 2; form.title.required = yt || picked.length < 2;
    $('#upBtn').textContent = yt ? (staff ? 'Publish YouTube video' : 'Add for review') : label();
    if (yt) form.yturl.focus();
  };
  view.querySelectorAll('.up-mode a').forEach((a) => a.onclick = (e) => { e.preventDefault(); history.replaceState(null, '', a.getAttribute('href')); setMode(a.dataset.mode === 'yt'); });
  let lookup = 0;
  form.yturl.oninput = async () => {
    const id = youtubeIdOf(form.yturl.value);
    const box = $('#ytPreview');
    if (id && id === ytId) return;
    ytId = id;
    if (!id) { box.innerHTML = form.yturl.value.trim() ? '⚠️ That does not look like a YouTube video link.' : ''; return; }
    box.innerHTML = `<div class="row" style="align-items:flex-start;gap:12px"><div class="vthumb" style="width:160px;flex:none"><img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt=""><span class="vkind yt">▶ YouTube</span></div><div id="ytInfo">Looking up the video…</div></div>`;
    const n = ++lookup;
    const info = await api('/videos/youtube-info?url=' + encodeURIComponent(form.yturl.value)).catch(() => ({}));
    if (n !== lookup || !$('#ytInfo')) return;
    const title = form.title;
    if (info.title && !title.value) title.value = info.title;
    $('#ytInfo').innerHTML = info.existing ? `ℹ️ This video is already in the app. <a href="#/videos/watch/${info.existing}">Open it</a>`
      : info.embeddable === false ? '⚠️ The owner of this video does not allow it to play outside YouTube. Please choose another video.'
      : info.found === false ? '⚠️ This video could not be found. It may be private or deleted.'
      : info.title ? `<b>${esc(info.title)}</b>${info.author ? `<br>on YouTube by ${esc(info.author)}` : ''}<br>✓ Ready to add. Pick topics below.`
      : 'Type a title below.';
  };
  form.addEventListener('submit', async (e) => {
    if (!ytMode) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (!ytId) { toast('Please paste a YouTube video link.', true); form.yturl.focus(); return; }
    if (!topics.count()) { toast('Please pick at least one topic.', true); topics.focus(); return; }
    $('#upBtn').disabled = true; $('#upError').hidden = true;
    try {
      const r = await api('/videos/youtube', { method: 'POST', body: { url: form.yturl.value, title: form.title.value, speaker: form.speaker.value, description: form.description.value, topics: topics.get() } });
      toast(r.message); location.hash = '#/videos/watch/' + r.video.id;
    } catch (err) {
      $('#upError').textContent = err.message; $('#upError').hidden = false; $('#upBtn').disabled = false;
    }
  }, true);
  if (new URLSearchParams(location.hash.split('?')[1] || '').get('yt')) setMode(true);
  if (uploads.length) showProgress();
}

// Same rules as the server: watch?v=, youtu.be/, shorts/, live/, embed/ links or a bare id.
function youtubeIdOf(input) {
  const s = String(input || '').trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const id = host === 'youtu.be' ? u.pathname.split('/')[1]
    : host === 'youtube.com' || host === 'youtube-nocookie.com' ? u.searchParams.get('v') || u.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/)?.[1] : null;
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

// ---------------- uploads in pieces ----------------
// The file goes up in small pieces. If the connection drops, the piece in flight
// is retried until it gets through; if the app closes, choosing the same file
// again carries on from what the server already has. The upload keeps going
// while you move around the app, with a small progress bar at the bottom.
// Several uploads can go at once: up to MAX_AT_ONCE send together (each over its own
// connection, which on a slow mobile link often adds up to more than one alone),
// the rest wait their turn.
const uploads = [];
const MAX_AT_ONCE = 3;
const busyUploads = () => uploads.filter((u) => !u.done && !u.error);
const fileKey = (f) => `gb_upload_${f.name}_${f.size}_${f.lastModified}`;
const savedUploadId = (f) => { try { return localStorage.getItem(fileKey(f)); } catch { return null; } };
const mbText = (n) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timeText = (s) => (s < 60 ? `${Math.max(1, Math.round(s))} sec` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} hours`);

function sendPiece(id, offset, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/uploads/${id}?offset=${offset}`);
    xhr.setRequestHeader('authorization', 'Bearer ' + state.token);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.timeout = 120000; // a piece stuck for 2 minutes is retried
    xhr.upload.onprogress = (ev) => onProgress(ev.loaded);
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch {}
      resolve({ status: xhr.status, data });
    };
    xhr.onerror = xhr.ontimeout = () => reject(new Error('network'));
    xhr.send(blob);
  });
}

function pill() {
  let el = document.getElementById('upPill');
  if (!el) {
    el = document.createElement('div');
    el.id = 'upPill'; el.className = 'up-pill';
    document.body.appendChild(el);
    el.onclick = (e) => {
      const b = e.target.closest('[data-close]');
      if (!b) return;
      if (b.dataset.close === 'all') { for (let i = uploads.length - 1; i >= 0; i--) if (uploads[i].done || uploads[i].error) uploads.splice(i, 1); }
      else { const i = uploads.findIndex((u) => u.key === b.dataset.close); if (i >= 0 && (uploads[i].done || uploads[i].error)) uploads.splice(i, 1); }
      showProgress();
    };
  }
  return el;
}
function uploadLine(u) {
  const pct = u.size ? Math.floor((u.sent / u.size) * 100) : 0;
  return u.error ? '⚠️ ' + u.error
    : u.done ? '✓ Uploaded'
    : !u.started ? 'Waiting for the uploads before it…'
    : u.waiting ? `📶 Connection lost at ${pct}%. Trying again${u.waiting > 0 ? ` in ${u.waiting} sec` : '…'}`
    : u.sent >= u.size ? 'Finishing…'
    : `Uploading… ${pct}% (${mbText(u.sent)} of ${mbText(u.size)} MB)${u.rate ? ` · ${mbText(u.rate)} MB/s · about ${timeText((u.size - u.sent) / u.rate)} left` : ''}`;
}
function uploadRows() {
  return uploads.map((u) => {
    const pct = u.done ? 100 : u.size ? Math.floor((u.sent / u.size) * 100) : 0;
    const closeable = u.done || u.error;
    return `<div class="up-row ${u.error ? 'bad' : ''}"><div class="row" style="gap:6px"><div class="up-pill-title" style="flex:1;margin:0">${u.done ? '✓' : '⬆'} ${esc(u.title)}</div>
      ${u.done && u.videoId ? `<a class="btn small" href="#/videos/watch/${u.videoId}">View</a>` : ''}${closeable ? `<button class="btn small ghost" data-close="${esc(u.key)}" title="Remove from this list">✕</button>` : ''}</div>
      ${u.done ? '' : `<div class="bar"><div style="width:${pct}%"></div></div>`}<div class="small">${esc(uploadLine(u))}</div></div>`;
  }).join('');
}
function showProgress() {
  const list = $('#upList');
  const el = pill();
  if (!uploads.length) { el.remove(); if (list) list.hidden = true; return; }
  const busy = busyUploads();
  // Overall line when several are going, so the total time left is easy to see.
  const head = uploads.length > 1 ? (() => {
    const size = busy.reduce((a, u) => a + u.size, 0), sent = busy.reduce((a, u) => a + u.sent, 0), rate = busy.reduce((a, u) => a + (u.started ? u.rate : 0), 0);
    return busy.length ? `<div class="small up-total"><b>${busy.length} uploading</b> · ${mbText(sent)} of ${mbText(size)} MB${rate ? ` · ${mbText(rate)} MB/s together · about ${timeText((size - sent) / rate)} left` : ''}</div>`
      : `<div class="small up-total"><b>All uploads finished</b> <button class="btn small ghost" data-close="all">Clear</button></div>`;
  })() : '';
  // The upload page shows the same list inline, so the floating one is only needed elsewhere.
  if (list) {
    list.hidden = false;
    list.innerHTML = head + uploadRows() + (busy.length ? `<div class="muted small" style="margin-top:6px">You can add more uploads, or keep using the app while these go. If the connection drops they carry on by themselves. If the app is closed, choose the same file again to continue where it stopped.</div>` : '');
    list.onclick = (e) => pill().onclick(e);
    el.hidden = true;
  } else {
    el.hidden = false;
    el.classList.toggle('bad', uploads.some((u) => u.error || u.waiting));
    el.innerHTML = head + uploadRows();
  }
}
const warnLeave = (ev) => { ev.preventDefault(); ev.returnValue = ''; };

// Keep the screen on while anything is uploading; a locked phone stops uploads.
let lock = null;
const getLock = async () => { try { if (!lock) lock = await navigator.wakeLock?.request('screen'); lock?.addEventListener?.('release', () => { lock = null; }); } catch {} };
const relock = () => { if (document.visibilityState === 'visible' && busyUploads().length) getLock(); };
function uploadsChanged() {
  if (busyUploads().length) {
    window.addEventListener('beforeunload', warnLeave);
    document.addEventListener('visibilitychange', relock);
    getLock();
  } else {
    window.removeEventListener('beforeunload', warnLeave);
    document.removeEventListener('visibilitychange', relock);
    try { lock?.release(); } catch {} lock = null;
  }
  // Start the next waiting uploads.
  for (const u of uploads.filter((x) => !x.started && !x.error)) {
    if (uploads.filter((x) => x.started && !x.done && !x.error).length >= MAX_AT_ONCE) break;
    u.started = true;
    runUpload(u);
  }
  showProgress();
}

// Adds an upload to the list. Returns false if that file is already going.
function startUpload({ file, fields, thumbBlob, what }) {
  const key = fileKey(file);
  if (uploads.some((u) => u.key === key && !u.done && !u.error)) return false;
  const old = uploads.findIndex((u) => u.key === key);
  if (old >= 0) uploads.splice(old, 1);
  uploads.push({ key, file, fields, thumbBlob, what, title: fields.title, size: file.size, sent: 0, rate: 0, waiting: 0, error: '', started: false, done: false });
  uploadsChanged();
  return true;
}

async function runUpload(u) {
  const { file, fields, thumbBlob, what } = u;
  showProgress();
  try {
    // 1. Start, or carry on with what the server already has for this file.
    let id = savedUploadId(file), received = 0;
    if (id) {
      const st = await api('/uploads/' + id).catch(() => null);
      if (st) received = st.received; else id = null;
    }
    if (!id) {
      ({ id } = await api('/uploads', { method: 'POST', body: { name: file.name, size: file.size, type: file.type } }));
      try { localStorage.setItem(fileKey(file), id); } catch {}
    }
    // 2. Send the rest in pieces. Pieces grow on a good connection and shrink on a bad one.
    let piece = 1024 * 1024, delay = 2;
    const samples = [];
    u.sent = received; showProgress();
    while (received < file.size) {
      if (!navigator.onLine) { u.waiting = -1; showProgress(); await new Promise((r) => window.addEventListener('online', r, { once: true })); }
      const blob = file.slice(received, Math.min(received + piece, file.size));
      const t0 = Date.now();
      let res;
      try {
        res = await sendPiece(id, received, blob, (n) => { u.sent = received + n; showProgress(); });
      } catch {
        // Connection dropped: wait a little longer each time (up to 30 s), or until we're back online.
        piece = Math.max(256 * 1024, piece / 2);
        for (u.waiting = delay; u.waiting > 0; u.waiting--) {
          showProgress();
          if (await Promise.race([sleep(1000).then(() => false), new Promise((r) => window.addEventListener('online', () => r(true), { once: true }))])) break;
        }
        u.waiting = 0; delay = Math.min(delay * 2, 30);
        const st = await api('/uploads/' + id).catch(() => null);
        if (st) received = st.received;
        u.sent = received;
        continue;
      }
      if (res.status === 409) { received = res.data.received; u.sent = received; continue; }
      if (res.status === 404) { try { localStorage.removeItem(fileKey(file)); } catch {} throw new Error(res.data.error || 'That upload expired. Please choose the file again.'); }
      if (res.status === 401) throw new Error('You were signed out. Please sign in again; choosing the same file will carry on from where it stopped.');
      if (res.status >= 400) {
        // Server or proxy trouble: treat like a dropped connection.
        if (res.status >= 500 || res.status === 408) { await sleep(delay * 1000); delay = Math.min(delay * 2, 30); continue; }
        throw new Error(res.data.error || `Upload failed (error ${res.status}).`);
      }
      received = res.data.received; u.sent = received; delay = 2;
      samples.push([blob.size, Date.now() - t0]); if (samples.length > 5) samples.shift();
      u.rate = samples.reduce((a, s) => a + s[0], 0) / (samples.reduce((a, s) => a + s[1], 0) / 1000 || 1);
      // Bigger pieces mean fewer pauses between them. Grow while a piece takes under 20 s.
      if (Date.now() - t0 < 20000) piece = Math.min(piece * 2, 8 * 1024 * 1024 - 1024);
      else if (Date.now() - t0 > 60000) piece = Math.max(256 * 1024, piece / 2);
      showProgress();
    }
    // 3. All there: publish it with its title and topics.
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    fd.append('upload_id', id);
    if (thumbBlob) fd.append('thumb', thumbBlob, 'thumb.jpg');
    let data, res;
    for (let tries = 0; ; tries++) {
      try {
        res = await fetch('/api/videos', { method: 'POST', headers: { authorization: 'Bearer ' + state.token }, body: fd });
        data = await res.json().catch(() => ({}));
        break;
      } catch { if (tries > 5) throw new Error('Could not reach the server to finish. Choose the same file again to retry; it is already uploaded.'); await sleep(3000); }
    }
    if (!res.ok) throw new Error((data.error || 'Upload failed.') + ' Your file is saved: fix this and choose the same file again, it will not upload again.');
    try { localStorage.removeItem(fileKey(file)); } catch {}
    u.done = true; u.videoId = data.video.id; u.file = null; u.thumbBlob = null;
    toast(data.message || `Your ${what} is uploaded.`);
  } catch (err) {
    u.error = err.message || 'Upload failed.';
  }
  uploadsChanged();
}

export async function pendingVideosHtml() {
  const vids = await api('/admin/videos/pending');
  const preview = (v) => v.youtube_id ? `<div class="yt-player" style="max-height:320px"><iframe src="https://www.youtube-nocookie.com/embed/${esc(v.youtube_id)}?rel=0" title="${esc(v.title)}" referrerpolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe></div>
      <a class="small" href="${esc(v.youtube_url)}" target="_blank" rel="noopener">▶ YouTube link</a>`
    : v.kind === 'audio' ? `<audio src="${esc(v.src)}" controls preload="metadata" style="width:100%"></audio>`
    : v.kind === 'file' ? `<a class="btn small ghost" href="${esc(v.src)}" target="_blank" rel="noopener" style="text-decoration:none">📄 Open ${esc(v.original_name || 'file')}</a>`
    : `<video src="${esc(v.src)}" controls preload="metadata" style="width:100%;max-height:320px;background:#000;border-radius:8px"></video>`;
  return `<h3 style="margin-top:16px">Uploads waiting for review (${vids.length})</h3>` + (vids.length
    ? vids.map((v) => `<div class="card" data-vid="${v.id}">${preview(v)}
      <div class="item-title" style="margin-top:8px">${kindOf(v.kind).icon} ${esc(v.title)}</div><div class="muted small">${v.speaker ? '🎤 ' + esc(v.speaker) + ' · ' : ''}by ${esc(v.channel_name)} · ${ago(v.created_at)}${v.status === 'approved' ? ' · already public, new topic to review' : ''}</div>
      <div class="vtopics">${(v.topics || []).map((t) => `<span class="chip">${t.icon} ${esc(t.label)}${t.pending ? ` <b>NEW</b> <button class="btn small ghost" data-dt="${esc(t.key)}" title="Remove this topic everywhere" style="padding:0 6px">✕</button>` : ''}</span>`).join('')}</div>
      ${v.description ? `<div class="small" style="margin-top:4px">${esc(v.description)}</div>` : ''}
      <div class="row" style="margin-top:8px"><span class="spacer"></span>${v.status === 'approved' ? '<button class="btn small" data-vs="approved">Approve new topic</button>'
        : '<button class="btn small danger" data-vs="rejected">Reject</button><button class="btn small" data-vs="approved">Approve</button>'}</div></div>`).join('')
    : '<div class="empty">Nothing waiting.</div>');
}
