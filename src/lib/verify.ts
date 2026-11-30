import type { Rewrite } from "./llm";
export type Bullet = { id: string; t: string };
export const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();
export const has = (src: string, quote: string) => quote.length >= 10 && norm(src).includes(norm(quote));

export function splitBullets(text: string): Bullet[] {
  return text.split("\n").map((s) => s.replace(/^[\s•\-–*▪·]+/, "").trim())
    .filter((s) => s.length >= 40 && !/^[A-Z\s&]+$/.test(s)).slice(0, 60)
    .map((t, i) => ({ id: "b" + (i + 1), t }));
}

/** Items in `text` (numbers, tools, names) that never appear in the source resume. */
export function unsupported(text: string, src: string): string[] {
  const S = norm(src), SN = S.replace(/,/g, ""), bad = new Set<string>();
  (text.match(/\$?\d[\d,.]*\s?(?:%|[kKmMxX]\b|\+)?/g) ?? []).forEach((n) => {
    const d = n.replace(/[\s,$]/g, "").toLowerCase().replace(/\.$/, "");
    if (d && !SN.includes(d)) bad.add(n.trim());
  });
  const w = text.split(/\s+/);
  w.forEach((x, i) => {
    const c = x.replace(/^[^\w+#]+|[^\w+#]+$/g, "");
    if (c.length < 2 || /^\d/.test(c)) return;
    const cap = i > 0 && /^[A-Z]/.test(c) && !/[.!?]$/.test(w[i - 1]);
    const tech = /[+#\d]/.test(c) || /[a-z][A-Z]/.test(c);
    if ((cap || tech) && !S.includes(c.toLowerCase())) bad.add(c);
  });
  return [...bad];
}

export function checkRewrite(bullets: Bullet[], w: Rewrite, resume: string) {
  const b = bullets.find((x) => x.id === w.id);
  if (!b || !w.text || !has(b.t, w.evidence) || norm(w.text) === norm(b.t)) return null;
  return { b, w, bad: unsupported(w.text, resume) };
}

export const applyEdits = (resume: string, edits: { from: string; to: string }[]) =>
  edits.reduce((t, e) => t.replace(e.from, () => e.to), resume);

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Share of job requirements whose exact term appears in the resume. Deterministic, no AI. */
export function coverage(resume: string, reqs: string[]) {
  const hit: string[] = [], miss: string[] = [];
  for (const r of reqs) (new RegExp(`(^|[^a-z0-9+#])${esc(r)}(?![a-z0-9+#])`, "i").test(resume) ? hit : miss).push(r);
  return { hit, miss, pct: reqs.length ? Math.round((100 * hit.length) / reqs.length) : 0 };
}

export type Section = { name: string; body: string };
const HEAD = /^(summary|profile|objective|experience|work experience|professional experience|employment|education|skills|technical skills|projects|certifications?|achievements|awards|publications|languages|interests)$/i;
/** Splits resume text into named sections so each can be reviewed and edited on its own. */
export function splitSections(text: string): Section[] {
  const out: Section[] = []; let cur: Section = { name: "Contact", body: "" };
  for (const line of text.split("\n")) {
    const t = line.trim().replace(/:$/, "");
    if (t && t.length < 40 && (HEAD.test(t) || /^[A-Z][A-Z &/]{3,}$/.test(t))) { out.push(cur); cur = { name: t, body: "" }; }
    else cur.body += line + "\n";
  }
  out.push(cur);
  return out.map((s) => ({ ...s, body: s.body.trim() })).filter((s) => s.body || s.name !== "Contact");
}
export const joinSections = (s: Section[]) =>
  s.map((x) => (x.name === "Contact" ? "" : x.name.toUpperCase() + "\n") + x.body).join("\n\n").trim();
