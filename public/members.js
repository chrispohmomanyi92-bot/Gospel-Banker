// Admin-only list of everyone who has signed up, shown at the top of the
// Moderation page. Emails are only sent to admins by the server.
import { api, esc, toast, state } from './app.js';
import { countryLabel } from './countries.js';

const joined = (iso) => (iso ? new Date(iso.replace(' ', 'T') + 'Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const ROLES = [['member', 'Member'], ['moderator', 'Moderator'], ['admin', 'Admin']];

function rowsHtml(members) {
  if (!members.length) return '<tr><td colspan="6" class="muted" style="padding:14px">No members match.</td></tr>';
  return members.map((u) => `<tr data-member="${u.id}">
    <td><a href="#/profile/${u.id}">${esc(u.display_name)}</a><div class="muted small">@${esc(u.username)}${u.suspended_until ? ' · <b style="color:#b3261e">Suspended</b>' : ''}</div></td>
    <td data-label="Email">${u.email ? `<a href="mailto:${esc(u.email)}">${esc(u.email)}</a>` : '<span class="muted small">No email yet</span>'}</td>
    <td data-label="Church">${esc(u.church) || '<span class="muted small">—</span>'}</td>
    <td data-label="Country">${u.country ? esc(countryLabel(u.country)) : '<span class="muted small">—</span>'}</td>
    <td data-label="Joined" style="white-space:nowrap">${joined(u.created_at)}</td>
    <td data-label="Role"><select class="member-role" aria-label="Role for ${esc(u.username)}" ${u.id === state.user.id ? 'disabled title="You cannot change your own role here"' : ''}>
      ${ROLES.map(([v, l]) => `<option value="${v}" ${u.role === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td></tr>`).join('');
}

const countText = (d) => (d.matches === d.total ? `${d.total} ${d.total === 1 ? 'person has' : 'people have'} signed up.` : `Showing ${d.matches} of ${d.total} members.`)
  + (d.members.length < d.matches ? ` Only the newest ${d.members.length} are listed; search to find others.` : '');

export async function membersAdminHtml() {
  if (state.user.role !== 'admin') return '';
  const d = await api('/admin/members').catch(() => null);
  if (!d) return '';
  return `<section class="members-admin">
    <h3 style="margin-top:8px">Members (${d.total})</h3>
    <div class="row" style="gap:8px;align-items:center;margin-bottom:8px">
      <input type="search" class="member-search" placeholder="Search name, username, email or church" style="flex:1;min-width:0">
    </div>
    <p class="muted small member-count">${countText(d)}</p>
    <div class="card" style="padding:0;overflow-x:auto"><table class="offenders members">
      <thead><tr><th>Member</th><th>Email</th><th>Church</th><th>Country</th><th>Joined</th><th>Role</th></tr></thead>
      <tbody>${rowsHtml(d.members)}</tbody>
    </table></div>
    <p class="muted small">Only admins can see this list and members' email addresses.</p>
  </section>`;
}

// Search as you type, and change roles from the dropdown.
export function wireMembersAdmin(root) {
  const box = root.querySelector('.members-admin');
  if (!box) return;
  let timer, seq = 0;
  const load = async () => {
    const mine = ++seq;
    const term = box.querySelector('.member-search').value.trim();
    try {
      const d = await api('/admin/members' + (term ? '?q=' + encodeURIComponent(term) : ''));
      if (mine !== seq) return;
      box.querySelector('tbody').innerHTML = rowsHtml(d.members);
      box.querySelector('.member-count').textContent = countText(d);
    } catch (err) { toast(err.message, true); }
  };
  box.querySelector('.member-search').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
  box.addEventListener('change', async (e) => {
    const sel = e.target.closest('select.member-role');
    if (!sel) return;
    const row = sel.closest('[data-member]');
    const name = row.querySelector('a').textContent;
    const before = [...sel.options].find((o) => o.defaultSelected)?.value;
    if (!confirm(`Make ${name} a ${sel.value}?`)) { sel.value = before; return; }
    try {
      await api(`/admin/users/${row.dataset.member}/role`, { method: 'POST', body: { role: sel.value } });
      [...sel.options].forEach((o) => { o.defaultSelected = o.value === sel.value; });
      toast(`${name} is now a ${sel.value}`);
    } catch (err) { sel.value = before; toast(err.message, true); }
  });
}
