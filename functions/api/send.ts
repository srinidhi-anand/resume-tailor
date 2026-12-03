// Cloudflare Pages Function: emails the finished resume PDF to ONE recipient through Resend.
// Needs two secrets in Cloudflare Pages > Settings > Variables: RESEND_API_KEY and MAIL_FROM (an address on a domain you verified in Resend).
// If they are missing it answers 501 and the site falls back to the phone share sheet / mail app.
// Safety: same-origin only, one recipient, size and type checks, plain-text body only, no HTML, no cookies. Add a rate-limit rule for /api/send.
type Env = { RESEND_API_KEY?: string; MAIL_FROM?: string; APP_TOKEN?: string };
const H = { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" };
const out = (o: object, status = 200) => new Response(JSON.stringify(o), { status, headers: H });
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
const line = (s: unknown, max: number) => String(s ?? "").replace(/[\r\n\u0000-\u001f]+/g, " ").trim().slice(0, max);

export const onRequestPost = async ({ request, env }: { request: Request; env: Env }) => {
  const origin = request.headers.get("origin") ?? "";
  const sameSite = origin === new URL(request.url).origin;
  if (!sameSite && !origin.startsWith("chrome-extension://")) return out({ ok: false, reason: "Forbidden" }, 403);
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) return out({ ok: false, reason: "not_configured" }, 501);
  // The extension must present the shared token; the website itself is covered by the same-origin rule.
  if (!sameSite && (!env.APP_TOKEN || (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "") !== env.APP_TOKEN)) return out({ ok: false, reason: "Unauthorized" }, 401);
  let d: Record<string, unknown>;
  try { d = (await request.json()) as Record<string, unknown>; } catch { return out({ ok: false, reason: "Bad request." }, 400); }
  const to = line(d.to, 120), replyTo = line(d.replyTo, 120), subject = line(d.subject, 150) || "Resume", name = line(d.name, 60).replace(/[<>"@]/g, "");
  const message = String(d.message ?? "").replace(/\u0000/g, "").slice(0, 3000), filename = line(d.filename, 100), pdf = String(d.pdf ?? "");
  if (!EMAIL.test(to)) return out({ ok: false, reason: "Enter a valid recipient email." }, 400);
  if (!EMAIL.test(replyTo)) return out({ ok: false, reason: "Your own email address is missing or invalid." }, 400);
  if (!/^[\w.-]+\.pdf$/i.test(filename)) return out({ ok: false, reason: "Bad file name." }, 400);
  if (!/^[A-Za-z0-9+/=]+$/.test(pdf) || pdf.length > 3_000_000 || atob(pdf.slice(0, 8)).slice(0, 4) !== "%PDF") return out({ ok: false, reason: "The attachment must be a PDF under 2 MB." }, 400);
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", signal: AbortSignal.timeout(10000),
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: name ? `${name} <${env.MAIL_FROM}>` : env.MAIL_FROM, to: [to], reply_to: replyTo, subject, text: message, attachments: [{ filename, content: pdf }] }),
  }).catch(() => null);
  if (!r) return out({ ok: false, reason: "The mail service didn't respond. Try again." }, 502);
  if (!r.ok) return out({ ok: false, reason: `The mail service refused it (${r.status}).` }, 502);
  return out({ ok: true });
};
