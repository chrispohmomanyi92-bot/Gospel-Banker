// "Download" buttons for the whole Bible and a whole hymnal. The file is built on the
// phone from the same data the app reads (saved for offline use), as one HTML file that
// opens in any browser without the internet, has a table of contents, and can be
// printed or saved as a PDF from the browser's Print menu.
import { api, esc, toast } from './app.js';

const STYLE = `
body{font-family:Georgia,'Times New Roman',serif;max-width:720px;margin:0 auto;padding:16px;line-height:1.6;color:#1d1d1f;background:#fffdf8}
h1{text-align:center;margin:24px 0 4px;color:#1b3a5c}.sub{text-align:center;color:#666;margin:0 0 24px}
h2{color:#1b3a5c;border-bottom:2px solid #d4a24c;padding-bottom:4px;margin-top:40px}
h3{color:#7a5a1c;margin:24px 0 6px;font-size:1.05em}
a{color:#1b3a5c}.toc{columns:2;column-gap:24px}.toc a{display:block;text-decoration:none;padding:2px 0}
.ch{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 12px}.ch a{min-width:2.2em;text-align:center;border:1px solid #ddd;border-radius:6px;text-decoration:none;font-size:.9em}
.v{margin:0 0 4px}.v sup{color:#a07a2c;font-weight:bold;margin-right:4px}
.hymn{margin-bottom:28px}.hymn h3{font-size:1.2em;color:#1b3a5c}.en{color:#666;font-size:.9em;margin:-4px 0 8px}
.st{display:flex;gap:10px;margin:0 0 12px}.st b{color:#a07a2c;min-width:1.2em}.st p{margin:0}.ref p{font-style:italic}
.note,.src{color:#777;font-size:.85em;font-style:italic}.top{font-size:.85em}
footer{margin:40px 0 16px;text-align:center;color:#777;font-size:.85em}
@media (prefers-color-scheme:dark){body{background:#15171a;color:#e8e6e1}h1,h2,a,.hymn h3{color:#9cc3ea}h3{color:#e0b964}.ch a{border-color:#333}}
@media print{body{background:#fff;color:#000;max-width:none}.ch,.top{display:none}h2{break-before:page}.hymn{break-inside:avoid}}`;

const page = (title, body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head>
<body id="top">${body}<footer>Downloaded from The Gospel Banker · gospelbanker.org · ${new Date().toISOString().slice(0, 10)}</footer></body></html>`;

function save(name, html) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Runs a download while the button shows progress; offline it uses what was saved.
async function run(btn, work) {
  if (btn.disabled) return;
  const label = btn.innerHTML;
  btn.disabled = true;
  try {
    await work((msg) => { btn.textContent = msg; });
    toast('Download started. Open it from your Downloads.');
  } catch (err) {
    console.error(err);
    toast(navigator.onLine ? 'Could not prepare the download. Please try again.' : 'Connect to the internet once to download this.', true);
  } finally {
    btn.disabled = false;
    btn.innerHTML = label;
  }
}

export const downloadButton = (id, text) => `<button class="btn small ghost download-btn" id="${id}" type="button">⬇️ ${esc(text)}</button>`;

export function wireBibleDownload(btn) {
  btn.onclick = () => run(btn, async (progress) => {
    const books = await fetch('/bible/kjv/books.json').then((r) => r.json());
    const texts = [];
    for (const [i, b] of books.entries()) {
      progress(`Preparing… ${i + 1} of ${books.length} books`);
      const r = await fetch(`/bible/kjv/${b.id}.json`);
      if (!r.ok) throw new Error('book ' + b.id);
      texts.push(await r.json());
    }
    const toc = (t, label) => `<h3>${label}</h3><div class="toc">${books.filter((b) => b.testament === t)
      .map((b) => `<a href="#b${b.id}">${esc(b.name)}</a>`).join('')}</div>`;
    const body = books.map((b, i) => `<h2 id="b${b.id}">${esc(b.name)}</h2>
<div class="ch">${texts[i].map((_, c) => `<a href="#b${b.id}c${c + 1}">${c + 1}</a>`).join('')}</div>
${texts[i].map((verses, c) => `<h3 id="b${b.id}c${c + 1}">${esc(b.name)} ${c + 1}</h3>
${verses.map((v, n) => `<p class="v"><sup>${n + 1}</sup>${esc(v)}</p>`).join('\n')}`).join('\n')}
<p class="top"><a href="#top">↑ Contents</a></p>`).join('\n');
    save('Holy-Bible-KJV.html', page('Holy Bible (King James Version)', `<h1>The Holy Bible</h1>
<p class="sub">King James Version · public domain</p>${toc('OT', 'Old Testament')}${toc('NT', 'New Testament')}${body}`));
  });
}

const words = (verses, refrain) => verses.map((v, i) => `<div class="st"><b>${i + 1}</b><p>${esc(v).replace(/\n/g, '<br>')}</p></div>${
  refrain && i === 0 ? `<div class="st ref"><b>R</b><p>${esc(refrain).replace(/\n/g, '<br>')}</p></div>` : ''}`).join('');

// lang: code; info: { native }; english: the bundled en.json.
export function wireHymnalDownload(btn, lang, info, english) {
  btn.onclick = () => run(btn, async (progress) => {
    progress('Preparing…');
    const rows = await api(`/hymnal/${lang}/all`);
    let hymns;
    if (lang === 'en') {
      // Bundled English hymns, with words admins typed in filling in or replacing them.
      const byNum = new Map(english.hymns.map((h) => [h.n, { number: h.n, title: h.t, verses: h.v || [], refrain: h.r || '' }]));
      for (const a of rows) {
        const b = byNum.get(a.number) || {};
        byNum.set(a.number, { number: a.number, title: a.title, verses: a.verses.length ? a.verses : b.verses || [], refrain: a.verses.length ? a.refrain : b.refrain || '', source: a.source });
      }
      hymns = [...byNum.values()].sort((x, y) => x.number - y.number);
    } else hymns = rows;
    if (!hymns.length) throw new Error('empty');
    const title = lang === 'en' ? english.name : `SDA Hymnal · ${info.native}`;
    const sectionOf = (n) => (lang === 'en' ? english.sections.find((s) => n === s.first)?.title : '');
    const toc = `<div class="toc">${hymns.map((h) => `<a href="#h${h.number}">${h.number}. ${esc(h.title)}</a>`).join('')}</div>`;
    const body = hymns.map((h) => `${sectionOf(h.number) ? `<h2>${esc(sectionOf(h.number))}</h2>` : ''}<div class="hymn" id="h${h.number}">
<h3>${h.number}. ${esc(h.title)}</h3>
${h.english_number ? `<p class="en">English #${h.english_number}${h.english_title ? ` · ${esc(h.english_title)}` : ''}</p>` : ''}
${h.verses.length ? words(h.verses, h.refrain) : `<p class="note">Words still under copyright: see hymn ${h.number} in your printed SDA Hymnal.</p>`}
${h.source ? `<p class="src">${esc(h.source)}</p>` : ''}<p class="top"><a href="#top">↑ Contents</a></p></div>`).join('\n');
    const withWords = hymns.filter((h) => h.verses.length).length;
    save(`SDA-Hymnal-${info.name.replace(/\W+/g, '-')}.html`, page(title, `<h1>${esc(title)}</h1>
<p class="sub">${hymns.length} hymns · ${withWords} with words${lang === 'en' ? ' (public-domain texts)' : ''}</p>
<h2 style="break-before:auto">Contents</h2>${toc}${body}`));
  });
}
