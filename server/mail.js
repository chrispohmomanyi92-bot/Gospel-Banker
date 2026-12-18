// Sends email through a free email service. Set ONE of these in /etc/gospel-banker.env:
//   RESEND_API_KEY=re_...   (resend.com, free: 3,000 emails a month)
//   BREVO_API_KEY=xkeysib-... (brevo.com, free: 300 emails a day)
// and MAIL_FROM="The Gospel Banker <no-reply@gospelbanker.org>" (an address on a domain
// you have verified with that service). Without a key, emails are only written to the log.

const FROM = () => process.env.MAIL_FROM || 'The Gospel Banker <no-reply@gospelbanker.org>';

export const mailEnabled = () => !!(process.env.RESEND_API_KEY || process.env.BREVO_API_KEY);

function splitFrom(from) {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  return m ? { name: m[1].replace(/^"|"$/g, ''), email: m[2] } : { name: '', email: from.trim() };
}

// Test hook: lets the tests read the last email instead of sending it.
export const outbox = [];

export async function sendMail({ to, subject, text, html }) {
  if (process.env.NODE_ENV === 'test') { outbox.push({ to, subject, text, html }); return true; }
  try {
    let res;
    if (process.env.RESEND_API_KEY) {
      res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: FROM(), to: [to], subject, text, html }),
      });
    } else if (process.env.BREVO_API_KEY) {
      res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: splitFrom(FROM()), to: [{ email: to }], subject, textContent: text, htmlContent: html }),
      });
    } else {
      console.warn(`Email not sent (no RESEND_API_KEY or BREVO_API_KEY set). Subject: ${subject}`);
      return false;
    }
    if (!res.ok) { console.error('Email service error', res.status, (await res.text()).slice(0, 300)); return false; }
    return true;
  } catch (e) {
    console.error('Email send failed', e.message);
    return false;
  }
}
