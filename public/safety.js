// Report people or what they post, and block people. Moderators see reports
// on the Moderation page.
import { api, esc, toast, state } from './app.js';

const REASONS = [
  ['abuse', 'Bullying, harassment or hate'],
  ['sexual', 'Sexual or indecent content'],
  ['violence', 'Violence or threats'],
  ['spam', 'Spam or scam'],
  ['false', 'False teaching or misleading'],
  ['other', 'Something else'],
];
const WHAT = { user: 'this person', post: 'this post', comment: 'this comment', message: 'this message', video: 'this upload', video_comment: 'this comment' };

// Opens the report form. `who` (optional) offers to block that person too.
export function openReport(kind, id, who) {
  const dlg = document.createElement('dialog');
  const offerBlock = who && who.id !== state.user.id && !state.blocked.has(who.id);
  dlg.innerHTML = `<form method="dialog" class="report-form"><h3>Report ${WHAT[kind] || 'this'}</h3>
    <p class="muted small">Moderators will see your report. The person you report is not told who reported them.</p>
    <div class="reasons">${REASONS.map(([k, l], i) => `<label class="reason"><input type="radio" name="reason" value="${k}" ${i ? '' : 'required'}> ${l}</label>`).join('')}</div>
    <label class="field"><span>Anything else moderators should know? (optional)</span><textarea name="details" maxlength="1000" rows="2"></textarea></label>
    ${offerBlock ? `<label class="reason"><input type="checkbox" name="block" value="1"> Also block ${esc(who.name)}</label>` : ''}
    <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn danger" value="ok">Send report</button></div></form>`;
  document.body.appendChild(dlg); dlg.showModal();
  dlg.onclose = async () => {
    const f = Object.fromEntries(new FormData(dlg.querySelector('form')));
    dlg.remove();
    if (dlg.returnValue !== 'ok') return;
    try {
      const r = await api('/reports', { method: 'POST', body: { kind, id, reason: f.reason, details: f.details } });
      if (f.block) await setBlocked(who.id, true, true);
      toast(f.block ? `${r.message} You won't see ${who.name} any more.` : r.message);
    } catch (err) { toast(err.message, true); }
  };
}

// Block or unblock someone. Blocking hides their posts, comments, messages and
// uploads from you, and stops direct messages between you both.
export async function setBlocked(userId, block, quiet = false) {
  const r = await api('/blocks/' + userId, { method: block ? 'POST' : 'DELETE' });
  state.blocked = new Set(r.blocked);
  if (!quiet) toast(block ? 'Blocked. You won\'t see their posts or messages.' : 'Unblocked.');
  return r;
}

export function confirmBlock(userId, name) {
  return confirm(`Block ${name}?\n\nYou won't see their posts, comments, messages or uploads, and you can't message each other. They are not told. You can unblock them from your Profile.`);
}

// The "Blocked people" card on your own profile.
export async function blockedListHtml() {
  const list = await api('/blocks').catch(() => []);
  return `<div class="card" id="blockedCard"><h3 style="margin-top:0">Blocked people</h3>
    ${list.length ? list.map((u) => `<div class="row" style="margin:6px 0"><span style="flex:1">${esc(u.display_name)} <span class="muted small">@${esc(u.username)}</span></span>
      <button type="button" class="btn small ghost" data-unblock="${u.id}">Unblock</button></div>`).join('') : '<div class="muted small">You haven\'t blocked anyone.</div>'}</div>`;
}

export function wireBlockedList(root, refresh) {
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-unblock]');
    if (!b) return;
    try { await setBlocked(Number(b.dataset.unblock), false); refresh(); } catch (err) { toast(err.message, true); }
  });
}

// ---------- moderators ----------
const LINK = { post: () => '#/feed', comment: () => '#/feed', video: (r) => `#/videos/watch/${r.target_id}`, video_comment: () => null, message: () => null, user: (r) => `#/profile/${r.target_id}` };
const KIND_NAME = { user: 'Person', post: 'Post', comment: 'Comment', message: 'Chat message', video: 'Upload', video_comment: 'Upload comment' };

export async function reportsAdminHtml() {
  const list = await api('/admin/reports').catch(() => []);
  // One card per reported thing, however many people reported it.
  const seen = new Set();
  const items = list.filter((r) => { const k = r.kind + ':' + r.target_id; if (seen.has(k)) return false; seen.add(k); return true; });
  return `<h3 style="margin-top:12px">Reports waiting for review (${items.length})</h3>
    ${items.length ? items.map((r) => {
      const link = LINK[r.kind]?.(r);
      return `<div class="card report-card" data-report="${r.id}">
        <div class="row wrap" style="gap:6px"><span class="tag">${KIND_NAME[r.kind] || r.kind}</span><b>${esc(r.reason_label || r.reason)}</b>
          ${r.times > 1 ? `<span class="badge">${r.times} reports</span>` : ''}${r.hidden ? '<span class="tag hidden-tag">Hidden from members</span>' : ''}<span class="spacer"></span><span class="muted small">${esc(r.created_at.slice(0, 16))}</span></div>
        <div class="report-excerpt">${esc(r.excerpt || '(empty)')}</div>
        <div class="muted small">By ${r.target_user_id ? `<a href="#/profile/${r.target_user_id}">${esc(r.target_name || '')}</a>` : 'a deleted account'} · reported by ${esc(r.reporter_name || 'a deleted account')}${link ? ` · <a href="${link}">Open</a>` : ''}</div>
        ${r.details ? `<div class="small" style="margin-top:4px">“${esc(r.details)}”</div>` : ''}
        <div class="row wrap" style="justify-content:flex-end;margin-top:8px;gap:6px"><button class="btn small ghost" data-ra="dismiss">${r.hidden ? 'Dismiss and show again' : 'Dismiss'}</button>
          ${r.target_user_id ? '<button class="btn small ghost" data-ra="suspend" data-days="7">Suspend 7 days</button><button class="btn small ghost" data-ra="suspend" data-days="30">Suspend 30 days</button>' : ''}
          ${r.kind === 'user' ? '' : `<button class="btn small danger" data-ra="remove">Remove ${KIND_NAME[r.kind]?.toLowerCase() || 'it'}</button>`}</div></div>`;
    }).join('') : '<div class="empty">No reports. 🙏</div>'}
    <p class="muted small">Removing something gives its author a strike. ${3} strikes: suspended 7 days. ${5} or more: 30 days. Suspended members can read but not post, chat or upload.</p>
    ${await offendersHtml()}`;
}

// Members reported most often, so moderators can act on repeat offenders.
async function offendersHtml() {
  const list = await api('/admin/offenders').catch(() => []);
  if (!list.length) return '';
  return `<h3 style="margin-top:18px">Reported most often</h3>
    <div class="card" style="padding:0;overflow-x:auto"><table class="offenders">
      <tr><th>Member</th><th>Waiting</th><th>Removed</th><th>Strikes</th><th>Status</th><th></th></tr>
      ${list.map((u) => `<tr data-offender="${u.id}"><td><a href="#/profile/${u.id}">${esc(u.display_name)}</a> <span class="muted small">@${esc(u.username)}</span></td>
        <td>${u.open_reports || 0}</td><td>${u.removed || 0}</td><td>${u.content_strikes}</td>
        <td>${u.suspended_until ? `<b style="color:#b3261e">Suspended</b><div class="muted small">to ${esc(u.suspended_until.slice(0, 10))}</div>` : 'Active'}</td>
        <td style="white-space:nowrap">${u.suspended_until ? '<button class="btn small ghost" data-sus="0">Lift</button>' : '<button class="btn small ghost" data-sus="7">7 days</button> <button class="btn small ghost" data-sus="30">30 days</button>'}</td></tr>`).join('')}
    </table></div>`;
}

export async function handleReportClick(e) {
  const sus = e.target.closest('button[data-sus]');
  if (sus) {
    const row = sus.closest('[data-offender]'), days = Number(sus.dataset.sus);
    if (days && !confirm(`Suspend this member for ${days} days?`)) return true;
    try {
      await api(`/admin/users/${row.dataset.offender}/suspend`, { method: 'POST', body: { days } });
      toast(days ? `Suspended for ${days} days` : 'Suspension lifted');
      sus.closest('td').innerHTML = days ? 'Done' : 'Lifted';
    } catch (err) { toast(err.message, true); }
    return true;
  }
  const b = e.target.closest('button[data-ra]');
  if (!b) return false;
  const card = b.closest('[data-report]');
  const action = b.dataset.ra, days = Number(b.dataset.days || 0);
  if (action === 'remove' && !confirm('Remove this for everyone? Its author gets a strike.')) return true;
  if (action === 'suspend' && !confirm(`Suspend this member for ${days} days? They can still read, but not post, chat or upload.`)) return true;
  try {
    const r = await api('/admin/reports/' + card.dataset.report, { method: 'POST', body: { action, days } });
    card.remove();
    toast(action === 'dismiss' ? 'Report dismissed' : r.suspended_days ? `Done. The member is suspended for ${r.suspended_days} days.` : 'Removed. The author got a strike.');
  } catch (err) { toast(err.message, true); }
  return true;
}
