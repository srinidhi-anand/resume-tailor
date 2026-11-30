import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { AlignmentType, BorderStyle, Document, Packer, Paragraph, TextRun } from "docx";

export type TemplateId = "classic" | "modern" | "compact";
type Tpl = { label: string; desc: string; serif: boolean; body: number; head: number; name: number; lh: number; margin: number; center: boolean; accent: [number, number, number]; hex: string };
// All templates are single-column with real text and standard fonts, so ATS parsers read them cleanly.
export const TEMPLATES: Record<TemplateId, Tpl> = {
  classic: { label: "Classic", desc: "Serif type and a centered header. The safest choice for conservative employers.", serif: true, body: 11, head: 11.5, name: 19, lh: 14, margin: 56, center: true, accent: [0.1, 0.1, 0.1], hex: "1A1A1A" },
  modern: { label: "Modern", desc: "Clean sans-serif with blue headings. Suits tech and product roles.", serif: false, body: 10.5, head: 11, name: 21, lh: 14, margin: 52, center: false, accent: [0.12, 0.25, 0.56], hex: "1F4090" },
  compact: { label: "Compact", desc: "Tighter spacing to fit more on a page. Suits long careers.", serif: false, body: 9.5, head: 10, name: 16, lh: 12, margin: 40, center: false, accent: [0.1, 0.1, 0.1], hex: "1A1A1A" },
};

const clean = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-")
  .replace(/[•▪·]/g, "-").replace(/[^\x20-\x7E\xA0-\xFF\n]/g, "");
export const isHead = (l: string) => /^[A-Z][A-Z &/]{2,}$/.test(l.trim());

/** First non-empty line is the name; lines up to the first heading are the contact block. */
export function layout(lines: string[]) {
  const nameIdx = lines.findIndex((l) => l.trim());
  const fh = lines.findIndex((l, i) => i > nameIdx && isHead(l));
  return { nameIdx, hdrEnd: fh < 0 ? nameIdx + 1 : fh };
}
export function candidateName(text: string) {
  const l = text.split("\n").map((s) => s.trim()).find(Boolean) ?? "";
  return l.length <= 40 && !/[@\d]/.test(l) ? l : "";
}
const slug = (s: string) => s.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "_").slice(0, 30);
/** e.g. Priya_Sharma_Resume_Acme_Data_Analyst */
export const fileBase = (name: string, company: string, role: string) =>
  ([name, "Resume", company, role].map(slug).filter(Boolean).join("_") || "Resume").slice(0, 100);

export async function buildPdf(text: string, id: TemplateId): Promise<Blob> {
  const T = TEMPLATES[id], pdf = await PDFDocument.create();
  const reg = await pdf.embedFont(T.serif ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
  const bold = await pdf.embedFont(T.serif ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold);
  const W = 595.28, H = 841.89, M = T.margin, ink = rgb(0.1, 0.1, 0.1), acc = rgb(...T.accent);
  let page = pdf.addPage([W, H]), y = H - M;
  const lines = clean(text).split("\n"), { nameIdx, hdrEnd } = layout(lines);
  lines.forEach((raw, li) => {
    const isName = li === nameIdx, head = !isName && li > nameIdx && isHead(raw);
    const font = isName || head ? bold : reg, size = isName ? T.name : head ? T.head : T.body;
    const out: string[] = []; let line = "";
    for (const w of raw.trim().split(/\s+/)) {
      const t = line ? line + " " + w : w;
      if (line && font.widthOfTextAtSize(t, size) > W - 2 * M) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
    if (head) y -= 8;
    for (const l of out) {
      if (y < M) { page = pdf.addPage([W, H]); y = H - M; }
      const x = T.center && li < hdrEnd ? (W - font.widthOfTextAtSize(l, size)) / 2 : M;
      page.drawText(l, { x, y, size, font, color: isName || head ? acc : ink });
      y -= isName ? T.name + 4 : T.lh;
    }
    if (head) { const ry = y + T.lh - 3; page.drawLine({ start: { x: M, y: ry }, end: { x: W - M, y: ry }, thickness: 0.6, color: acc }); y -= 3; }
  });
  pdf.setTitle("Resume");
  return new Blob([(await pdf.save()) as BlobPart], { type: "application/pdf" });
}

export function buildDocx(text: string, id: TemplateId): Promise<Blob> {
  const T = TEMPLATES[id], font = T.serif ? "Times New Roman" : "Calibri", m = T.margin * 20;
  const lines = text.split("\n"), { nameIdx, hdrEnd } = layout(lines);
  const paras = lines.map((l, i) => {
    const isName = i === nameIdx, head = !isName && i > nameIdx && isHead(l);
    return new Paragraph({
      alignment: T.center && i < hdrEnd ? AlignmentType.CENTER : AlignmentType.LEFT,
      spacing: { before: head ? 200 : 0, after: isName || head ? 60 : 20 },
      border: head ? { bottom: { style: BorderStyle.SINGLE, size: 6, color: T.hex, space: 1 } } : undefined,
      children: [new TextRun({ text: l.trim(), bold: isName || head, font, color: isName || head ? T.hex : "1A1A1A",
        size: Math.round((isName ? T.name : head ? T.head : T.body) * 2) })],
    });
  });
  return Packer.toBlob(new Document({ title: "Resume", sections: [{ properties: { page: { margin: { top: m, right: m, bottom: m, left: m } } }, children: paras }] }));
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
