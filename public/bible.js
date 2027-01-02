// Bible reader in two languages: the King James Version (public domain) and the Swahili Union
// Version (used with permission). The text is served as static files, one per book, so chapters
// you have read stay available offline. Everything works the same in both; only the language changes.
import { api, esc, toast, state } from './app.js';
import { mountStatus, offlineNotes, saveNotesOffline, saveLibraryOffline } from './library-offline.js';
import { swipeNav, takeSlideIn } from './hymnal.js';

const $ = (sel, el = document) => el.querySelector(sel);
const LAST_KEY = 'gb_bible_last';
// The reader's Bible language, remembered on the device. Book and chapter numbers are the same in
// both, so switching keeps the place.
export const BIBLES = {
  en: { base: '/bible/kjv', short: 'KJV', name: 'King James Version', label: 'English' },
  sw: { base: '/bible/suv', short: 'SUV', name: 'Swahili Union Version', label: 'Kiswahili' },
};
const LANG_KEY = 'gb_bible_lang';
// A verse opened from a Sabbath School lesson always shows in the KJV (the lesson quotes it),
// whatever language is picked, until the reader leaves the Bible or picks a language.
export const KJV_ONCE = 'gb_bible_kjv';
export const bibleLang = () => {
  try { return sessionStorage.getItem(KJV_ONCE) ? 'en' : localStorage.getItem(LANG_KEY) === 'sw' ? 'sw' : 'en'; } catch { return 'en'; }
};
// Once Kiswahili is picked, the Swahili Bible stays saved for offline use even after switching back.
export const setBibleLang = (l) => { try { sessionStorage.removeItem(KJV_ONCE); localStorage.setItem(LANG_KEY, l === 'sw' ? 'sw' : 'en'); if (l === 'sw') localStorage.setItem('gb_library_sw', '1'); } catch {} };
const booksCache = {};
const bookCache = new Map();

export async function bibleBooks(lang = bibleLang()) {
  if (!booksCache[lang]) {
    booksCache[lang] = fetch(`${BIBLES[lang].base}/books.json`).then((r) => { if (!r.ok) throw new Error(T[lang].loadBible); return r.json(); });
    booksCache[lang].catch(() => delete booksCache[lang]);
  }
  return booksCache[lang];
}
async function bookText(id, lang = bibleLang()) {
  const key = `${lang}:${id}`;
  if (!bookCache.has(key)) {
    const p = fetch(`${BIBLES[lang].base}/${id}.json`).then((r) => { if (!r.ok) throw new Error(T[lang].loadBook); return r.json(); });
    bookCache.set(key, p);
    p.catch(() => bookCache.delete(key));
  }
  return bookCache.get(key);
}

// Every word the Bible screens show, in English and Swahili.
const T = {
  en: {
    loadBible: 'Could not load the Bible.', loadBook: 'Could not load this book.', home: '← Home', title: 'Holy Bible',
    cont: 'Continue reading', ot: 'Old Testament', nt: 'New Testament', free: 'The King James Version is in the public domain.',
    goPh: 'Go to… e.g. John 3:16, Psalm 23', goAria: 'Go to a Bible reference', go: 'Go', goBad: 'Try a reference like "John 3:16" or "Psalm 23".',
    allBooks: '← All books', books: '← Books', opening: 'Opening…', egw: 'EGW commentary', on: 'On', off: 'Off', styleAria: 'Reading style: font, size and colours',
    of: (n) => `of ${n}`, tapHint: (on) => `tap a verse to share it${on ? ' or see its commentary' : ''}`, highlight: 'Highlight', share: 'Share ↗', clear: 'Clear selection',
    add: 'Add', myNote: 'My note', addAria: (staff) => (staff ? 'Add a comment or a note' : 'Add my own note'), hide: 'Hide ✕', hideAria: 'Hide commentary',
    noneYet: (r) => `No EGW comments on ${r} here yet`, searchFor: (r) => `Search EGW Writings for ${r} ↗`, noneVerse: (v) => `No EGW comment on verse ${v}.`,
    verseBack: (v) => `‹ Verse ${v}`, nextComment: (v) => `Next comment: verse ${v} ›`, mineTag: '🔒 My note · only you can see it',
    link: 'Link', readFull: 'Read the full comment', edit: 'Edit', vol: 'vol.', page: 'p.', original: 'Original', find: 'Find on EGW Writings ↗', untranslated: '',
    shared: (r, short) => `(${r}, ${short}). Shared from The Gospel Banker`, copied: (r) => `${r} copied. Paste it anywhere to share.`,
    rsTitle: 'Reading style', done: 'Done', size: 'Text size', smaller: 'Smaller text', bigger: 'Bigger text', font: 'Font', sample: 'In the beginning was the Word',
    boxColour: 'Commentary box colour', language: 'Bible language', backLesson: '← Back to lesson',
    colours: { gold: 'Gold', blue: 'Sky blue', green: 'Green', purple: 'Lavender', rose: 'Rose', sand: 'Sand', grey: 'Grey', night: 'Night' },
    hl: 'Highlight', underline: 'Underline', current: 'Current', removeHl: 'Remove highlight',
    hlNames: { red: 'Red', green: 'Green', blue: 'Blue', cyan: 'Cyan', magenta: 'Magenta', yellow: 'Yellow', purple: 'Purple', orange: 'Orange', pink: 'Pink' },
    chooseBook: 'Choose a book', close: 'Close', nowReading: 'Now reading', booksBack: '‹ Books', chooseChapter: 'Choose a chapter',
    dlgEdit: 'Edit', dlgAdd: 'Add', kindShared: 'EGW comment', kindMine: 'my note', forAll: 'EGW comment for everyone', forAllSub: 'All readers will see it',
    priv: '🔒 My private note', privSub: 'Only you will see it', isShared: 'This comment is shown to every reader.', isMine: '🔒 Only you can see this note.',
    from: 'From verse', to: 'To verse (optional)', heading: 'Heading (optional)', headingPh: 'e.g. The Eternity of Christ', commentOrNote: 'Comment or note',
    copyright: 'The EGW Bible Commentary is copyrighted by the Ellen G. White Estate. Add short quotes with their reference, or longer text only if you have permission.',
    source: 'Source', sourceOpt: 'Source (optional)', sourcePh: 'e.g. SDA Bible Commentary, vol. 5, p. 1126', linkOpt: 'Link (optional)',
    del: 'Delete', cancel: 'Cancel', save: 'Save', delMine: 'Delete your note?', delShared: 'Delete this comment for everyone?',
    savedShared: 'Comment saved for everyone.', savedMine: 'Note saved. Only you can see it.', egwAria: 'Ellen G. White commentary',
    gripAria: 'Drag to make the commentary bigger or smaller', whereAria: 'Book and chapter', prevAria: 'Previous', nextAria: 'Next',
    pickAria: (r) => `Now reading ${r}. Choose another book or chapter`, egwComment: 'EGW comment', langAria: 'Bible language: English. Tap for Kiswahili',
    verseLang: '🌐 SW', verseLangAria: 'Show the chosen verses in Kiswahili', altFail: 'Could not load the other language. Check your internet.',
    readOther: 'Read in Swahili', readBack: 'Soma kwa Kiingereza', vlBack: '🌐 EN', vlBackAria: 'Show the chosen verses in English again',
  },
  sw: {
    loadBible: 'Imeshindikana kufungua Biblia.', loadBook: 'Imeshindikana kufungua kitabu hiki.', home: '← Nyumbani', title: 'Biblia Takatifu',
    cont: 'Endelea kusoma', ot: 'Agano la Kale', nt: 'Agano Jipya', free: 'Swahili Union Version © Bible Society of Kenya na Bible Society of Tanzania. Imetumiwa kwa ruhusa.',
    goPh: 'mf. Yohana 3:16, Zaburi 23', goAria: 'Nenda kwenye kifungu cha Biblia', go: 'Nenda', goBad: 'Jaribu kifungu kama "Yohana 3:16" au "Zaburi 23".',
    allBooks: '← Vitabu vyote', books: '← Vitabu', opening: 'Inafunguliwa…', egw: 'Maoni ya EGW', on: 'Yapo', off: 'Hayapo', styleAria: 'Mtindo wa kusoma: herufi, ukubwa na rangi',
    of: (n) => `kati ya ${n}`, tapHint: (on) => `gusa aya ili kuishiriki${on ? ' au kuona maoni yake' : ''}`, highlight: 'Weka rangi', share: 'Shiriki ↗', clear: 'Ondoa uchaguzi',
    add: 'Ongeza', myNote: 'Dokezo langu', addAria: (staff) => (staff ? 'Ongeza maoni au dokezo' : 'Ongeza dokezo langu'), hide: 'Ficha ✕', hideAria: 'Ficha maoni',
    noneYet: (r) => `Bado hakuna maoni ya EGW kwa ${r}`, searchFor: (r) => `Tafuta ${r} kwenye EGW Writings ↗`, noneVerse: (v) => `Hakuna maoni ya EGW kwa aya ya ${v}.`,
    verseBack: (v) => `‹ Aya ${v}`, nextComment: (v) => `Maoni yanayofuata: aya ${v} ›`, mineTag: '🔒 Dokezo langu · ni wewe tu unayeliona',
    link: 'Kiungo', readFull: 'Soma maoni kamili', edit: 'Hariri', vol: 'jalada', page: 'uk.', original: 'Asili', find: 'Tafuta kwenye EGW Writings ↗',
    untranslated: 'Kwa Kiingereza · bado halijatafsiriwa',
    shared: (r, short) => `(${r}, ${short}). Imeshirikiwa kutoka The Gospel Banker`, copied: (r) => `${r} imenakiliwa. Ibandike popote ili kuishiriki.`,
    rsTitle: 'Mtindo wa kusoma', done: 'Sawa', size: 'Ukubwa wa herufi', smaller: 'Herufi ndogo zaidi', bigger: 'Herufi kubwa zaidi', font: 'Aina ya herufi', sample: 'Hapo mwanzo kulikuwako Neno', fontNames: { nunito: 'Nunito (duara)', atkinson: 'Atkinson (rahisi kusoma)' },
    boxColour: 'Rangi ya kisanduku cha maoni', language: 'Lugha ya Biblia', backLesson: '← Rudi kwenye somo',
    colours: { gold: 'Dhahabu', blue: 'Samawati', green: 'Kijani', purple: 'Zambarau hafifu', rose: 'Waridi', sand: 'Mchanga', grey: 'Kijivu', night: 'Usiku' },
    hl: 'Weka rangi', underline: 'Pigia mstari', current: 'Iliyopo', removeHl: 'Ondoa rangi',
    hlNames: { red: 'Nyekundu', green: 'Kijani', blue: 'Bluu', cyan: 'Samawati', magenta: 'Majenta', yellow: 'Njano', purple: 'Zambarau', orange: 'Machungwa', pink: 'Waridi' },
    chooseBook: 'Chagua kitabu', close: 'Funga', nowReading: 'Unasoma sasa', booksBack: '‹ Vitabu', chooseChapter: 'Chagua sura',
    dlgEdit: 'Hariri', dlgAdd: 'Ongeza', kindShared: 'maoni ya EGW', kindMine: 'dokezo langu', forAll: 'Maoni ya EGW kwa wote', forAllSub: 'Wasomaji wote wataona',
    priv: '🔒 Dokezo langu la siri', privSub: 'Ni wewe tu utakayeliona', isShared: 'Maoni haya yanaonyeshwa kwa kila msomaji.', isMine: '🔒 Ni wewe tu unayeweza kuona dokezo hili.',
    from: 'Kuanzia aya', to: 'Hadi aya (si lazima)', heading: 'Kichwa (si lazima)', headingPh: 'mf. Umilele wa Kristo', commentOrNote: 'Maoni au dokezo',
    copyright: 'Maoni ya Biblia ya EGW yana hakimiliki ya Ellen G. White Estate. Ongeza nukuu fupi pamoja na marejeo yake, au maandishi marefu ikiwa tu una ruhusa.',
    source: 'Chanzo', sourceOpt: 'Chanzo (si lazima)', sourcePh: 'mf. SDA Bible Commentary, jalada 5, uk. 1126', linkOpt: 'Kiungo (si lazima)',
    del: 'Futa', cancel: 'Ghairi', save: 'Hifadhi', delMine: 'Ufute dokezo lako?', delShared: 'Ufute maoni haya kwa kila mtu?',
    savedShared: 'Maoni yamehifadhiwa kwa wote.', savedMine: 'Dokezo limehifadhiwa. Ni wewe tu unayeliona.', egwAria: 'Maoni ya Ellen G. White',
    gripAria: 'Buruta ili kukuza au kupunguza kisanduku cha maoni', whereAria: 'Kitabu na sura', prevAria: 'Iliyotangulia', nextAria: 'Inayofuata',
    pickAria: (r) => `Unasoma ${r}. Chagua kitabu au sura nyingine`, egwComment: 'Maoni ya EGW', langAria: 'Lugha ya Biblia: Kiswahili. Gusa kwa Kiingereza',
    verseLang: '🌐 EN', verseLangAria: 'Onyesha aya ulizochagua kwa Kiingereza', altFail: 'Imeshindikana kufungua lugha nyingine. Angalia intaneti yako.',
    readOther: 'Soma kwa Kiingereza', readBack: 'Read in Swahili', vlBack: '🌐 SW', vlBackAria: 'Onyesha aya ulizochagua kwa Kiswahili tena',
  },
};
const t = () => T[bibleLang()];

export function lastRead() {
  try { return JSON.parse(localStorage.getItem(LAST_KEY) || 'null'); } catch { return null; }
}
// The last place read: book and chapter, plus (once the reader scrolls or taps) the exact spot:
// verse at the top of the screen and how far into it (frac), the verse tapped (picked),
// the verse the EGW commentary is showing (egwVerse) and how far the commentary box is scrolled (egwTop).
const saveLast = (pos) => { try { localStorage.setItem(LAST_KEY, JSON.stringify(pos)); } catch {} };
export const lastLabel = (l) => `${l.name} ${l.chapter}${l.verse > 1 ? ':' + l.verse : ''}`;

// Common short forms of Swahili book names.
const SW_ALIAS = { mwa: 'mwanzo', kut: 'kutoka', law: 'mambo ya walawi', walawi: 'mambo ya walawi', hes: 'hesabu', kum: 'kumbukumbu la torati', yos: 'yoshua', amu: 'waamuzi',
  zab: 'zaburi', mit: 'mithali', mhu: 'mhubiri', wim: 'wimbo ulio bora', isa: 'isaya', yer: 'yeremia', omb: 'maombolezo', eze: 'ezekieli', dan: 'danieli',
  mt: 'mathayo', mk: 'marko', lk: 'luka', yn: 'yohana', yoh: 'yohana', mdo: 'matendo ya mitume', matendo: 'matendo ya mitume', rum: 'warumi', gal: 'wagalatia',
  efe: 'waefeso', flp: 'wafilipi', kol: 'wakolosai', ebr: 'waebrania', yak: 'yakobo', ufu: 'ufunuo wa yohana', ufunuo: 'ufunuo wa yohana' };

// "John 3:16", "1 cor 13", "ps 23:1-6", "Gen 1", "Yohana 3:16" -> { book, chapter, verse }
export async function parseRef(text) {
  const m = String(text).trim().toLowerCase().replace(/\s+/g, ' ').match(/^(\d\s?)?([a-z][a-z .]*?)\.?\s*(\d+)?(?:\s*[:.]\s*(\d+))?(?:\s*-\s*\d+)?$/);
  if (!m) return null;
  const name = ((m[1] || '').replace(/\s/g, '') + ' ' + m[2]).trim().replace(/\s+/g, ' ');
  const flat = name.replace(/[ .]/g, '');
  // Book names in either language work ("Yohana 3:16" or "John 3:16").
  const [en, sw] = await Promise.all([bibleBooks('en'), bibleBooks('sw').catch(() => [])]);
  const alias = { psalm: 'psalms', ps: 'psalms', song: 'song of solomon', songs: 'song of solomon', sos: 'song of solomon', jn: 'john', mt: 'matthew', mk: 'mark', lk: 'luke', rev: 'revelation', revelations: 'revelation', jas: 'james', phil: 'philippians', phm: 'philemon', jud: 'judges', judg: 'judges' };
  const target = (alias[flat] || SW_ALIAS[flat] || name).replace(/[ .]/g, '');
  const find = (list) => list.find((x) => x.name.toLowerCase().replace(/ /g, '') === target)
    || list.find((x) => x.abbrev === target)
    || list.find((x) => x.name.toLowerCase().replace(/ /g, '').startsWith(target) && target.length >= 2);
  const b = find(en) || find(sw);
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
  return `<form class="row bible-go" id="bibleGo"><input type="search" name="ref" placeholder="${t().goPh}" autocomplete="off" aria-label="${t().goAria}"><button class="btn">${t().go}</button></form>`;
}
function wireRefForm(view) {
  $('#bibleGo', view).onsubmit = async (e) => {
    e.preventDefault();
    const ref = await parseRef(new FormData(e.target).get('ref'));
    if (!ref) return toast(t().goBad, true);
    location.hash = `#/bible/${ref.book}/${ref.chapter}${ref.verse ? '?v=' + ref.verse : ''}`;
  };
}

// English / Kiswahili switch. Changing it redraws the same screen in the other language.
const langSwitch = () => `<div class="bible-lang" role="group" aria-label="Bible language / Lugha ya Biblia">${Object.entries(BIBLES).map(([id, b]) =>
  `<button type="button" data-lang="${id}"${id === bibleLang() ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}><b>${b.label}</b><small>${b.short}</small></button>`).join('')}</div>`;
function wireLangSwitch(el, redraw) {
  el.querySelectorAll('[data-lang]').forEach((b) => (b.onclick = () => { if (b.dataset.lang === bibleLang()) return; setBibleLang(b.dataset.lang); saveLibraryOffline(); redraw(); }));
}

async function renderIndex(view, list) {
  const last = lastRead();
  const name = last ? (list.find((b) => b.id === last.book)?.name || last.name) : '';
  const group = (tt, label) => `<h3 class="bible-h">${label}</h3><div class="book-grid">${list.filter((b) => b.testament === tt)
    .map((b) => `<a href="#/bible/${b.id}">${esc(b.name)}</a>`).join('')}</div>`;
  view.innerHTML = `<div class="page narrow">
    <a href="#/feed" class="muted small" style="text-decoration:none">${t().home}</a>
    <h2 style="margin:6px 0 2px">📖 ${t().title}</h2>
    <p class="muted" style="margin-top:0">${BIBLES[bibleLang()].name}</p>
    ${langSwitch()}
    <p class="offline-status small" id="offlineStatus" hidden></p>
    ${refForm()}
    ${last ? `<a class="card row continue" href="#/bible/${last.book}/${last.chapter}"><span style="font-size:1.5rem">🔖</span><div style="flex:1"><b>${t().cont}</b><div class="muted small">${esc(lastLabel({ ...last, name }))}</div></div><span>›</span></a>` : ''}
    ${group('OT', t().ot)}${group('NT', t().nt)}
    <p class="muted small">${t().free}</p></div>`;
  wireRefForm(view);
  wireLangSwitch(view, async () => renderIndex(view, await bibleBooks()));
  mountStatus($('#offlineStatus', view), bibleLang());
}

function renderChapters(view, book) {
  view.innerHTML = `<div class="page narrow">
    <a href="#/bible" class="muted small" style="text-decoration:none">${t().allBooks}</a>
    <h2 style="margin:6px 0 12px">${esc(book.name)}</h2>
    <div class="chapter-grid">${Array.from({ length: book.chapters }, (_, i) => `<a href="#/bible/${book.id}/${i + 1}">${i + 1}</a>`).join('')}</div></div>`;
}

// EGW commentary: on by default; the reader can hide it and the choice is remembered.
const EGW_KEY = 'gb_bible_egw';
const egwOn = () => { try { return localStorage.getItem(EGW_KEY) !== 'off'; } catch { return true; } };
const setEgw = (on) => { try { localStorage.setItem(EGW_KEY, on ? 'on' : 'off'); } catch {} };
const isStaff = () => ['admin', 'moderator'].includes(state.user?.role);
// Reading styles: font, text size and commentary box colour, remembered on the device.
const STYLE_KEY = 'gb_bible_style';
export const READ_FONTS = [
  { id: 'georgia', name: 'Georgia', css: 'Georgia, "Times New Roman", serif' },
  { id: 'lora', name: 'Lora', css: '"GB Lora", Georgia, serif' },
  { id: 'merriweather', name: 'Merriweather', css: '"GB Merriweather", Georgia, serif' },
  { id: 'garamond', name: 'EB Garamond', css: '"GB Garamond", Georgia, serif' },
  { id: 'opensans', name: 'Open Sans', css: '"GB Open Sans", system-ui, sans-serif' },
  { id: 'nunito', name: 'Nunito (rounded)', css: '"GB Nunito", system-ui, sans-serif' },
  { id: 'atkinson', name: 'Atkinson (easy to read)', css: '"GB Atkinson", system-ui, sans-serif' },
];
// [id, name, box background, card background, accent, text]
export const EGW_COLORS = [
  ['gold', 'Gold', '#fbf3e0', '#fffdf7', '#c8962c', '#1a2238'],
  ['blue', 'Sky blue', '#e6f0fb', '#f7fbff', '#2f6fb5', '#13243d'],
  ['green', 'Green', '#e7f4ea', '#f8fdf9', '#2e8b57', '#14301f'],
  ['purple', 'Lavender', '#efeafa', '#fbf9ff', '#6b4fb3', '#251a40'],
  ['rose', 'Rose', '#fbe9ee', '#fffafb', '#b8476a', '#3d1522'],
  ['sand', 'Sand', '#f3ece0', '#fbf8f2', '#8a6a3b', '#2e2416'],
  ['grey', 'Grey', '#eceef1', '#fafbfc', '#56606e', '#1d2228'],
  ['night', 'Night', '#131b2e', '#1b2540', '#e8b84a', '#e9ecf4'],
];
// The same colours for dark mode: a dark box in the chosen tint, so the reader's choice is kept.
// [box background, card background, accent, text]
const EGW_DARK = {
  gold: ['#1e1b14', '#28231a', '#e8b84a', '#efe8d8'],
  blue: ['#121c2c', '#19263b', '#7fb2ea', '#e3edf9'],
  green: ['#121f19', '#192a22', '#6cc495', '#e2f2e8'],
  purple: ['#1a1729', '#231f37', '#ae98ea', '#ece6fa'],
  rose: ['#24151b', '#2f1c24', '#e58aa6', '#f8e6ec'],
  sand: ['#1f1b15', '#29241c', '#cfab72', '#efe7d9'],
  grey: ['#171a1f', '#20242b', '#a9b3c1', '#e6e9ee'],
  night: ['#131b2e', '#1b2540', '#e8b84a', '#e9ecf4'],
};
const isDark = () => document.documentElement.dataset.theme === 'dark'
  || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
const readStyle = () => { try { return { font: 'georgia', size: 1.1, color: 'gold', ...JSON.parse(localStorage.getItem(STYLE_KEY) || '{}') }; } catch { return { font: 'georgia', size: 1.1, color: 'gold' }; } };
const saveStyle = (st) => { try { localStorage.setItem(STYLE_KEY, JSON.stringify(st)); } catch {} };
function applyStyle(el, st) {
  const f = READ_FONTS.find((x) => x.id === st.font) || READ_FONTS[0];
  const c = EGW_COLORS.find((x) => x[0] === st.color) || EGW_COLORS[0];
  el.style.setProperty('--read-font', f.css);
  el.style.setProperty('--read-size', `${st.size}rem`);
  const d = EGW_DARK[c[0]] || EGW_DARK.gold;
  // Both sets are set; style.css picks the light or dark one from the app's theme.
  ['bg', 'card', 'accent', 'ink'].forEach((k, i) => {
    el.style.setProperty(`--egw-${k}-light`, c[i + 2]);
    el.style.setProperty(`--egw-${k}-dark`, d[i]);
  });
}
function styleSheet(view, onChange, onLang) {
  const st = readStyle();
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet read-style';
  const draw = () => {
    const tx = t();
    dlg.innerHTML = `<div class="row"><h3 style="margin:0">${tx.rsTitle}</h3><span class="spacer"></span><button class="btn small ghost" type="button" data-close>${tx.done}</button></div>
      <div class="rs-label">${tx.language}</div>
      ${langSwitch()}
      <div class="rs-label">${tx.size}</div>
      <div class="row rs-size"><button class="btn ghost" type="button" data-size="-1" aria-label="${tx.smaller}">A−</button>
        <span class="rs-size-val">${Math.round(st.size / 1.1 * 100)}%</span>
        <button class="btn ghost" type="button" data-size="1" aria-label="${tx.bigger}">A+</button></div>
      <div class="rs-label">${tx.font}</div>
      <div class="rs-fonts">${READ_FONTS.map((f) => `<button type="button" class="rs-font${f.id === st.font ? ' on' : ''}" data-font="${f.id}" style="font-family:${esc(f.css)}">
        <b>${esc(tx.fontNames?.[f.id] || f.name)}</b><span>${tx.sample}</span></button>`).join('')}</div>
      <div class="rs-label">${tx.boxColour}</div>
      <div class="rs-colors">${EGW_COLORS.map(([id, , ...light]) => [id, tx.colours[id], ...(isDark() ? EGW_DARK[id] : light)]).map(([id, name, bg, card, acc, ink]) => `<button type="button" class="rs-color${id === st.color ? ' on' : ''}" data-color="${id}" aria-label="${name}">
        <span class="sw" style="background:${bg};border-color:${acc}"><span style="background:${card};color:${ink};border-color:${acc}">📜</span></span><small>${name}</small></button>`).join('')}</div>`;
    dlg.querySelector('[data-close]').onclick = () => dlg.close();
    wireLangSwitch(dlg, () => { dlg.close(); onLang?.(); });
    dlg.querySelectorAll('[data-font]').forEach((b) => (b.onclick = () => { st.font = b.dataset.font; change(); }));
    dlg.querySelectorAll('[data-color]').forEach((b) => (b.onclick = () => { st.color = b.dataset.color; change(); }));
    dlg.querySelectorAll('[data-size]').forEach((b) => (b.onclick = () => { st.size = Math.round(Math.min(1.7, Math.max(0.85, st.size + Number(b.dataset.size) * 0.1)) * 100) / 100; change(); }));
  };
  const change = () => { saveStyle(st); applyStyle(view.querySelector('.bible-reader'), st); onChange?.(); draw(); };
  draw();
  document.body.append(dlg); dlg.showModal();
  dlg.onclose = () => dlg.remove();
  dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); };
}
// Keep the reader's top row (Books, EGW, language, Aa) on one line, even with a large phone text
// size: shrink the whole row just enough to fit instead of wrapping.
function fitOneLine(row) {
  const fit = () => {
    if (!row.isConnected) { removeEventListener('resize', fit); return; }
    row.style.zoom = '';
    const kids = [...row.children].filter((c) => !c.classList.contains('spacer'));
    const need = kids.reduce((w, c) => w + c.getBoundingClientRect().width, 0) + 8 * (kids.length - 1);
    const have = row.clientWidth;
    if (need > have) row.style.zoom = Math.max(0.6, Math.floor((have / need) * 100) / 100);
  };
  requestAnimationFrame(fit);
  addEventListener('resize', fit);
}

// Highlighter: verses marked by the reader, kept on this device (works offline).
// [id, name, colour on the picker, text colour on the picker]. On the verse the colour is
// see-through, so the words stay easy to read in light and dark mode.
export const HL_COLORS = [
  ['red', 'Red', '#ff2020', '#fff'],
  ['green', 'Green', '#b2f516', '#1a2238'],
  ['blue', 'Blue', '#86bbec', '#1a2238'],
  ['cyan', 'Cyan', '#00ffff', '#1a2238'],
  ['magenta', 'Magenta', '#ff00ff', '#fff'],
  ['yellow', 'Yellow', '#fff200', '#1a2238'],
  ['purple', 'Purple', '#7b007b', '#fff'],
  ['orange', 'Orange', '#e2631d', '#1a2238'],
  ['pink', 'Pink', '#f774da', '#1a2238'],
];
const tint = (hex, a) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')}, ${a})`;
const HL_KEY = 'gb_bible_hl';
const readHl = () => { try { return JSON.parse(localStorage.getItem(HL_KEY) || '{}'); } catch { return {}; } };
const chapterHl = (book, chapter) => readHl()[`${book}:${chapter}`] || {};
function saveChapterHl(book, chapter, marks) {
  const all = readHl();
  if (Object.keys(marks).length) all[`${book}:${chapter}`] = marks; else delete all[`${book}:${chapter}`];
  try { localStorage.setItem(HL_KEY, JSON.stringify(all)); } catch {}
}
export const hlStyle = HL_COLORS.map(([id, , c]) => `--hl-${id}:${tint(c, id === 'purple' ? 0.5 : 0.6)}`).join(';');

const span = (n) => (n.verse_to > n.verse_from ? `${n.verse_from}–${n.verse_to}` : `${n.verse_from}`);

// EGW comments for a chapter: from the server, or from the copy saved on the phone when offline.
async function chapterNotes(book, chapter, lang = bibleLang()) {
  if (navigator.onLine) {
    try { return await api(`/bible-notes/${book}/${chapter}?lang=${lang}`); } catch {}
  }
  return (await offlineNotes(book, chapter, lang)) || [];
}

// When a Bible text was opened from a Sabbath School lesson: a button back to the same place.
function backToLesson() {
  let r = null;
  try { r = JSON.parse(sessionStorage.getItem('gb_ss_return') || 'null'); } catch {}
  return r?.hash ? `<a class="btn small gold back-lesson" href="${esc(r.hash)}" style="text-decoration:none">${t().backLesson}</a>` : '';
}

let chapterKeys = null; // previous/next chapter links for the arrow keys
document.addEventListener('keydown', (e) => {
  if (!chapterKeys || !/^#\/bible\/\d+\/\d+/.test(location.hash)) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const to = e.key === 'ArrowLeft' ? chapterKeys.prev : e.key === 'ArrowRight' ? chapterKeys.next : null;
  if (to) { e.preventDefault(); location.hash = to; }
});

async function renderChapter(view, list, book, chapter) {
  const verse = Number(new URLSearchParams(location.hash.split('?')[1] || '').get('v')) || null;
  const lang = bibleLang(), tx = T[lang], bible = BIBLES[lang], other = lang === 'sw' ? 'en' : 'sw';
  view.innerHTML = `<div class="page narrow"><div class="empty">${tx.opening}</div></div>`;
  const on = egwOn();
  const [text, notes] = await Promise.all([bookText(book.id, lang), on ? chapterNotes(book.id, chapter, lang) : []]);
  const verses = text[chapter - 1] || [];
  const marks = chapterHl(book.id, chapter);
  // Coming back to the chapter last read (and not to a given verse): put everything back where it was.
  const prevPos = lastRead();
  const resume = !verse && prevPos && prevPos.book === book.id && prevPos.chapter === chapter ? prevPos : null;
  if (!resume) saveLast({ book: book.id, chapter, name: book.name });
  const prev = chapter > 1 ? [book.id, chapter - 1] : book.id > 1 ? [book.id - 1, list[book.id - 2].chapters] : null;
  const next = chapter < book.chapters ? [book.id, chapter + 1] : book.id < list.length ? [book.id + 1, 1] : null;
  const label = ([b, c]) => `${list[b - 1].name} ${c}`;
  const nav = `<div class="row chapter-nav">
    ${prev ? `<a class="btn ghost small" href="#/bible/${prev[0]}/${prev[1]}">‹ ${esc(label(prev))}</a>` : '<span></span>'}
    <span class="spacer"></span>
    ${next ? `<a class="btn ghost small" href="#/bible/${next[0]}/${next[1]}">${esc(label(next))} ›</a>` : ''}</div>`;
  const noted = new Set(notes.flatMap((n) => Array.from({ length: n.verse_to - n.verse_from + 1 }, (_, i) => n.verse_from + i)));
  const ref = `${book.name} ${chapter}`;
  const enRef = `${book.en || book.name} ${chapter}`; // EGW Writings is searched in English
  const egwSearch = (r) => `https://egwwritings.org/search?query=${encodeURIComponent(r)}`;
  // Bundled comments read "SDA Bible Commentary, vol. 1, p. 1081 (Letter 131, 1897)". Show both
  // references, then one EGW Writings link that searches the comment's opening words in quotes.
  const starterSource = (n) => {
    const m = String(n.source || '').match(/^SDA Bible Commentary, vol\. (\d), p\. (\d+)\s*\((.*)\)\.?$/);
    if (!m) return esc(n.source || '');
    const words = [];
    for (const w of String(n.en_start || n.text).split(/[\s—–]+/)) { if (!w || /[“”"‘’'(\[]/.test(w) || words.length === 9) break; words.push(w.replace(/[^\p{L}\p{N}]+$/u, '')); if (/[.;:?!]$/.test(w)) break; }
    const phrase = words.length >= 4 ? `"${words.join(' ')}"` : words.join(' ');
    // Typing a reference before the words finds nothing there, so the link searches the words alone.
    // The results list every writing with those words by its reference (1BC 1081.2, Lt 131, 1897, par. 5).
    return `SDA Bible Commentary, ${tx.vol} ${m[1]}, ${tx.page} ${m[2]} · ${tx.original}: ${esc(m[3])}`
      + ` · <a href="${egwSearch(phrase || `${m[1]}BC ${m[2]}`)}" target="_blank" rel="noopener">${tx.find}</a>`;
  };
  const noteHtml = (n) => `<article class="egw-note${n.mine ? ' mine' : ''}" data-from="${n.verse_from}" data-to="${n.verse_to}">
      ${n.mine ? `<span class="mine-tag">${tx.mineTag}</span>` : ''}${n.untranslated && tx.untranslated ? `<span class="mine-tag en-tag">${tx.untranslated}</span>` : ''}
      ${n.starter && !n.untranslated ? `<button type="button" class="linkbtn note-lang" data-nlang="${n.id}" hidden>🌐 ${tx.readOther}</button>` : ''}
      <a class="egw-ref" href="#/bible/${book.id}/${chapter}?v=${n.verse_from}" data-jump="${n.verse_from}">${esc(ref)}:${span(n)}</a>
      ${n.title ? `<b class="egw-title">${esc(n.title)}</b>` : ''}
      <p>${esc(n.text)}</p>
      <div class="muted small egw-src">${[n.starter ? starterSource(n) : n.source ? esc(n.source) : '', n.link ? `<a href="${esc(n.link)}" target="_blank" rel="noopener">${n.mine ? tx.link : tx.readFull} ↗</a>` : '',
        n.mine || (isStaff() && !n.starter) ? `<button type="button" class="linkbtn" data-edit="${n.id}">${tx.edit}</button>` : ''].filter(Boolean).join(' · ')}</div></article>`;
  view.innerHTML = `<div class="page bible-reader${on ? ' split' : ' narrow'}" style="${hlStyle}">
    <div class="row bible-top"><a href="#/bible" class="muted small" style="text-decoration:none">${tx.books}</a><span class="spacer"></span>${backToLesson()}
      <button type="button" class="egw-toggle${on ? ' on' : ''}" id="egwToggle" aria-pressed="${on}">📜 ${tx.egw}: <b>${on ? tx.on : tx.off}</b></button>
      <button type="button" class="lang-btn" id="langBtn" aria-label="${tx.langAria}">${lang === 'sw' ? 'SW' : 'EN'}</button>
      <button type="button" class="aa-btn" id="readStyle" aria-label="${tx.styleAria}">Aa</button></div>
    <div class="bible-where" role="navigation" aria-label="${tx.whereAria}">
      ${prev ? `<a class="bw-step" href="#/bible/${prev[0]}/${prev[1]}" aria-label="${tx.prevAria}: ${esc(label(prev))}">‹</a>` : '<span class="bw-step off" aria-hidden="true">‹</span>'}
      <button type="button" class="bw-pick" id="bookPick" aria-haspopup="dialog" aria-label="${esc(tx.pickAria(ref))}">
        <span class="bw-ico">📖</span><b>${esc(book.name)} ${chapter}</b><span class="bw-ch">${tx.of(book.chapters)}</span><span class="bw-caret">▾</span></button>
      ${next ? `<a class="bw-step" href="#/bible/${next[0]}/${next[1]}" aria-label="${tx.nextAria}: ${esc(label(next))}">›</a>` : '<span class="bw-step off" aria-hidden="true">›</span>'}</div>
    <div class="bible-panes">
      <div class="scripture-pane" id="scrPane">
        <h2 style="margin:6px 0 2px">${esc(ref)}</h2>
        <div class="muted small" style="margin-bottom:10px">${bible.name} · ${tx.tapHint(on)}</div>
        ${refForm()}
        <div class="scripture">${verses.map((v, i) => `<p class="verse${verse === i + 1 ? ' hl' : ''}${on && noted.has(i + 1) ? ' has-note' : ''}" id="v${i + 1}" data-v="${i + 1}"${marks[i + 1] ? ` data-hl="${marks[i + 1]}"` : ''}><sup>${i + 1}</sup><span class="vt">${esc(v)}</span>${on && noted.has(i + 1) ? '<span class="note-dot" title="${tx.egwComment}">📜</span>' : ''}</p>`).join('')}</div>
        ${nav}
        <div class="verse-bar" id="verseBar" hidden>
          <div class="vb-top"><b></b><span class="spacer"></span><button class="btn small hl-open" type="button" data-hlopen>🖍 ${tx.highlight}</button><button class="btn small hl-open vb-lang" type="button" data-vlang aria-label="${tx.verseLangAria}">${tx.verseLang}</button><button class="btn gold small" type="button" data-share>${tx.share}</button>
            <button type="button" class="vb-x" data-clear aria-label="${tx.clear}">✕</button></div></div>
      </div>
      ${on ? `<aside class="egw-pane" aria-label="${tx.egwAria}">
        <div class="egw-grip" id="egwGrip" role="separator" tabindex="0" aria-label="${tx.gripAria}"><span></span></div>
        <div class="egw-head"><span>📜 <b>EGW</b> <span class="muted small" id="egwAt"></span></span><span class="spacer"></span>
          <button type="button" class="btn small gold" id="egwAdd" aria-label="${tx.addAria(isStaff())}">+ ${isStaff() ? tx.add : tx.myNote}</button>
          <button type="button" class="btn small ghost" id="egwHide" aria-label="${tx.hideAria}">${tx.hide}</button></div>
        <div class="egw-status muted small" id="egwStatus"></div>
        <div class="egw-list" id="egwList">${notes.length ? notes.map(noteHtml).join('') : `<div class="empty small-empty"><b>${esc(tx.noneYet(ref))}</b>
          <p><a href="${egwSearch(enRef)}" target="_blank" rel="noopener">${esc(tx.searchFor(enRef))}</a></p></div>`}</div>
      </aside>` : ''}
    </div></div>`;
  wireRefForm(view);
  applyStyle($('.bible-reader', view), readStyle());
  const redraw = async () => renderChapter(view, await bibleBooks(), (await bibleBooks()).find((b) => b.id === book.id), chapter);
  $('#readStyle', view).onclick = () => styleSheet(view, null, redraw);
  $('#langBtn', view).onclick = () => { setBibleLang(lang === 'sw' ? 'en' : 'sw'); saveLibraryOffline(); redraw(); };
  fitOneLine($('.bible-top', view));
  $('#bookPick', view).onclick = () => bookPicker(list, book, chapter);
  const scr = $('#scrPane', view);
  const bar = $('#verseBar', view);
  if (on) { wireGrip(view); guardEgwSelection(); }
  $('#egwToggle', view).onclick = () => { setEgw(!on); renderChapter(view, list, book, chapter); };
  const hide = $('#egwHide', view);
  if (hide) hide.onclick = () => { setEgw(false); renderChapter(view, list, book, chapter); };

  // Keep the commentary beside the verse being read: the first verse in view (or the one tapped).
  let shown = null;
  const syncTo = (v) => {
    if (!on || !notes.length || v === shown) return;
    shown = v;
    $('#egwAt', view).textContent = `· ${ref}:${v}`;
    const cards = [...view.querySelectorAll('.egw-note')];
    const here = cards.filter((c) => Number(c.dataset.from) <= v && v <= Number(c.dataset.to));
    cards.forEach((c) => { c.hidden = !here.includes(c); });
    const next = cards.find((c) => Number(c.dataset.from) > v);
    const prev = [...cards].reverse().find((c) => Number(c.dataset.to) < v);
    const status = $('#egwStatus', view);
    status.innerHTML = here.length ? '' : `<div class="egw-none"><b>${tx.noneVerse(v)}</b>
      <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">${prev ? `<button type="button" class="btn small ghost" data-go="${prev.dataset.from}">${tx.verseBack(prev.dataset.from)}</button>` : ''}
      ${next ? `<button type="button" class="btn small ghost" data-go="${next.dataset.from}">${tx.nextComment(next.dataset.from)}</button>` : ''}</div></div>`;
    status.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => $(`#v${b.dataset.go}`, view)?.scrollIntoView({ block: 'start', behavior: 'smooth' })));
    $('#egwList', view).scrollTop = 0;
    remember();
  };
  // Remember the exact reading position on this device as the reader moves.
  const scroller = on ? scr : view;
  const topVerse = () => {
    const top = scroller.getBoundingClientRect().top;
    const first = [...scr.querySelectorAll('.verse')].find((p) => p.getBoundingClientRect().bottom > top + 1);
    if (!first) return { verse: 1, frac: 0 };
    const r = first.getBoundingClientRect();
    return { verse: Number(first.dataset.v), frac: Math.round((top - r.top) / (r.height || 1) * 1000) / 1000 }; // below 0: the chapter heading is showing
  };
  let restoring = true; // don't save the half-drawn page while the old position is put back
  let saveTick = false;
  function remember() {
    if (restoring || saveTick) return;
    saveTick = true;
    requestAnimationFrame(() => {
      saveTick = false;
      if (!view.contains(scr)) return; // left the chapter
      const egwList = $('#egwList', view);
      saveLast({ book: book.id, chapter, name: book.name, ...topVerse(), picked: picked || null,
        egwVerse: shown || null, egwTop: egwList ? Math.round(egwList.scrollTop) : 0 });
    });
  }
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
  scroller.addEventListener('scroll', remember, { passive: true });
  $('#egwList', view)?.addEventListener('scroll', remember, { passive: true });

  let picked = verse && verse <= verses.length ? verse : null;
  if (resume) {
    const p = resume.verse && $(`#v${Math.min(resume.verse, verses.length)}`, view);
    if (p) scroller.scrollTop += p.getBoundingClientRect().top - scroller.getBoundingClientRect().top + (resume.frac || 0) * p.offsetHeight;
    if (resume.picked && resume.picked <= verses.length) {
      picked = resume.picked;
      $(`#v${picked}`, view).classList.add('hl');
    }
    pinnedUntil = Date.now() + 600; // the scroll just made must not move the commentary off its verse
    syncTo(resume.egwVerse || picked || resume.verse || 1);
    const egwList = $('#egwList', view);
    if (egwList && resume.egwTop) egwList.scrollTop = resume.egwTop;
  } else {
    if (verse) $(`#v${verse}`, view)?.scrollIntoView({ block: on ? 'start' : 'center' });
    syncTo(verse || 1);
  }
  // Verses chosen for highlighting or sharing: tap verses to add or remove them.
  const chosen = new Set(picked ? [picked] : []);
  const chosenList = () => [...chosen].sort((a, b) => a - b);
  // 1, 2, 3, 5 -> "1–3, 5"
  const versesLabel = (vs) => vs.reduce((out, v, i) => {
    if (i && v === vs[i - 1] + 1) { out[out.length - 1][1] = v; } else out.push([v, v]);
    return out; }, []).map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
  const drawBar = () => {
    const vs = chosenList();
    bar.hidden = !vs.length;
    if (!vs.length) return;
    $('b', bar).textContent = `${book.name} ${chapter}:${versesLabel(vs)}`;
    // Verses already shown in the other language: the button takes them back.
    const back = vs.every((v) => $(`#v${v}`, view)?.classList.contains('alt'));
    const vl = $('[data-vlang]', bar);
    vl.textContent = back ? tx.vlBack : tx.verseLang;
    vl.setAttribute('aria-label', back ? tx.vlBackAria : tx.verseLangAria);
    // Large phone text: shrink the buttons to fit on one line, keeping room for the verse label.
    const top = $('.vb-top', bar);
    top.style.zoom = '';
    const btns = [...top.querySelectorAll('button')];
    const need = btns.reduce((w, x) => w + x.getBoundingClientRect().width + 8, 0) + 80;
    if (need > top.clientWidth) top.style.zoom = Math.max(0.6, Math.floor((top.clientWidth / need) * 100) / 100);
  };
  drawBar();
  setTimeout(() => { restoring = false; remember(); }, 700);
  // Swipe the scripture left or right for the next or previous chapter (arrow keys on a computer).
  const pane = $('#scrPane', view);
  chapterKeys = { prev: prev && `#/bible/${prev[0]}/${prev[1]}`, next: next && `#/bible/${next[0]}/${next[1]}` };
  swipeNav(pane, chapterKeys);
  const from = takeSlideIn();
  if (from) pane.classList.add('slide-in-' + from);
  $('.scripture', view).onclick = (e) => {
    const p = e.target.closest('.verse');
    if (!p) return;
    const v = Number(p.dataset.v);
    if (p.classList.toggle('hl')) chosen.add(v); else chosen.delete(v);
    picked = chosen.has(v) ? v : chosenList().pop() || null;
    if (chosen.has(v)) { pinnedUntil = Date.now() + 800; shown = null; syncTo(v); }
    drawBar();
    remember();
  };
  view.querySelectorAll('[data-jump]').forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    const p = $(`#v${a.dataset.jump}`, view);
    p?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }));
  const clearChosen = () => {
    chosen.clear(); picked = null;
    view.querySelectorAll('.verse.hl').forEach((x) => x.classList.remove('hl'));
    drawBar(); remember();
  };
  $('[data-clear]', bar).onclick = clearChosen;
  const mark = (color) => {
    for (const v of chosen) {
      if (color) marks[v] = color; else delete marks[v];
      const el = $(`#v${v}`, view);
      if (color) el.dataset.hl = color; else delete el.dataset.hl;
    }
    saveChapterHl(book.id, chapter, marks);
    clearChosen();
  };
  $('[data-hlopen]', bar).onclick = () => {
    const vs = chosenList();
    const now = vs.every((v) => marks[v] === marks[vs[0]]) ? marks[vs[0]] || '' : '';
    highlightSheet(`${book.name} ${chapter}:${versesLabel(vs)}`, now, mark, lang);
  };
  $('[data-share]', bar).onclick = async () => {
    const vs = chosenList();
    if (!vs.length) return;
    const r = `${book.name} ${chapter}:${versesLabel(vs)}`;
    // Shares the words as shown: a verse switched to the other language is shared in that language.
    const alt = vs.every((v) => $(`#v${v}`, view).classList.contains('alt'));
    const body = `“${vs.map((v) => $(`#v${v} .vt`, view)?.textContent || verses[v - 1]).join(' ')}” ${tx.shared(r, alt ? BIBLES[other].short : bible.short)}`;
    try {
      if (navigator.share) await navigator.share({ text: body });
      else { await navigator.clipboard.writeText(body); toast(tx.copied(r)); }
    } catch { /* cancelled */ }
  };
  const reload = () => renderChapter(view, list, book, chapter);
  const add = $('#egwAdd', view);
  if (add) add.onclick = () => noteDialog(book, chapter, { verse_from: picked || shown || 1 }, reload);
  view.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => noteDialog(book, chapter, notes.find((n) => String(n.id) === b.dataset.edit), reload)));

  // The same verses in the other language: tap verses, then 🌐. Tap 🌐 again to go back.
  let otherVerses = null;
  $('[data-vlang]', bar).onclick = async () => {
    const vs = chosenList();
    if (!vs.length) return;
    try { otherVerses ||= (await bookText(book.id, other))[chapter - 1] || []; } catch { return toast(tx.altFail, true); }
    const toOther = !vs.every((v) => $(`#v${v}`, view).classList.contains('alt'));
    for (const v of vs) {
      const el = $(`#v${v}`, view), vt = $('.vt', el);
      if (toOther && otherVerses[v - 1]) { vt.textContent = otherVerses[v - 1]; vt.dataset.tag = BIBLES[other].short; el.classList.add('alt'); }
      else { vt.textContent = verses[v - 1]; delete vt.dataset.tag; el.classList.remove('alt'); }
    }
    clearChosen();
  };

  // Each bundled EGW comment can be read in the other language too (where it has been translated).
  if (on && notes.some((n) => n.starter && !n.untranslated)) {
    chapterNotes(book.id, chapter, other).then((alt) => {
      const byId = new Map(alt.filter((n) => n.starter && !n.untranslated).map((n) => [n.id, n]));
      view.querySelectorAll('[data-nlang]').forEach((b) => {
        const mine = notes.find((n) => n.id === b.dataset.nlang), theirs = byId.get(b.dataset.nlang);
        if (!mine || !theirs || theirs.text === mine.text) return;
        b.hidden = false;
        let showing = false;
        b.onclick = () => {
          showing = !showing;
          const card = b.closest('.egw-note'), n = showing ? theirs : mine;
          $('p', card).textContent = n.text;
          const h = $('.egw-title', card);
          if (h) h.textContent = n.title;
          card.classList.toggle('alt', showing);
          b.textContent = `🌐 ${showing ? tx.readBack : tx.readOther}`;
          const list = $('#egwList', view);
          if (card.offsetTop < list.scrollTop) list.scrollTop = card.offsetTop - 6;
        };
      });
    }).catch(() => {});
  }
}

// The Highlight pop-up: Underline and nine colours. Tap one to mark the chosen verses,
// the bin removes the mark, the tick closes it.
export function highlightSheet(ref, now, onPick, lang = 'en') {
  const tx = T[lang] || T.en;
  const dlg = document.createElement('dialog');
  dlg.className = 'hl-sheet';
  const row = (id, name, bg, ink) => `<button type="button" class="hl-row${id === now ? ' on' : ''}" data-pick="${id}" style="background:${bg};color:${ink}">
    <span>${name}</span>${id === now ? `<span class="hl-tick" aria-label="${tx.current}">✓</span>` : ''}</button>`;
  dlg.innerHTML = `<div class="hl-head"><span class="hl-head-ico" aria-hidden="true">🖍</span><h3>${tx.hl}</h3>
      <button type="button" class="hl-done" data-close aria-label="${tx.done}">✓</button></div>
    <div class="hl-list">${row('underline', tx.underline, 'var(--surface)', 'var(--ink)')}
      ${HL_COLORS.map(([id, , c, ink]) => row(id, tx.hlNames[id], c, ink)).join('')}</div>
    <div class="hl-foot"><span class="muted small">${esc(ref)}</span><span class="spacer"></span>
      <button type="button" class="hl-bin" data-pick="" aria-label="${tx.removeHl}" title="${tx.removeHl}"${now ? '' : ' disabled'}>🗑</button></div>`;
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  dlg.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => { dlg.close(); onPick(b.dataset.pick); }));
  document.body.append(dlg); dlg.showModal();
  dlg.onclose = () => dlg.remove();
  dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); };
}

// Book and chapter picker: pick a book, then a chapter. Opens on the books, with the current one marked.
function bookPicker(list, book, chapter) {
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet book-picker';
  const go = (b, c) => { dlg.close(); location.hash = `#/bible/${b}/${c}`; };
  const tx = t();
  const showBooks = () => {
    const group = (tt, title) => `<h4 class="bible-h">${title}</h4><div class="book-grid">${list.filter((b) => b.testament === tt)
      .map((b) => `<button type="button" data-book="${b.id}"${b.id === book.id ? ' class="on" aria-current="true"' : ''}>${esc(b.name)}</button>`).join('')}</div>`;
    dlg.innerHTML = `<div class="sheet-head"><h3>${tx.chooseBook}</h3><button class="btn small ghost" type="button" data-close>${tx.close}</button></div>
      <p class="muted small" style="margin:0">${tx.nowReading} <b>${esc(book.name)} ${chapter}</b></p>
      ${group('OT', tx.ot)}${group('NT', tx.nt)}`;
    dlg.querySelector('[data-close]').onclick = () => dlg.close();
    dlg.querySelectorAll('[data-book]').forEach((x) => (x.onclick = () => {
      const b = list.find((y) => y.id === Number(x.dataset.book));
      if (b.chapters === 1) go(b.id, 1); else showChapters(b);
    }));
    dlg.querySelector('.on')?.scrollIntoView({ block: 'center' });
  };
  const showChapters = (b) => {
    dlg.innerHTML = `<div class="sheet-head"><button class="btn small ghost" type="button" data-back>${tx.booksBack}</button><h3>${esc(b.name)}</h3><button class="btn small ghost" type="button" data-close>${tx.close}</button></div>
      <p class="muted small" style="margin:0 0 10px">${tx.chooseChapter}</p>
      <div class="chapter-grid">${Array.from({ length: b.chapters }, (_, i) => `<button type="button" data-ch="${i + 1}"${b.id === book.id && i + 1 === chapter ? ' class="on" aria-current="true"' : ''}>${i + 1}</button>`).join('')}</div>`;
    dlg.querySelector('[data-close]').onclick = () => dlg.close();
    dlg.querySelector('[data-back]').onclick = showBooks;
    dlg.querySelectorAll('[data-ch]').forEach((x) => (x.onclick = () => go(b.id, Number(x.dataset.ch))));
    dlg.scrollTop = 0;
  };
  document.body.append(dlg); dlg.showModal();
  showBooks();
  dlg.onclose = () => dlg.remove();
  dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); };
}

function noteDialog(book, chapter, n, done) {
  const saved = Boolean(n?.id);
  const staff = isStaff();
  // Members only write private notes. Staff choose: shared with everyone (default) or private.
  const shared0 = saved ? !n.mine : staff;
  const lang = bibleLang(), tx = T[lang];
  const dlg = document.createElement('dialog');
  dlg.innerHTML = `<form><h3>${saved ? tx.dlgEdit : tx.dlgAdd} <span class="dlg-kind">${shared0 ? tx.kindShared : tx.kindMine}</span> · ${esc(book.name)} ${chapter}</h3>
    ${staff && !saved ? `<div class="choice note-who">
      <label><input type="radio" name="shared" value="1" ${shared0 ? 'checked' : ''}> <span><b>${tx.forAll}</b><small>${tx.forAllSub}</small></span></label>
      <label><input type="radio" name="shared" value="0" ${shared0 ? '' : 'checked'}> <span><b>${tx.priv}</b><small>${tx.privSub}</small></span></label></div>`
      : `<p class="muted small">${shared0 ? tx.isShared : tx.isMine}</p>`}
    <div class="row"><label class="field" style="flex:1"><span>${tx.from}</span><input type="number" name="verse_from" min="1" max="200" required value="${n?.verse_from ?? 1}"></label>
      <label class="field" style="flex:1"><span>${tx.to}</span><input type="number" name="verse_to" min="1" max="200" value="${n?.verse_to && n.verse_to !== n.verse_from ? n.verse_to : ''}"></label></div>
    <label class="field"><span>${tx.heading}</span><input type="text" name="title" maxlength="160" value="${esc(n?.title || '')}" placeholder="${tx.headingPh}"></label>
    <label class="field"><span>${staff ? tx.commentOrNote : tx.myNote}</span><textarea name="text" rows="6" required maxlength="6000">${esc(n?.text || '')}</textarea></label>
    <div class="shared-only">
      <p class="muted small">${tx.copyright}</p>
    </div>
    <label class="field"><span class="src-label">${tx.source}</span><input type="text" name="source" maxlength="300" value="${esc(n?.source || '')}" placeholder="${tx.sourcePh}"></label>
    <label class="field"><span>${tx.linkOpt}</span><input type="url" name="link" maxlength="500" value="${esc(n?.link || '')}" placeholder="https://egwwritings.org/…"></label>
    <div class="row">${saved ? `<button class="btn danger small" type="button" id="delNote">${tx.del}</button>` : ''}<span class="spacer"></span>
      <button class="btn ghost" type="button" id="cancelNote">${tx.cancel}</button><button class="btn">${saved ? tx.save : tx.dlgAdd}</button></div></form>`;
  document.body.append(dlg); dlg.showModal();
  dlg.onclose = () => dlg.remove();
  const form = $('form', dlg);
  const isShared = () => (staff && !saved ? form.shared.value === '1' : shared0);
  const sync = () => {
    const sh = isShared();
    $('.shared-only', dlg).hidden = !sh;
    form.source.required = sh;
    $('.src-label', dlg).textContent = sh ? tx.source : tx.sourceOpt;
    $('.dlg-kind', dlg).textContent = sh ? tx.kindShared : tx.kindMine;
  };
  form.querySelectorAll('[name="shared"]').forEach((r) => (r.onchange = sync));
  sync();
  $('#cancelNote', dlg).onclick = () => dlg.close();
  const del = $('#delNote', dlg);
  if (del) del.onclick = async () => {
    if (!confirm(n.mine ? tx.delMine : tx.delShared)) return;
    try { await api('/bible-notes/' + n.id, { method: 'DELETE' }); dlg.close(); done(); saveNotesOffline(); } catch (err) { toast(err.message, true); }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    // A shared comment shows beside the Bible in the language it was written for.
    const body = { ...Object.fromEntries(new FormData(e.target)), book: book.id, chapter, shared: isShared(), lang };
    try { await api(saved ? '/bible-notes/' + n.id : '/bible-notes', { method: saved ? 'PUT' : 'POST', body }); dlg.close(); done(); saveNotesOffline(); toast(isShared() ? tx.savedShared : tx.savedMine); } catch (err) { toast(err.message, true); }
  };
}

// Selecting commentary text: dragging the end of the selection down past the bottom of the box
// lands on the tab bar or the page around it, and the browser then grabs everything ABOVE the
// starting word instead. Keep the end where it was and scroll the box a little instead, so the
// selection keeps growing downward as the reader drags.
let egwSelGuard = false;
function guardEgwSelection() {
  if (egwSelGuard) return;
  egwSelGuard = true;
  let last = null; // the last good end of the selection: { node, offset }
  document.addEventListener('selectionchange', () => {
    const list = document.getElementById('egwList');
    const sel = getSelection();
    if (!list || !sel.rangeCount || sel.isCollapsed || !sel.anchorNode || !list.contains(sel.anchorNode)) { last = null; return; }
    const { anchorNode: a, anchorOffset: ao, focusNode: f, focusOffset: fo } = sel;
    if (last && f === last.node && fo === last.offset) return; // our own fix below
    const start = document.createRange();
    start.setStart(a, ao);
    const after = (n, o) => start.comparePoint(n, o) >= 0;
    let jumped = !list.contains(f);
    if (!jumped && last && after(last.node, last.offset) && !after(f, fo)) {
      // It flipped from below the starting word to above it. Dragging back up past the start moves a
      // word or a line at a time; a jump of many lines at once is the browser grabbing the text above.
      const back = document.createRange();
      back.setStart(f, fo); back.setEnd(a, ao);
      jumped = back.toString().length > 80;
    }
    if (jumped && last) {
      sel.setBaseAndExtent(a, ao, last.node, last.offset);
      if (list.scrollTop + list.clientHeight < list.scrollHeight) list.scrollTop += 36;
      return;
    }
    if (!jumped) last = { node: f, offset: fo };
  });
}

// Drag the handle to resize the commentary box: up/down on phones, left/right on wide screens.
const SIZE_KEY = 'gb_bible_egw_size';
function wireGrip(view) {
  const panes = $('.bible-panes', view);
  const grip = $('#egwGrip', view);
  const wide = () => matchMedia('(min-width: 900px)').matches;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(SIZE_KEY) || '{}'); } catch {}
  const apply = () => {
    if (saved.h) panes.style.setProperty('--egw-h', `${saved.h}%`);
    if (saved.w) panes.style.setProperty('--egw-w', `${saved.w}px`);
  };
  apply();
  const store = () => { try { localStorage.setItem(SIZE_KEY, JSON.stringify(saved)); } catch {} };
  const setFrom = (x, y) => {
    const r = panes.getBoundingClientRect();
    if (wide()) saved.w = Math.round(Math.min(Math.max(r.right - x, 280), r.width * 0.65));
    else saved.h = Math.round(Math.min(Math.max(((r.bottom - y) / r.height) * 100, 18), 85));
    apply();
  };
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    grip.classList.add('dragging');
    const move = (ev) => setFrom(ev.clientX, ev.clientY);
    const up = () => { grip.classList.remove('dragging'); grip.removeEventListener('pointermove', move); store(); };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up, { once: true });
    grip.addEventListener('pointercancel', up, { once: true });
  });
  grip.addEventListener('keydown', (e) => {
    const step = { ArrowUp: 5, ArrowDown: -5, ArrowLeft: 30, ArrowRight: -30 }[e.key];
    if (!step) return;
    e.preventDefault();
    const r = panes.getBoundingClientRect();
    if (wide()) saved.w = Math.round(Math.min(Math.max((saved.w || 380) + (Math.abs(step) === 30 ? step : 0), 280), r.width * 0.65));
    else saved.h = Math.min(Math.max((saved.h || 42) + (Math.abs(step) === 5 ? step : 0), 18), 85);
    apply(); store();
  });
}
