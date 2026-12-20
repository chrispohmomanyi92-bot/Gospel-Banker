// SDA Hymnal: the 1985 English index with public-domain words and sheet music
// (static files under /hymnal), plus hymns in other languages that moderators
// add, each linked to its English hymn number and title.
import { api, esc, toast, state } from './app.js';
import { mountStatus } from './library-offline.js';

const $ = (sel, el = document) => el.querySelector(sel);
const LANG_KEY = 'gb_hymn_lang';
const isStaff = () => ['admin', 'moderator'].includes(state.user?.role);
let english = null;
let languages = null;

export async function englishHymnal() {
  if (!english) english = await fetch('/hymnal/en.json').then((r) => { if (!r.ok) throw new Error('Could not load the hymnal.'); return r.json(); });
  return english;
}
export async function hymnLanguages() {
  if (!languages) languages = await fetch('/api/hymnal/languages').then((r) => r.json());
  return languages;
}
export const savedLang = () => { try { return localStorage.getItem(LANG_KEY) || 'en'; } catch { return 'en'; } };
// Languages that have hymns uploaded. English always has the bundled hymnal.
const available = (langs) => langs.filter((l) => l.code === 'en' || l.count > 0);
const saveLang = (l) => { try { localStorage.setItem(LANG_KEY, l); } catch {} };
const enHymn = (n) => english?.hymns.find((h) => h.n === Number(n));
// The bundled English hymns with the ones admins added or filled in on top.
async function englishList() {
  const added = await api('/hymns?lang=en').catch(() => []);
  const byNum = new Map(english.hymns.map((h) => [h.n, { number: h.n, title: h.t, has_words: Boolean(h.v), has_score: Boolean(h.s) }]));
  for (const a of added) {
    const b = byNum.get(a.number);
    byNum.set(a.number, { number: a.number, title: a.title, has_words: a.has_words || Boolean(b?.has_words), has_score: a.has_score || Boolean(b?.has_score) });
  }
  return [...byNum.values()].sort((x, y) => x.number - y.number);
}

// Language picker used on the home screen and on the hymnal pages.
// Members only see languages that have hymns; admins also get the empty ones, to add the first hymn.
export function langSelect(langs, current, id = 'hymnLang', { forStaff = false } = {}) {
  const opt = (l) => `<option value="${l.code}" ${l.code === current ? 'selected' : ''} title="${esc(l.name)}">${esc(l.native)}${l.code !== 'en' && l.count ? ` (${l.count})` : ''}</option>`;
  const empty = langs.filter((l) => !available(langs).includes(l));
  return `<select id="${id}" class="lang-select" aria-label="Hymnal language">${available(langs).map(opt).join('')}${
    forStaff && empty.length ? `<optgroup label="Add a language (no hymns yet)">${empty.map(opt).join('')}</optgroup>` : ''}</select>`;
}

export async function renderHymnal(view, args) {
  const [langArg, numArg] = args;
  const [langs] = await Promise.all([hymnLanguages(), englishHymnal()]);
  const usable = isStaff() ? langs : available(langs);
  const lang = usable.some((l) => l.code === langArg) ? langArg : null;
  if (!lang) { const s = savedLang(); location.hash = `#/hymnal/${usable.some((l) => l.code === s) && s !== langArg ? s : 'en'}`; return; }
  saveLang(lang);
  if (numArg) return renderHymn(view, langs, lang, Number(numArg));
  return renderList(view, langs, lang);
}

// One note for the whole hymnal, so each hymn doesn't repeat its permission line.
const ABOUT = {
  en: `<p>Numbers and titles follow the <b>Seventh-day Adventist Hymnal (1985)</b>.</p>
    <p>Songs numbered above 695 are a <b>supplement</b> of extra songs, also used with permission.</p>
    <p>Words of hymns in the public domain are free to share. All other hymn words are <b>used with permission</b>.</p>
    <p>Sheet music is from the public-domain Open Hymnal Project, so the tune or key may differ from the one in your hymnal.</p>`,
  sw: `<p>These hymns are from <b>Nyimbo za Kristo</b>, each linked to its matching English hymn number.</p>
    <p>The words are <b>used with permission</b>.</p>`,
};
// The About note says "used with permission" once, so it's left off each hymn's source line.
const shownSource = (src) => String(src || '').replace(/\s*Used with permission\.?\s*$/i, '').trim();
const aboutText = (lang, info) => ABOUT[lang]
  || `<p>${esc(info.native)} hymns are added by moderators who have permission from the publisher, or when the words are in the public domain. Each hymn shows its source.</p>`;

function aboutDialog(lang, info) {
  const dlg = document.createElement('dialog');
  dlg.className = 'hymnal-about';
  dlg.innerHTML = `<form method="dialog"><h3>ℹ️ About this hymnal</h3>${aboutText(lang, info)}
    <div class="row"><span class="spacer"></span><button class="btn" value="ok">Close</button></div></form>`;
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}

async function renderList(view, langs, lang) {
  const info = langs.find((l) => l.code === lang);
  const list = lang === 'en' ? await englishList() : await api('/hymns?lang=' + lang).catch((err) => {
    // Offline and this language's list was never saved (e.g. a language with no hymns yet): show it empty.
    if (err instanceof TypeError || !navigator.onLine) return [];
    throw err;
  });
  const sectionOf = (n) => english.sections.find((s) => n >= s.first && n <= s.last)?.title || '';
  view.innerHTML = `<div class="page narrow hymnal">
    <a href="#/feed" class="muted small" style="text-decoration:none">← Home</a>
    <div class="row" style="margin:6px 0 4px;flex-wrap:wrap;gap:8px"><h2 style="flex:1;margin:0;min-width:180px">🎵 SDA Hymnal</h2>
      <button class="btn small ghost" id="aboutHymnal" aria-haspopup="dialog">ℹ️ About</button>
      ${isStaff() ? '<button class="btn small gold" id="addHymn">+ Add hymn</button>' : ''}</div>
    <div class="hymnal-tools">${langSelect(langs, lang, 'hymnLang', { forStaff: isStaff() })}
      <input type="search" id="hymnSearch" placeholder="Number or title…" autocomplete="off" aria-label="Search hymns"></div>
    <p class="muted small" style="margin:6px 0 12px">${lang === 'en'
      ? `${esc(english.name)}. 📝 marks hymns with words, 🎼 those with sheet music.`
      : `${esc(info.native)} hymns, each with its English hymn number and title.`}</p>
    <p class="offline-status small" id="offlineStatus" hidden></p>
    <div id="hymnList"></div></div>`;
  mountStatus($('#offlineStatus', view), 'hymnal');
  const draw = (term = '') => {
    const t = term.trim().toLowerCase();
    const rows = list.filter((h) => !t || String(h.number) === t || String(h.english_number) === t || h.title.toLowerCase().includes(t) || (h.english_title || '').toLowerCase().includes(t));
    let lastSec = '';
    $('#hymnList').innerHTML = rows.length ? `<div class="card hymn-list">${rows.map((h) => {
      const sec = lang === 'en' && !t ? sectionOf(h.number) : '';
      const head = sec && sec !== lastSec ? `<div class="hymn-sec">${esc((lastSec = sec))}</div>` : '';
      return `${head}<a class="hymn-row" href="#/hymnal/${lang}/${h.number}"><span class="hn">${h.number}</span>
        <span class="ht"><b>${esc(h.title)}</b>${h.english_number ? `<span class="en-link small" role="link" tabindex="0" data-en="${h.english_number}" title="Open English hymn ${h.english_number}">🇬🇧 English #${h.english_number} · ${esc(h.english_title || '')}</span>` : ''}</span>
        <span class="hb">${h.has_words ? '<span title="Words">📝</span>' : ''}${h.has_score || (h.english_number && enHymn(h.english_number)?.s) ? '<span title="Sheet music">🎼</span>' : ''}</span></a>`;
    }).join('')}</div>`
      : lang === 'en' ? '<div class="empty">No hymn matches that.</div>'
      : `<div class="empty"><div style="font-size:2rem">🎵</div><b>No ${esc(info.native)} hymns yet</b>
          <p>Most translated SDA hymnals are still under copyright, so hymns are added by moderators who have permission from the publisher, or when the words are in the public domain.</p>
          ${isStaff() ? '<p>Use “+ Add hymn” to add one, with its English number.</p>' : '<p>Meanwhile, the English hymnal and its sheet music are ready to use.</p>'}
          <a class="btn ghost" style="text-decoration:none" href="#/hymnal/en">Open the English hymnal</a></div>`;
  };
  draw();
  // Tapping the English number/title on a row opens that English hymn, not this one.
  const openEn = (e) => {
    const el = e.target.closest('.en-link');
    if (!el || (e.type === 'keydown' && e.key !== 'Enter')) return;
    e.preventDefault(); e.stopPropagation();
    location.hash = `#/hymnal/en/${el.dataset.en}`;
  };
  $('#hymnList').addEventListener('click', openEn);
  $('#hymnList').addEventListener('keydown', openEn);
  $('#hymnSearch').oninput = (e) => draw(e.target.value);
  $('#hymnLang').onchange = (e) => { location.hash = `#/hymnal/${e.target.value}`; };
  const add = $('#addHymn');
  if (add) add.onclick = () => hymnDialog(lang, info, null);
  $('#aboutHymnal').onclick = () => aboutDialog(lang, info);
}

async function renderHymn(view, langs, lang, number) {
  const info = langs.find((l) => l.code === lang);
  let h;
  if (lang === 'en') {
    const e = enHymn(number);
    const added = await api(`/hymns/en/${number}`).catch(() => null);
    if (!e && !added) { location.hash = '#/hymnal/en'; return; }
    h = { lang, number, title: e?.t, verses: e?.v || [], refrain: e?.r || '', tune: e?.s, abc: e?.s ? `/hymnal/scores/en-${e.n}.abc` : null, bundled: Boolean(e) };
    if (added) {
      // Admin entries fill in or replace the bundled words; an uploaded score is shown first.
      Object.assign(h, { id: added.id, title: added.title, source: added.source, score_url: added.score_url, score_type: added.score_type });
      if (added.verses.length) Object.assign(h, { verses: added.verses, refrain: added.refrain });
    }
  } else {
    h = await api(`/hymns/${lang}/${number}`);
    const e = h.english_number && enHymn(h.english_number);
    if (e?.s) { h.abc = `/hymnal/scores/en-${e.n}.abc`; h.tune = e.s; }
  }
  const section = lang === 'en' ? english.sections.find((s) => number >= s.first && number <= s.last)?.title : '';
  const hasMusic = Boolean(h.score_url || h.abc);
  const others = lang === 'en' ? await api('/hymns/english/' + number).catch(() => []) : [];
  const langName = (c) => langs.find((l) => l.code === c)?.native || c;
  const words = h.verses.length ? h.verses.map((v, i) => `<div class="stanza"><span class="sn">${i + 1}</span><p>${esc(v).replace(/\n/g, '<br>')}</p></div>
      ${h.refrain && i === 0 ? `<div class="stanza refrain"><span class="sn">R</span><p>${esc(h.refrain).replace(/\n/g, '<br>')}</p></div>` : ''}`).join('')
    : `<div class="empty small-empty"><b>Words not shown</b><p>${lang === 'en'
      ? `The words of this hymn haven't been added yet. You'll find it as hymn ${number} in your SDA Hymnal.`
      : 'No words were added for this hymn yet.'}</p></div>`;
  view.innerHTML = `<div class="page narrow hymn-page">
    <div class="row"><a href="#/hymnal/${lang}" class="muted small" style="text-decoration:none">← ${esc(info.native)} hymnal</a><span class="spacer"></span>
      ${isStaff() ? `<button class="btn small ghost" id="editHymn">${lang === 'en' && !h.id ? '+ Add words / music' : 'Edit'}</button>` : ''}</div>
    <div class="hymn-head"><span class="hymn-num">${h.number}</span><div><h2>${esc(h.title)}</h2>
      ${section ? `<div class="muted small">${esc(section)}</div>` : ''}
      ${h.english_number ? `<a class="en-ref" href="#/hymnal/en/${h.english_number}">🇬🇧 English #${h.english_number} · ${esc(h.english_title || '')}</a>` : ''}</div></div>
    ${others.length ? `<div class="also-in">Also in: ${others.map((o) => `<a href="#/hymnal/${o.lang}/${o.number}">${esc(langName(o.lang))} #${o.number}</a>`).join(' · ')}</div>` : ''}
    <div class="seg hymn-tabs"><a href="#" data-tab="words" class="active">📝 Words</a><a href="#" data-tab="music" class="${hasMusic ? '' : 'dim'}">🎼 Sheet music</a></div>
    <div id="hymnWords">${words}</div>
    <div id="hymnMusic" hidden></div>
    <div class="row chapter-nav">
      ${number > 1 && lang === 'en' ? `<a class="btn ghost small" href="#/hymnal/en/${number - 1}">‹ ${number - 1}</a>` : '<span></span>'}<span class="spacer"></span>
      ${lang === 'en' && number < (h.last || english.hymns.length) ? `<a class="btn ghost small" href="#/hymnal/en/${number + 1}">${number + 1} ›</a>` : ''}</div>
    ${shownSource(h.source) ? `<p class="muted small">Source: ${esc(shownSource(h.source))}</p>` : ''}</div>`;
  const tabs = view.querySelectorAll('.hymn-tabs a');
  tabs.forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    tabs.forEach((x) => x.classList.toggle('active', x === a));
    const music = a.dataset.tab === 'music';
    $('#hymnWords').hidden = music; $('#hymnMusic').hidden = !music;
    if (music && !$('#hymnMusic').dataset.done) showMusic($("#hymnMusic"), h, lang, number, info);
  }));
  if (new URLSearchParams(location.hash.split('?')[1] || '').get('music')) tabs[1].click();
  const edit = $('#editHymn');
  if (edit) edit.onclick = () => hymnDialog(lang, info, h);
}

// Sheet music in the hymn's own language: the English Open Hymnal score is re-labelled with
// the translated words, syllable by syllable, when every syllable has a note (Swahili only for now,
// whose syllables are regular). Otherwise the tune is shown without the English words.
const V = 'aeiou';
function swSyl(word) {
  const w = word.replace(/[’']/g, ''); const out = []; let cur = '';
  for (let i = 0; i < w.length; i++) {
    const c = w[i], lc = c.toLowerCase(); cur += c;
    if (V.includes(lc)) { out.push(cur); cur = ''; continue; }
    if (!/[a-z]/i.test(c)) continue;
    const nx = (w[i + 1] || '').toLowerCase();
    if (lc === 'm' && cur.replace(/[^a-z]/ig, '').length === 1 && nx && /[a-z]/.test(nx) && !V.includes(nx) && !'bvwy'.includes(nx)) { out.push(cur); cur = ''; }
  }
  if (cur) { if (out.length) out[out.length - 1] += cur; else out.push(cur); }
  return out;
}
const words = (t) => t.split(/\s+/).filter((w) => /[a-z]/i.test(w));
const swStream = (text) => words(text).flatMap((w) => { const s = swSyl(w); return s.map((x, i) => x + (i < s.length - 1 ? '-' : '')); });
const slotsOf = (wline) => wline.replace(/^w:/, '').replace(/\d+\.~?/, ' ').split(/\s+/).filter((t) => t && t !== '|')
  .flatMap((t) => t.split(/(?<=-)(?=.)/)).length;
// Returns ABC text with the English words replaced by the given verses (or no words), and how many verses fitted.
function refitWords(abc, verses, refrain) {
  const lines = abc.split('\n');
  const blocks = []; // {at: index of S1V1 line, wIdx: [indexes of following w: lines]}
  lines.forEach((l, i) => {
    if (/^\[V:\s*S1V1\]/.test(l)) { const w = []; let j = i + 1; while (lines[j]?.startsWith('w:')) w.push(j++); blocks.push({ at: i, w }); }
  });
  const sizes = blocks.map((b) => (b.w.length ? slotsOf(lines[b.w[0]]) : 0));
  const total = sizes.reduce((a, b) => a + b, 0);
  const streams = verses.map((v) => swStream(v + (refrain ? '\n' + refrain : '')));
  const fits = streams.map((s, k) => ({ k, s })).filter(({ s }) => total && (s.length === total || s.length === total - 1));
  const drop = new Set(lines.map((l, i) => (/^[wW]:/.test(l) ? i : -1)).filter((i) => i >= 0));
  const insert = new Map();
  blocks.forEach((b, bi) => {
    if (!b.w.length) return;
    const start = sizes.slice(0, bi).reduce((a, c) => a + c, 0);
    const shared = b.w.length === 1; // a refrain line sung once
    const out = [];
    fits.forEach(({ k, s }, fi) => {
      if (shared && fi > 0) return;
      const part = s.slice(start, start + sizes[bi]).map((x) => x.replace(/[\\\-~*_|]/g, (m) => (m === '-' ? '-' : '')));
      while (part.length < sizes[bi]) part.push('*');
      if (bi === 0 || (bi > 0 && start === 0)) part[0] = `${k + 1}.~${part[0]}`;
      out.push('w: ' + part.join(' ').replace(/- /g, '- '));
    });
    insert.set(b.at, out);
  });
  const res = [];
  lines.forEach((l, i) => { if (drop.has(i)) return; res.push(l); if (insert.has(i)) res.push(...insert.get(i)); });
  return { abc: res.join('\n'), fitted: fits.map((f) => f.k + 1), total, counts: streams.map((s) => s.length) };
}

let abcjsLoading = null;
function loadAbcjs() {
  if (window.ABCJS) return Promise.resolve(window.ABCJS);
  abcjsLoading ||= new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = '/vendor/abcjs-6.7.2.min.js';
    s.onload = () => ok(window.ABCJS);
    s.onerror = () => { abcjsLoading = null; fail(new Error('Could not load the music viewer.')); };
    document.head.append(s);
  });
  return abcjsLoading;
}

async function showMusic(box, h, lang, number, info) {
  box.dataset.done = '1';
  const hymnary = `https://hymnary.org/search?qu=${encodeURIComponent(`${h.english_title || h.title}`)}`;
  const parts = [];
  if (h.score_url) {
    parts.push(h.score_type === 'pdf'
      ? `<div class="card"><b>Sheet music (PDF)</b><div class="muted small" style="margin:4px 0 10px">Added for this ${esc(lang === 'en' ? '' : 'language’s ')}hymn.</div><a class="btn" style="text-decoration:none" href="${h.score_url}" target="_blank" rel="noopener">Open sheet music ↗</a></div>`
      : `<a href="${h.score_url}" target="_blank" rel="noopener"><img class="score-img" src="${h.score_url}" alt="Sheet music for ${esc(h.title)}"></a>`);
  }
  if (h.abc) parts.push(`<div class="score-note muted small">${lang === 'en' ? '' : `<div class="fit-note"></div>Tune from <a href="#/hymnal/en/${h.english_number}">English #${h.english_number}</a>. `}Public-domain setting${h.tune && h.tune !== 'score' ? `, tune “${esc(h.tune)}”` : ''}, from the Open Hymnal Project. Your hymnal may use a different tune or key.</div>
    <div class="score-actions"><button class="btn ghost small" data-zoom="-1">A−</button><button class="btn ghost small" data-zoom="1">A+</button></div>
    <div class="score" id="score"><div class="empty">Drawing the music…</div></div>`);
  if (!parts.length) parts.push(`<div class="empty small-empty"><b>No sheet music here yet</b><p>We only show scores that are in the public domain or shared with permission.${isStaff() ? ' You can upload a score with “Edit”.' : ''}</p>
    <a class="btn ghost small" style="text-decoration:none" href="${hymnary}" target="_blank" rel="noopener">Look for it on Hymnary.org ↗</a></div>`);
  box.innerHTML = parts.join('');
  if (!h.abc) return;
  try {
    const [ABCJS, raw] = await Promise.all([loadAbcjs(), fetch(h.abc).then((r) => { if (!r.ok) throw new Error('Could not load the music.'); return r.text(); })]);
    // Credits are shown above the score instead of inside it, where they get cut off on phones.
    const credits = [...raw.matchAll(/^C:\s*(.+)$/gm)].map((m) => m[1].trim()).filter((c) => !/^copyright/i.test(c) && (lang === 'en' || !/^words/i.test(c)));
    let text = raw.replace(/^[CS]:.*\n/gm, '');
    if (lang !== 'en') {
      text = text.replace(/^T:.*$/m, `T: ${h.title.replace(/[\\%]/g, '')}`);
      const r = lang === 'sw' && h.verses.length ? refitWords(text, h.verses, h.refrain) : null;
      const fitted = r?.fitted || [];
      text = r ? r.abc : text.replace(/^[wW]:.*\n/gm, '');
      const name = esc(info?.name || 'These');
      $('.fit-note', box).innerHTML = fitted.length
        ? `<b>${name} words set under the notes</b>${fitted.length < h.verses.length ? ` (verse${fitted.length > 1 ? 's' : ''} ${fitted.join(', ')}; the other verses don't fit this tune note for note, so read them in Words)` : ''}. Placed automatically by syllable, so check the timing against your hymnal.<br>`
        : `<b>Tune only.</b> The ${name} words don't fit this English setting note for note, so they aren't printed under the music. Read them in Words${isStaff() ? ', or upload a scan of the Swahili score with “Edit”' : ''}.<br>`;
    }
    if (credits.length) $('.score-note', box).insertAdjacentHTML('beforeend', `<div class="credits">${credits.map(esc).join('<br>')}</div>`);
    let scale = window.innerWidth < 600 ? 0.9 : 1.15;
    const draw = () => ABCJS.renderAbc('score', text, { responsive: 'resize', scale, staffwidth: Math.max(320, Math.min(760, box.clientWidth - 24)), add_classes: true, paddingleft: 4, paddingright: 4 });
    draw();
    box.querySelectorAll('[data-zoom]').forEach((b) => (b.onclick = () => { scale = Math.min(2, Math.max(0.6, scale + Number(b.dataset.zoom) * 0.15)); draw(); }));
  } catch (err) {
    $('#score', box).innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

async function uploadHymn(method, path, fd) {
  const res = await fetch('/api' + path, { method, body: fd, headers: { authorization: 'Bearer ' + state.token } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not save the hymn.');
  return data;
}

function hymnDialog(lang, info, h) {
  const en = lang === 'en';
  const saved0 = Boolean(h?.id); // an entry already in the database (otherwise we create one)
  const dlg = document.createElement('dialog');
  dlg.innerHTML = `<form><h3>${saved0 ? 'Edit' : 'Add'} ${esc(info.native)} hymn${h && !saved0 ? ` ${h.number}` : ''}</h3>
    <p class="muted small">Only add words or music that are in the public domain, or that the publisher has allowed you to share.</p>
    <div class="row"><label class="field" style="flex:1"><span>Hymn number</span><input type="number" name="number" min="1" max="2000" required value="${h?.number ?? ''}"></label>
      ${en ? '' : `<label class="field" style="flex:1"><span>English SDA Hymnal number</span><input type="number" name="english_number" min="1" max="2000" value="${h?.english_number ?? ''}"></label>`}</div>
    <div class="muted small en-preview" id="enPreview"></div>
    <label class="field"><span>Title</span><input type="text" name="title" required maxlength="160" value="${esc(h?.title || '')}"></label>
    <label class="field"><span>Words (leave a blank line between verses)</span><textarea name="words" rows="8">${esc((h?.verses || []).join('\n\n'))}</textarea></label>
    <label class="field"><span>Refrain / chorus (optional)</span><textarea name="refrain" rows="3">${esc(h?.refrain || '')}</textarea></label>
    <label class="field"><span>Sheet music / music notes (optional): photo, scan or PDF</span><input type="file" name="score" accept="image/jpeg,image/png,image/webp,application/pdf"></label>
    ${h?.score_url ? '<label class="row small" style="gap:6px;margin:-6px 0 10px"><input type="checkbox" name="remove_score" value="1"> Remove the current sheet music</label>' : ''}
    <label class="field"><span>Source and permission</span><input type="text" name="source" required maxlength="300" placeholder="e.g. ${en ? 'SDA Hymnal 1985' : 'Nyimbo za Kristo'}, used with permission of …" value="${esc(h?.source || '')}"></label>
    <div class="row">${saved0 ? `<button class="btn danger small" type="button" id="delHymn">${en && h.bundled ? 'Remove added words & music' : 'Delete'}</button>` : ''}<span class="spacer"></span>
      <button class="btn ghost" type="button" id="cancelHymn">Cancel</button><button class="btn">${saved0 ? 'Save' : 'Add hymn'}</button></div></form>`;
  document.body.append(dlg); dlg.showModal();
  const form = $('form', dlg);
  const preview = () => {
    if (en) return;
    const e = enHymn(form.english_number.value);
    $('#enPreview', dlg).textContent = form.english_number.value ? (e ? `English #${e.n}: ${e.t}` : 'No English hymn with that number.') : '';
  };
  if (!en) form.english_number.oninput = preview;
  preview();
  $('#cancelHymn', dlg).onclick = () => dlg.close();
  dlg.onclose = () => dlg.remove();
  const del = $('#delHymn', dlg);
  if (del) del.onclick = async () => {
    if (!confirm(en && h.bundled ? `Remove the words and music you added to hymn ${h.number}?` : `Delete hymn ${h.number}?`)) return;
    try { await api('/hymns/' + h.id, { method: 'DELETE' }); languages = null; dlg.close(); if (en && h.bundled) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = `#/hymnal/${lang}`; } catch (err) { toast(err.message, true); }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    if (!fd.get('score')?.size) fd.delete('score');
    fd.set('lang', lang);
    try {
      const saved = await uploadHymn(saved0 ? 'PUT' : 'POST', saved0 ? '/hymns/' + h.id : '/hymns', fd);
      languages = null;
      dlg.close(); toast(saved0 ? 'Hymn saved.' : 'Hymn added.');
      const target = `#/hymnal/${lang}/${saved.number}`;
      if (location.hash === target) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = target;
    } catch (err) { toast(err.message, true); }
  };
}
