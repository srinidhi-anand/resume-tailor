import { BULLET, hasMark, isDated, isHeading, joinWrapped, normalizeText, stripMark } from "./resume";

export type Loaded = { text: string; urls: string[] };
type It = { str: string; transform: number[]; width: number; height: number };
export type Ln = { s: string; x0: number; x1: number; y: number; page: number };

/** Groups text fragments into visual lines, adding spaces where the gap between fragments is wide enough. */
export function toLines(items: It[], page: number): Ln[] {
  const rows: { y: number; its: It[] }[] = [];
  for (const it of items) {
    if (!it.str.trim() && !it.width) continue;
    const y = it.transform[5], r = rows.find((q) => Math.abs(q.y - y) <= 3);
    if (r) r.its.push(it); else rows.push({ y, its: [it] });
  }
  return rows.sort((a, b) => b.y - a.y).map((r) => {
    const its = r.its.sort((a, b) => a.transform[4] - b.transform[4]);
    let s = "", end = 0;
    its.forEach((it, i) => {
      const x = it.transform[4], size = Math.abs(it.transform[3]) || it.height || 10;
      if (i && x - end > size * 0.18 && !/\s$/.test(s) && !/^\s/.test(it.str)) s += " ";
      s += it.str; end = x + it.width;
    });
    return { s: s.trim(), x0: its[0].transform[4], x1: end, y: r.y, page };
  }).filter((l) => l.s);
}

const PAGE_NUM = /^(?:page\s*)?\d+(?:\s*(?:of|\/)\s*\d+)?$/i;
/** Drops page numbers and running headers/footers: lines repeated at the top or bottom edge of most pages. */
export function stripRunning(lines: Ln[], pages: number): Ln[] {
  if (pages < 1) return lines;
  const key = (s: string) => s.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
  const by = new Map<number, Ln[]>();
  lines.forEach((l) => by.set(l.page, [...(by.get(l.page) ?? []), l]));
  const seen = new Map<string, Set<number>>(), edges = new Set<Ln>();
  by.forEach((ls, p) => [...ls.slice(0, 2), ...ls.slice(-2)].forEach((l) => {
    edges.add(l);
    const k = key(l.s), st = seen.get(k) ?? new Set<number>();
    st.add(p); seen.set(k, st);
  }));
  const need = Math.max(2, Math.ceil(pages * 0.6));
  return lines.filter((l) => {
    if (!edges.has(l)) return true;
    if (PAGE_NUM.test(l.s.trim())) return false;
    if (pages < 2 || isHeading(l.s) || /@|linkedin|github/i.test(l.s)) return true;
    return (seen.get(key(l.s))?.size ?? 0) < need;
  });
}

const mode = (a: number[]) => { const m = new Map<number, number>(); a.forEach((v) => { const k = Math.round(v / 2) * 2; m.set(k, (m.get(k) ?? 0) + 1); }); return [...m].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0; };

/**
 * Rebuilds paragraphs and bullets from line geometry. A justified paragraph's lines all reach the right margin,
 * so a line that does not reach it ends the paragraph; an indented line without a bullet glyph starts a bullet.
 */
export function mergeLines(lines: Ln[]): string {
  if (!lines.length) return "";
  const long = lines.filter((l) => l.s.length > 25), base = long.length ? long : lines;
  const bodyX = mode(base.map((l) => l.x0));
  const x1s = base.map((l) => l.x1).sort((a, b) => a - b);
  const R = x1s[Math.floor(x1s.length * 0.85)] ?? x1s[x1s.length - 1], tol = Math.max(10, (R - bodyX) * 0.05);
  const dys = lines.slice(1).map((l, i) => (lines[i].page === l.page ? lines[i].y - l.y : 0)).filter((d) => d > 0).sort((a, b) => a - b);
  const lead = dys[Math.floor(dys.length / 2)] ?? 12;
  const out: string[] = []; let seenHead = false, open = false; // open = last output line may still continue
  lines.forEach((l, i) => {
    const prev = lines[i - 1], head = isHeading(l.s);
    if (head) seenHead = true;
    const gap = prev && prev.page === l.page ? prev.y - l.y : 0;
    const marker = hasMark(l.s), indented = seenHead && !head && l.x0 > bodyX + 6;
    const prevFull = !!prev && prev.x1 >= R - tol && open;
    if (!head && !marker && prevFull && gap < lead * 1.5) {
      out[out.length - 1] = joinWrapped(out[out.length - 1], l.s); open = l.x1 >= R - tol && !isDated(l.s); return;
    }
    out.push(head ? l.s : marker ? BULLET + " " + stripMark(l.s) : indented && l.s.length > 25 ? BULLET + " " + l.s : l.s);
    open = !head && !isDated(l.s) && l.x1 >= R - tol && l.s.length > 25;
  });
  return out.join("\n");
}

export async function readFile(f: File): Promise<Loaded> {
  if (f.size > 10 * 1024 * 1024) throw new Error("File is over 10 MB.");
  const ext = f.name.split(".").pop()?.toLowerCase();
  if (ext === "pdf") {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    const pdf = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
    const lines: Ln[] = [], urls: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const pg = await pdf.getPage(i);
      lines.push(...toLines((await pg.getTextContent()).items as unknown as It[], i));
      for (const a of (await pg.getAnnotations()) as { subtype?: string; url?: string }[])
        if (a.subtype === "Link" && a.url && !urls.includes(a.url)) urls.push(a.url);
    }
    return { text: normalizeText(mergeLines(stripRunning(lines, pdf.numPages).map((l) => ({ ...l, s: normalizeText(l.s) })))), urls };
  }
  if (ext === "docx") {
    const mammoth = await import("mammoth/mammoth.browser");
    return { text: normalizeText((await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() })).value.trim()), urls: [] };
  }
  if (ext === "txt" || ext === "md") return { text: normalizeText((await f.text()).trim()), urls: [] };
  throw new Error("Use a PDF, DOCX, TXT or MD file.");
}
