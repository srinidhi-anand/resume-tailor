import { PDFDocument, PDFString, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { AlignmentType, BorderStyle, Document, ExternalHyperlink, LevelFormat, Packer, Paragraph, TabStopType, TextRun } from "docx";
import { rows, splitLabel, BULLET, type Row } from "./resume";
import { segments, type Contact } from "./contact";

export type TemplateId = "classic" | "modern" | "compact";
type Tpl = { label: string; desc: string; serif: boolean; body: number; head: number; name: number; lh: number; margin: number; center: boolean; accent: [number, number, number]; hex: string };
// All templates are single-column with real text and standard fonts, so ATS parsers read them cleanly.
export const TEMPLATES: Record<TemplateId, Tpl> = {
  classic: { label: "Classic", desc: "Serif type and a centered header. The safest choice for conservative employers.", serif: true, body: 11, head: 11.5, name: 19, lh: 14, margin: 56, center: true, accent: [0.1, 0.1, 0.1], hex: "1A1A1A" },
  modern: { label: "Modern", desc: "Clean sans-serif with blue headings. Suits tech and product roles.", serif: false, body: 10.5, head: 11, name: 21, lh: 14, margin: 52, center: false, accent: [0.12, 0.25, 0.56], hex: "1F4090" },
  compact: { label: "Compact", desc: "Tighter spacing to fit more on a page. Suits long careers.", serif: false, body: 9.5, head: 10, name: 16, lh: 12, margin: 40, center: false, accent: [0.1, 0.1, 0.1], hex: "1A1A1A" },
};

const clean = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-")
  .replace(/[\u25AA\u00B7]/g, BULLET).replace(/[^\x20-\x7E\xA0-\xFF\n\u2022]/g, "");
const slug = (s: string) => s.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "_").slice(0, 30);
/** e.g. Priya_Sharma_Resume_Acme_Data_Analyst */
export const fileBase = (name: string, company: string, role: string) =>
  ([name, "Resume", company, role].map(slug).filter(Boolean).join("_") || "Resume").slice(0, 100);

type Run = { w: string; f: PDFFont };

/** Cover letter text -> text rows. Short line groups (like the sign-off) keep their line breaks. */
const letterRows = (t: string): Row[] => t.split(/\n\s*\n/).flatMap((p): Row[] => {
  const ls = p.split("\n").map((l) => l.trim()).filter(Boolean);
  const r: Row[] = ls.every((l) => l.length < 45) ? ls.map((l) => ({ k: "text", t: l })) : [{ k: "text", t: ls.join(" ") }];
  return [...r, { k: "blank", t: "" }];
});

export async function buildPdf(c: Contact, body: string, id: TemplateId, letter?: string): Promise<Blob> {
  const T = TEMPLATES[id], pdf = await PDFDocument.create();
  const reg = await pdf.embedFont(T.serif ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
  const bold = await pdf.embedFont(T.serif ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold);
  const ital = await pdf.embedFont(T.serif ? StandardFonts.TimesRomanItalic : StandardFonts.HelveticaOblique);
  const W = 595.28, H = 841.89, M = T.margin, CW = W - 2 * M, ink = rgb(0.1, 0.1, 0.1), acc = rgb(...T.accent), blue = rgb(0.07, 0.33, 0.8);
  let page = pdf.addPage([W, H]), y = H - M;
  const need = (h: number) => { if (y - h < M) { page = pdf.addPage([W, H]); y = H - M; } };
  const w = (f: PDFFont, t: string, s: number) => f.widthOfTextAtSize(t, s);
  const link = (url: string, x: number, yy: number, wd: number, h: number) => {
    const ref = pdf.context.register(pdf.context.obj({ Type: "Annot", Subtype: "Link", Rect: [x, yy, x + wd, yy + h], Border: [0, 0, 0], A: { Type: "Action", S: "URI", URI: PDFString.of(url) } }));
    page.node.addAnnot(ref);
  };
  /** Greedy wrap of word runs; `first` is the width available on the first line. */
  const wrap = (runs: Run[], size: number, width: number): Run[][] => {
    const lines: Run[][] = []; let cur: Run[] = [], len = 0;
    for (const r of runs) {
      const ww = w(r.f, r.w, size), sp = cur.length ? w(reg, " ", size) : 0;
      if (cur.length && len + sp + ww > width) { lines.push(cur); cur = [r]; len = ww; } else { cur.push(r); len += sp + ww; }
    }
    if (cur.length) lines.push(cur);
    return lines;
  };
  /** Draws word runs; with `justify`, extra space is spread evenly between words so both edges line up. */
  const drawLine = (ln: Run[], x: number, size: number, width: number, justify: boolean) => {
    const sp = w(reg, " ", size), tot = ln.reduce((a, r) => a + w(r.f, r.w, size), 0), gaps = ln.length - 1;
    const rawStretch = justify && gaps > 0 ? (width - tot) / gaps : sp;
    const gap = rawStretch >= sp * 0.85 && rawStretch <= sp * 2.6 ? rawStretch : sp;
    ln.forEach((r) => { page.drawText(r.w, { x, y, size, font: r.f, color: ink }); x += w(r.f, r.w, size) + gap; });
  };
  const para = (runs: Run[], x: number, width: number, size = T.body) => {
    const ls = wrap(runs, size, width);
    ls.forEach((ln, i) => { need(T.lh); drawLine(ln, x, size, width, i < ls.length - 1); y -= T.lh; });
  };
  const words = (t: string, f: PDFFont): Run[] => t.split(/\s+/).filter(Boolean).map((x) => ({ w: x, f }));

  // Name and clickable contact row
  need(T.name + 24);
  const nm = clean(c.name).trim();
  if (nm) {
    page.drawText(nm, { x: T.center ? (W - w(bold, nm, T.name)) / 2 : M, y: y - T.name + 4, size: T.name, font: bold, color: acc });
    y -= T.name + 8;
  }
  type Item = { text: string; url?: string };
  const items: Item[] = segments(c).map((s) => ({ text: clean(s.text), url: s.url }));
  const sepW = w(reg, "  |  ", T.body), lines: Item[][] = [[]];
  let len = 0;
  for (const it of items) {
    const iw = w(reg, it.text, T.body), cur = lines[lines.length - 1];
    if (cur.length && len + sepW + iw > CW) { lines.push([it]); len = iw; } else { cur.push(it); len += (cur.length > 1 ? sepW : 0) + iw; }
  }
  if (items.length) for (const ln of lines) {
    need(T.lh);
    const total = ln.reduce((a, it, i) => a + w(reg, it.text, T.body) + (i ? sepW : 0), 0);
    let x = T.center ? (W - total) / 2 : M;
    ln.forEach((it, i) => {
      if (i) { page.drawText("  |  ", { x, y, size: T.body, font: reg, color: ink }); x += sepW; }
      const iw = w(reg, it.text, T.body);
      page.drawText(it.text, { x, y, size: T.body, font: reg, color: it.url ? blue : ink });
      if (it.url) { link(it.url, x, y - 2, iw, T.body + 2); page.drawLine({ start: { x, y: y - 1.5 }, end: { x: x + iw, y: y - 1.5 }, thickness: 0.5, color: blue }); }
      x += iw;
    });
    y -= T.lh + 2;
  }

  for (const r of letter ? letterRows(clean(letter)) : rows(clean(body))) {
    if (r.k === "blank") { if (letter) y -= 8; continue; }
    if (r.k === "head") {
      need(T.head + 36); y -= 9;
      page.drawText(r.t.toUpperCase(), { x: M, y, size: T.head, font: bold, color: acc });
      page.drawLine({ start: { x: M, y: y - 3.5 }, end: { x: W - M, y: y - 3.5 }, thickness: 0.75, color: acc });
      y -= T.lh + 4;
    } else if (r.k === "company") {
      need(T.lh * 3); y -= 4;
      page.drawText(r.t, { x: M, y, size: T.body + 0.5, font: bold, color: ink }); y -= T.lh;
    } else if (r.k === "role") {
      need(T.lh * 2);
      if (r.t) page.drawText(r.t, { x: M, y, size: T.body, font: ital, color: ink });
      if (r.d) page.drawText(r.d, { x: W - M - w(reg, r.d, T.body), y, size: T.body, font: reg, color: ink });
      y -= T.lh + 2;
    } else if (r.k === "bullet") {
      const ind = 12; need(T.lh);
      page.drawText(BULLET, { x: M + 2, y, size: T.body, font: reg, color: ink });
      const lb = splitLabel(r.t);
      para(lb ? [...words(lb[0], bold), ...words(lb[1], reg)] : words(r.t, reg), M + ind, CW - ind);
      y -= 3;
    } else {
      const lb = splitLabel(r.t);
      para(lb ? [...words(lb[0], bold), ...words(lb[1], reg)] : words(r.t, reg), M, CW);
      y -= 3.5;
    }
  }
  pdf.setTitle((nm ? nm + " - " : "") + (letter ? "Cover letter" : "Resume")); pdf.setAuthor(nm);
  return new Blob([(await pdf.save()) as BlobPart], { type: "application/pdf" });
}

export function buildDocx(c: Contact, body: string, id: TemplateId): Promise<Blob> {
  const T = TEMPLATES[id], font = T.serif ? "Times New Roman" : "Calibri", m = T.margin * 20, tw = 11906 - 2 * m, sz = Math.round(T.body * 2);
  const base = { font, size: sz, color: "1A1A1A" };
  const ps: Paragraph[] = [];
  const nm = c.name.trim();
  const al = T.center ? AlignmentType.CENTER : AlignmentType.LEFT;
  if (nm) ps.push(new Paragraph({ alignment: al, spacing: { after: 40 }, children: [new TextRun({ text: nm, bold: true, font, color: T.hex, size: Math.round(T.name * 2) })] }));
  const kids: (TextRun | ExternalHyperlink)[] = [];
  segments(c).forEach((s, i) => {
    if (i) kids.push(new TextRun({ ...base, text: "  |  " }));
    kids.push(s.url ? new ExternalHyperlink({ link: s.url, children: [new TextRun({ text: s.text, font, size: sz, color: "1155CC", underline: {} })] }) : new TextRun({ ...base, text: s.text }));
  });
  if (kids.length) ps.push(new Paragraph({ alignment: al, spacing: { after: 60 }, children: kids }));
  for (const r of rows(body)) {
    if (r.k === "blank") continue;
    if (r.k === "head") ps.push(new Paragraph({ keepNext: true, spacing: { before: 200, after: 80 }, border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: T.hex, space: 1 } }, children: [new TextRun({ text: r.t.toUpperCase(), bold: true, font, color: T.hex, size: Math.round(T.head * 2) })] }));
    else if (r.k === "company") ps.push(new Paragraph({ keepNext: true, spacing: { before: 80, after: 0 }, children: [new TextRun({ ...base, text: r.t, bold: true })] }));
    else if (r.k === "role") ps.push(new Paragraph({ keepNext: true, spacing: { after: 20 }, tabStops: [{ type: TabStopType.RIGHT, position: tw }], children: [new TextRun({ ...base, text: r.t, italics: true }), new TextRun({ ...base, text: r.d ? "\t" + r.d : "" })] }));
    else if (r.k === "bullet") ps.push(new Paragraph({ alignment: AlignmentType.JUSTIFIED, numbering: { reference: "bul", level: 0 }, spacing: { after: 30 }, children: [new TextRun({ ...base, text: r.t })] }));
    else { const lb = splitLabel(r.t); ps.push(new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 40 }, children: lb ? [new TextRun({ ...base, text: lb[0] + " ", bold: true }), new TextRun({ ...base, text: lb[1] })] : [new TextRun({ ...base, text: r.t })] })); }
  }
  return Packer.toBlob(new Document({
    title: nm ? nm + " - Resume" : "Resume", creator: nm || "Resume",
    numbering: { config: [{ reference: "bul", levels: [{ level: 0, format: LevelFormat.BULLET, text: BULLET, alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 260 } } } }] }] },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: m, right: m, bottom: m, left: m } } }, children: ps }],
  }));
}

export function save(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Phone share sheet (WhatsApp, Gmail...) with the real, named file attached. Returns false if unsupported. */
export async function share(blob: Blob, name: string, text: string, title: string): Promise<boolean> {
  const file = new File([blob], name, { type: blob.type });
  if (!navigator.canShare?.({ files: [file] })) return false;
  try { await navigator.share({ files: [file], title, text }); } catch (e) { if ((e as Error).name !== "AbortError") throw e; }
  return true;
}
