import nodemailer, { type Transporter } from "nodemailer";
import { env } from "./env";

let transporter: Transporter | null = null;

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export async function sendEmail(to: string, subject: string, text: string, action?: { label: string; url: string }) {
  const { SMTP_URL, EMAIL_FROM } = env();
  const html = `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:auto;padding:24px;color:#0f172a">
    <h2 style="margin:0 0 16px">SocialLane</h2>
    <p style="white-space:pre-line;line-height:1.5">${escapeHtml(text)}</p>
    ${action ? `<p><a href="${escapeHtml(action.url)}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">${escapeHtml(action.label)}</a></p>
    <p style="font-size:12px;color:#64748b">Or paste this link into your browser:<br>${escapeHtml(action.url)}</p>` : ""}
  </div>`;
  const fullText = action ? `${text}\n\n${action.label}: ${action.url}` : text;

  if (!SMTP_URL) {
    // No mail server configured: log so a developer/admin can still complete the flow.
    console.warn(`[email] SMTP_URL not set; email not sent.\n  To: ${to}\n  Subject: ${subject}\n  ${fullText.replace(/\n/g, "\n  ")}`);
    return;
  }
  transporter ??= nodemailer.createTransport(SMTP_URL);
  await transporter.sendMail({ from: EMAIL_FROM, to, subject, text: fullText, html });
}
