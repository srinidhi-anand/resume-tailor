import type { Rewrite } from "./llm";
import { BULLET, hasMark, isHeading, rows, splitLabel, stripMark } from "./resume";
/** An editable line. `si`/`li` pin it to one section and one line, so an accepted edit can only land where it was suggested. */
export type Bullet = { id: string; t: string; sec: string; si: number; li: number; ctx?: string };
export const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();
export const has = (src: string, quote: string) => quote.length >= 10 && norm(src).includes(norm(quote));

export type Section = { name: string; body: string };

// Sections where wording is fact, not style: never offered to the AI.
const LOCK = /education|language|publication|research|certif|award|achievement|honou?r|interest|reference|skill|competenc/i;
const STACK = /^(?:tech(?:nical)?\s+stack|tech|stack|tools|technologies|environment)\s*:/i;

/**
 * Lines the AI may reword: real bullets and the summary paragraph.
 * Never headings, company/role/date lines, "Label:" lines, skills, education or publications.
 */
export function splitBullets(sections: Section[]): Bullet[] {
  const out: Bullet[] = [];
  sections.forEach((s, si) => {
    const summary = /summary|profile|objective/i.test(s.name);
    if (LOCK.test(s.name) && !summary) return;
    let company = "", role = "";
    rows(s.name + "\n" + s.body).slice(1).forEach((r, li) => {
      if (r.k === "company") { company = r.t; role = ""; }
      else if (r.k === "role") role = r.t;
      else if ((r.k === "bullet" || (r.k === "text" && summary)) && r.t.length >= 40 && !STACK.test(r.t) && !(r.k === "text" && splitLabel(r.t)))
        out.push({ id: `b${si}_${li}`, t: r.t, sec: s.name, si, li, ctx: [company, role].filter(Boolean).join(" / ") || undefined });
    });
  });
  return out.slice(0, 80);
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

/**
 * Applies accepted edits to the exact section and line they were suggested for (never a text search),
 * keeping the bullet glyph. If the line has changed since, the edit is skipped rather than guessed.
 */
export function applyEdits(sections: Section[], edits: { b: Bullet; to: string }[]): Section[] {
  const out = sections.map((s) => ({ name: s.name, lines: s.body.split("\n") }));
  for (const { b, to } of edits) {
    const cur = out[b.si]?.lines[b.li];
    if (cur === undefined || stripMark(cur.trim()) !== b.t || !to.trim()) continue;
    out[b.si].lines[b.li] = (hasMark(cur) ? BULLET + " " : "") + to.trim().replace(/^[\u2022\-*]\s*/, "");
  }
  return out.map((s) => ({ name: s.name, body: s.lines.join("\n") }));
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasTerm = (text: string, r: string) => new RegExp(`(^|[^a-z0-9+#])${esc(r)}(?![a-z0-9+#])`, "i").test(text);
/** Share of job requirements whose exact term appears in the resume. Deterministic, no AI. */
export function coverage(resume: string, reqs: string[]) {
  const hit: string[] = [], miss: string[] = [];
  for (const r of reqs) (hasTerm(resume, r) ? hit : miss).push(r);
  return { hit, miss, pct: reqs.length ? Math.round((100 * hit.length) / reqs.length) : 0 };
}

/** Splits resume text into named sections so each can be reviewed and edited on its own. */
export function splitSections(text: string): Section[] {
  const out: Section[] = []; let cur: Section = { name: "Contact", body: "" };
  for (const line of text.split("\n")) {
    const t = line.trim().replace(/:$/, "");
    if (isHeading(t)) { out.push(cur); cur = { name: t, body: "" }; }
    else cur.body += line + "\n";
  }
  out.push(cur);
  return out.map((s) => ({ ...s, body: s.body.trim() })).filter((s) => s.body || s.name !== "Contact");
}
export const joinSections = (s: Section[]) =>
  s.map((x) => (x.name === "Contact" ? "" : x.name.toUpperCase() + "\n") + x.body).join("\n\n").trim();

/** Standard professional order. Unknown sections keep their place after Projects/Education; nothing is dropped. */
const RANK: [RegExp, number][] = [[/summary|profile|objective/i, 0], [/skill|competenc/i, 1], [/experience|employment|history/i, 2], [/project/i, 3], [/education|academic/i, 4], [/certif|licen/i, 5], [/publication|research/i, 6], [/award|achievement|honou?r/i, 7], [/language|interest/i, 8]];
const rank = (n: string) => RANK.find(([r]) => r.test(n))?.[1] ?? 6.5;
export const orderSections = (s: Section[]) => s.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x.name) - rank(b.x.name) || a.i - b.i).map((v) => v.x);

/** Adds skills the user confirmed as a labelled line inside the Skills section (created if missing). */
export function addSkills(sections: Section[], add: string[]): Section[] {
  if (!add.length) return sections;
  const line = "Additional skills: " + add.join(", ");
  const i = sections.findIndex((s) => /skill|competenc/i.test(s.name));
  if (i < 0) return [...sections, { name: "Skills", body: line }];
  return sections.map((s, j) => (j === i ? { ...s, body: s.body.trim() + "\n" + line } : s));
}

const items = (s: string) => {
  const out: string[] = []; let d = 0, cur = "";
  for (const ch of s) {
    if (ch === "(") d++; else if (ch === ")") d = Math.max(0, d - 1);
    if (ch === "," && d === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};
/** Puts the skills lines, and the items inside them, that the job asks for first. Only reorders what is already there. */
export function rankSkills(sections: Section[], reqs: string[]): Section[] {
  if (!reqs.length) return sections;
  const score = (t: string) => reqs.filter((r) => hasTerm(t, r)).length;
  return sections.map((s) => {
    if (!/skill|competenc/i.test(s.name)) return s;
    const lines = s.body.split("\n").map((l) => l.trim()).filter(Boolean), labelled = lines.map((l) => splitLabel(stripMark(l)));
    if (!lines.length || labelled.some((x) => !x)) return s;
    const ranked = lines.map((l, i) => {
      const [label, rest] = labelled[i]!, its = items(rest);
      const order = its.map((t, k) => ({ t, k, hit: score(t) > 0 })).sort((a, b) => Number(b.hit) - Number(a.hit) || a.k - b.k);
      return { i, score: score(l), line: label + " " + order.map((o) => o.t).join(", ") };
    }).sort((a, b) => b.score - a.score || a.i - b.i);
    return { ...s, body: ranked.map((r) => r.line).join("\n") };
  });
}
