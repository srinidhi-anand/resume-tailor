export type LinkKind = "linkedin" | "github" | "portfolio" | "drive" | "social" | "other";
export type Link = { id: string; kind: LinkKind; label?: string; url: string };
export type Contact = { name: string; location: string; email: string; cc: string; phone: string; links: Link[] };
export const EMPTY: Contact = { name: "", location: "", email: "", cc: "IN", phone: "", links: [] };

export const KINDS: Record<LinkKind, string> = { linkedin: "LinkedIn", github: "GitHub", portfolio: "Portfolio", drive: "Drive / documents", social: "Other social site", other: "Other link" };

// Local-number rules. "XX" lets the user type any international number starting with +.
export const COUNTRIES: Record<string, { name: string; dial: string; re: RegExp; fmt: (d: string) => string }> = {
  IN: { name: "India", dial: "91", re: /^[6-9]\d{9}$/, fmt: (d) => `${d.slice(0, 5)} ${d.slice(5)}` },
  US: { name: "US / Canada", dial: "1", re: /^[2-9]\d{2}[2-9]\d{6}$/, fmt: (d) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` },
  GB: { name: "United Kingdom", dial: "44", re: /^\d{10}$/, fmt: (d) => `${d.slice(0, 4)} ${d.slice(4)}` },
  AE: { name: "UAE", dial: "971", re: /^\d{9}$/, fmt: (d) => `${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5)}` },
  SG: { name: "Singapore", dial: "65", re: /^[3689]\d{7}$/, fmt: (d) => `${d.slice(0, 4)} ${d.slice(4)}` },
  AU: { name: "Australia", dial: "61", re: /^\d{9}$/, fmt: (d) => `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` },
  DE: { name: "Germany", dial: "49", re: /^\d{10,11}$/, fmt: (d) => d },
  XX: { name: "Other (type full +number)", dial: "", re: /^\d{8,15}$/, fmt: (d) => d },
};

const digits = (s: string) => s.replace(/\D/g, "");
const EMAIL = /^[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})$/;
const TYPOS: Record<string, string> = { "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gamil.com": "gmail.com", "gmail.co": "gmail.com", "gmail.con": "gmail.com", "gnail.com": "gmail.com", "yaho.com": "yahoo.com", "yahooo.com": "yahoo.com", "hotmial.com": "hotmail.com", "hotmai.com": "hotmail.com", "outlok.com": "outlook.com", "outllok.com": "outlook.com" };

export const emailDomain = (e: string) => EMAIL.exec(e.trim())?.[1].toLowerCase() ?? "";
/** Returns an error message, or "" when the address looks valid. */
export function checkEmail(e: string): string {
  const v = e.trim();
  if (!v) return "";
  if (!EMAIL.test(v) || v.includes("..")) return "That doesn't look like a valid email address.";
  const fix = TYPOS[emailDomain(v)];
  return fix ? `Did you mean ${v.split("@")[0]}@${fix}?` : "";
}
/** true = domain accepts mail, false = domain does not exist, null = couldn't check. Uses DNS over HTTPS. */
export async function mailServerExists(domain: string): Promise<boolean | null> {
  try {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`, { headers: { accept: "application/dns-json" } });
    const j = (await r.json()) as { Status: number; Answer?: unknown[] };
    if (j.Status === 3) return false;
    return (j.Answer?.length ?? 0) > 0 ? true : j.Status === 0 ? false : null;
  } catch { return null; }
}

/** Digits of the number without the country code or leading zeros. */
function national(cc: string, phone: string): string {
  const c = COUNTRIES[cc] ?? COUNTRIES.IN, d = digits(phone);
  return cc !== "XX" && /^\s*\+/.test(phone) && d.startsWith(c.dial) ? d.slice(c.dial.length) : d.replace(/^0+/, "");
}
/** Returns an error message, or "" when the number is valid for the chosen country. */
export function checkPhone(cc: string, phone: string): string {
  if (!phone.trim()) return "";
  const c = COUNTRIES[cc] ?? COUNTRIES.IN;
  if (cc === "XX") return /^\s*\+/.test(phone) && c.re.test(digits(phone)) ? "" : "Type the full number starting with + and the country code (8 to 15 digits).";
  return c.re.test(national(cc, phone)) ? "" : `Enter a valid ${c.name} number${cc === "IN" ? " (10 digits starting with 6 to 9)" : ""}.`;
}
export function formatPhone(cc: string, phone: string): string {
  const c = COUNTRIES[cc] ?? COUNTRIES.IN;
  if (!phone.trim() || checkPhone(cc, phone)) return phone.trim();
  return cc === "XX" ? "+" + digits(phone) : `+${c.dial} ${c.fmt(national(cc, phone))}`;
}
export const telUrl = (cc: string, phone: string) => "tel:+" + (cc === "XX" ? digits(phone) : (COUNTRIES[cc] ?? COUNTRIES.IN).dial + national(cc, phone));

/** Adds https:// when missing. Returns "" for anything that isn't a plain web link. */
export function normUrl(u: string): string {
  let v = u.trim();
  if (!v) return "";
  if (/^mailto:|^javascript:|^data:|^file:/i.test(v)) return "";
  if (!/^https?:\/\//i.test(v)) v = "https://" + v;
  try { const x = new URL(v); return (x.protocol === "https:" || x.protocol === "http:") && x.hostname.includes(".") && !x.username ? x.toString().replace(/\/$/, "") : ""; } catch { return ""; }
}
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };
const DRIVE = ["drive.google.com", "docs.google.com", "dropbox.com", "onedrive.live.com", "1drv.ms", "sharepoint.com", "notion.so", "notion.site", "box.com", "icloud.com"];
const SOCIAL = ["twitter.com", "x.com", "medium.com", "behance.net", "dribbble.com", "stackoverflow.com", "leetcode.com", "kaggle.com", "instagram.com", "facebook.com", "youtube.com", "hackerrank.com", "codepen.io", "dev.to"];
export function guessKind(u: string): LinkKind {
  const h = host(u);
  if (h === "linkedin.com" || h.endsWith(".linkedin.com")) return "linkedin";
  if (h === "github.com") return "github";
  if (DRIVE.some((d) => h === d || h.endsWith("." + d))) return "drive";
  if (SOCIAL.some((d) => h === d || h.endsWith("." + d))) return "social";
  return "portfolio";
}
/** Returns an error message, or "" when the link is acceptable for its kind. */
export function checkLink(kind: LinkKind, raw: string): string {
  if (!raw.trim()) return "";
  const u = normUrl(raw);
  if (!u) return "Enter a valid web link (https://...).";
  const h = host(u), p = new URL(u).pathname;
  if (kind === "linkedin" && !(guessKind(u) === "linkedin" && /^\/(in|pub|company)\/[^/]+/.test(p))) return "Use your profile link, like linkedin.com/in/your-name.";
  if (kind === "github" && !(h === "github.com" && /^\/[A-Za-z0-9-]+/.test(p))) return "Use your profile link, like github.com/your-name.";
  if (kind === "drive" && guessKind(u) !== "drive") return "Use a Google Drive, Dropbox, OneDrive or Notion share link.";
  if (kind === "social" && guessKind(u) !== "social") return "That site isn't a known social or coding site. Choose \"Other link\" if it's correct.";
  return "";
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const linkLabel = (l: Link) => (l.kind === "linkedin" ? "LinkedIn" : l.kind === "github" ? "GitHub" : l.kind === "portfolio" ? "Portfolio" : l.kind === "drive" ? "Documents" : cap(host(normUrl(l.url)).split(".").slice(-2, -1)[0] ?? "Link"));

export type Seg = { text: string; url?: string };
/** The single contact row under the name: location | email | phone | links. Links are clickable in PDF, Word and preview. */
export function segments(c: Contact): Seg[] {
  const s: Seg[] = [];
  if (c.location.trim()) s.push({ text: c.location.trim() });
  if (c.email.trim() && !checkEmail(c.email) ) s.push({ text: c.email.trim(), url: "mailto:" + c.email.trim() });
  if (c.phone.trim() && !checkPhone(c.cc, c.phone)) s.push({ text: formatPhone(c.cc, c.phone), url: telUrl(c.cc, c.phone) });
  for (const l of c.links) { const u = normUrl(l.url); if (u && !checkLink(l.kind, l.url)) s.push({ text: linkLabel(l), url: u }); }
  return s;
}

/** Everything that blocks sending or downloading. Empty = good. */
export function contactErrors(c: Contact): string[] {
  const e: string[] = [];
  if (!c.name.trim()) e.push("Enter your name.");
  if (!c.email.trim()) e.push("Enter your email."); else if (/valid email/.test(checkEmail(c.email))) e.push(checkEmail(c.email));
  const p = checkPhone(c.cc, c.phone); if (p) e.push(p);
  c.links.forEach((l) => { const m = checkLink(l.kind, l.url); if (m || (!l.url.trim())) e.push(`${KINDS[l.kind]}: ${m || "enter the link or remove this row."}`); });
  return e;
}

/** Pulls name, email, phone, location and links out of the header block of a resume (and PDF link annotations). */
export function parseContact(header: string, urls: string[]): Contact {
  const c: Contact = { ...EMPTY, links: [] }, lines = header.split("\n").map((l) => l.trim()).filter(Boolean);
  const SEP = /\s*[|\u2022\u00B7\u2014\u25AA]\s*|\s{3,}/, TITLE = /\s*[-\u2013\u2014|:]\s*(?:master\s+)?(?:resume|cv|curriculum vitae)\b.*$/i;
  const split = (l: string) => l.split(SEP).map((t) => t.trim()).filter(Boolean);
  const t0 = lines[0] ? split(lines[0].replace(TITLE, "")) : [];
  // The name is the first token of the first line, even when email/phone follow on the same line; "Name - Master Resume" titles are cut.
  const named = t0.length > 0 && /^[A-Za-z][A-Za-z .'-]{1,48}$/.test(t0[0]) && t0[0].split(/\s+/).length <= 5 && !/resume|curriculum/i.test(t0[0]);
  c.name = named ? t0[0] : "";
  const toks = [...(named ? t0.slice(1) : lines[0] ? split(lines[0]) : []), ...lines.slice(1).flatMap(split)];
  const add = (u: string) => { const n = normUrl(u); if (n && !c.links.some((l) => l.url.toLowerCase() === n.toLowerCase())) c.links.push({ id: "l" + c.links.length + Math.random().toString(36).slice(2, 5), kind: guessKind(n), url: n }); };
  for (const t of toks) {
    if ((c.name && t.toLowerCase() === c.name.toLowerCase()) || /(?:resume|curriculum vitae)$/i.test(t)) continue;
    const em = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(t);
    if (em) { if (!c.email) c.email = em[0]; continue; }
    const ph = /(\+?\d[\d\s().-]{7,17}\d)/.exec(t);
    if (ph && digits(ph[1]).length >= 10 && !/[A-Za-z]{3}/.test(t.replace(ph[1], ""))) {
      const d = digits(ph[1]);
      if (/^\s*\+/.test(ph[1])) {
        const cc = Object.keys(COUNTRIES).filter((k) => k !== "XX").sort((a, b) => COUNTRIES[b].dial.length - COUNTRIES[a].dial.length).find((k) => d.startsWith(COUNTRIES[k].dial));
        if (cc) { c.cc = cc; c.phone = d.slice(COUNTRIES[cc].dial.length); } else { c.cc = "XX"; c.phone = "+" + d; }
      } else c.phone = d.replace(/^0+/, "").slice(-10);
      continue;
    }
    const url = /(?:https?:\/\/)?(?:www\.)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|in|io|dev|me|net|org|app|co|ai|tech)(?:\/\S*)?/i.exec(t);
    if (url && !em) { add(url[0]); continue; }
    if (/^(linkedin|github|portfolio|website|blog|resume|cv)$/i.test(t) || t.length > 60) continue; // link labels; URL comes from the PDF annotation
    if (!c.location) c.location = t;
  }
  urls.forEach((u) => { if (!/^mailto:|^tel:/i.test(u)) add(u); else if (/^mailto:/i.test(u) && !c.email) c.email = u.slice(7).split("?")[0]; });
  return c;
}
