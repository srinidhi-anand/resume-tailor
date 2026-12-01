// One place that decides what every line of a resume IS (heading, company, role+date, bullet, text).
// Parsing, the live preview, the PDF and the Word file all use this, so they always agree.

export const BULLET = "\u2022";
const MARK = /^\s*(?:[\u2022\u25AA\u25E6\u00B7\u25CF\u25A0\u2023\u25CB\u2043\uF000-\uF0FF]\s*|[-\u2013\u2014*]\s+)/;
const LIG: [RegExp, string][] = [[/\uFB00/g, "ff"], [/\uFB01/g, "fi"], [/\uFB02/g, "fl"], [/\uFB03/g, "ffi"], [/\uFB04/g, "ffl"], [/\u00A0/g, " "], [/[\u200B\uFEFF\u00AD]/g, ""]];

export const hasMark = (l: string) => MARK.test(l);
export const stripMark = (l: string) => l.replace(MARK, "").trim();

/** Repairs ligatures and turns every bullet style into "• text". Does not merge lines. */
export function normalizeText(t: string): string {
  return LIG.reduce((s, [a, b]) => s.replace(a, b), t).replace(/\r/g, "").split("\n")
    .map((l) => (MARK.test(l) ? BULLET + " " + stripMark(l) : l.replace(/[ \t]+/g, " ").trim()).replace(/,(?=[A-Za-z])/g, ", ")).join("\n");
}

/** Joins a wrapped line onto the one before it, repairing "multi-\ntenant" style hyphen breaks. */
export function joinWrapped(a: string, b: string): string {
  if (/[A-Za-z]-$/.test(a) && /^[a-z]/.test(b)) return a + b; // keep the hyphen, drop the space
  return a + " " + b;
}

const HEAD_WORD = /^(?:professional|career|executive|work|employment|relevant|core|technical|key|selected|academic|personal|notable|volunteer|research|awards?|research?|publication?|achievement?|honours|summary|profile|objective|experience|history|education|skills?|competencies|projects?|certifications?|licenses|achievements|publications|recognition|languages|interests|training|references|and|statement)$/i;
/** Section heading: made only of known heading words ("Research and Publications"), or a short ALL-CAPS line with no digits. */
export const isHeading = (l: string) => {
  const raw = l.trim().replace(/:$/, "");
  if (!raw || raw.length >= 45 || hasMark(l.trim())) return false;
  const w = raw.replace(/\s*&\s*/g, " and ").split(/\s+/).filter(Boolean);
  const known = w.length <= 5 && w.every((x) => HEAD_WORD.test(x)) && !/^and$/i.test(w[0]) && !/^and$/i.test(w[w.length - 1]);
  return known || /^[A-Z][A-Z &/,-]{3,}$/.test(raw);
};

const MON = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?";
const DATE = new RegExp(`\\(?\\s*((?:${MON}\\s+)?(?:19|20)\\d{2}\\s*(?:-|\\u2013|\\u2014|to)\\s*(?:(?:${MON}\\s+)?(?:19|20)\\d{2}|Present|Current|Now|Till date))\\s*\\)?\\s*$`, "i");

/** Line ends with a date range like "Jun 2025 - Oct 2026" (a role line, never a wrapped paragraph line). */
export const isDated = (l: string) => DATE.test(l) && l.length < 130;

export type Row = { k: "head" | "company" | "role" | "bullet" | "text" | "blank"; t: string; d?: string; sec?: string };

/** Label like "Tech Stack:" at the start of a line (shown bold). */
export function splitLabel(t: string): [string, string] | null {
  const m = /^([A-Z][A-Za-z0-9/&+#.\- ]{2,40}):\s+(.+)$/.exec(t);
  return m ? [m[1] + ":", m[2]] : null;
}

/** Classifies each line of the resume body (everything after the contact block). */
export function rows(body: string): Row[] {
  const L = body.split("\n").map((l) => l.trim()), out: Row[] = [];
  let sec = "";
  const nextReal = (i: number) => { for (let j = i + 1; j < L.length; j++) if (L[j]) return L[j]; return ""; };
  const isRole = (l: string) => { const m = DATE.exec(l); return !!m && !hasMark(l) && l.length < 130 && l.slice(0, m.index).trim().length < 100; };
  L.forEach((l, i) => {
    if (!l) { out.push({ k: "blank", t: "" }); return; }
    if (isHeading(l)) { sec = l.replace(/:$/, ""); out.push({ k: "head", t: sec }); return; }
    if (hasMark(l)) { out.push({ k: "bullet", t: stripMark(l), sec }); return; }
    if (isRole(l)) { const m = DATE.exec(l)!; out.push({ k: "role", t: l.slice(0, m.index).replace(/[\s(|,-]+$/, ""), d: m[1].trim(), sec }); return; }
    if (l.length < 90 && !/[.:;]$/.test(l) && isRole(nextReal(i))) {
      out.push({ k: "company", t: l, sec }); return;
    }
    // Experience/project paragraphs that lost their bullet glyph in the source file are still bullets.
    const work = /experience|project|employment|work/i.test(sec);
    out.push({ k: work && l.length >= 45 && !splitLabel(l) ? "bullet" : "text", t: l, sec });
  });
  return out;
}

/**
 * Repairs lines broken by PDF/Word extraction, for every input type:
 * a bare bullet glyph joins the line after it; a line (or bullet) that starts in lowercase continues the line before it;
 * a line after a trailing colon ("DOI:", "Stack:") continues that label. Headings, role/date lines and blank lines are never joined.
 */
export function repairText(t: string): string {
  const out: string[] = []; let pend = false;
  for (const raw of t.split("\n")) {
    let l = raw.trim();
    if (l && !stripMark(l)) { pend = true; continue; }
    if (pend && l && !hasMark(l)) l = BULLET + " " + l;
    pend = false;
    const prev = out[out.length - 1], body = stripMark(l);
    const canJoin = !!l && !!prev && !isHeading(l) && !isHeading(stripMark(prev)) && !isDated(prev) && !isDated(l);
    const lower = /^[a-z(]/.test(body) && !/[.!?;]$/.test(prev ?? "");
    const afterColon = /:$/.test(prev ?? "") && !splitLabel(body);
    if (canJoin && (lower || afterColon)) out[out.length - 1] = joinWrapped(prev!, body);
    else out.push(l);
  }
  return out.join("\n");
}
