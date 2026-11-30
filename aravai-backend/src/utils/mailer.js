const nodemailer = require('nodemailer');
let tx = null;

function transport() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER) throw new Error('Email is not configured (SMTP_* in .env)');
  if (!tx) {
    tx = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return tx;
}

async function sendMail({ to, subject, html, text }) {
  return transport().sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, html, text });
}
module.exports = { sendMail };