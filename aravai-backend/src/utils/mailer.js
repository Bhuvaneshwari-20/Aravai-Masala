const nodemailer = require('nodemailer');
let tx = null;

function transport() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER) throw new Error('Email is not configured (SMTP_* in .env)');
  if (!tx) {
    tx = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
            pool: true, maxConnections: 2,
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return tx;
}

async function sendMail({ to, subject, html, text }) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await transport().sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, html, text });
    } catch (e) {
      lastErr = e;
      if (/Invalid login|EAUTH|535/i.test(e.message)) break;   // wrong password: retrying cannot help
      tx = null;                                               // drop a broken connection, build a new one next time
      await new Promise((r) => setTimeout(r, attempt * 1500));
    }
  }
  throw lastErr;
}
module.exports = { sendMail };