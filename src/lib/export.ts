import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { Document, Packer, Paragraph, TextRun } from "docx";

const clean = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-")
  .replace(/[•▪·]/g, "-").replace(/[^\x20-\x7E\xA0-\xFF\n]/g, "");
const isHead = (l: string) => /^[A-Z][A-Z &/]{2,}$/.test(l.trim());

/** Single-column, real selectable text, standard fonts: ATS-friendly. */
export async function buildPdf(text: string): Promise<Blob> {
  const pdf = await PDFDocument.create();
  const reg = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28, H = 841.89, M = 54;
  let page = pdf.addPage([W, H]), y = H - M;
  for (const raw of clean(text).split("\n")) {
    const head = isHead(raw), font = head ? bold : reg, size = head ? 12 : 10.5;
    const lines: string[] = []; let line = "";
    for (const w of raw.trim().split(/\s+/)) {
      const t = line ? line + " " + w : w;
      if (line && font.widthOfTextAtSize(t, size) > W - 2 * M) { lines.push(line); line = w; } else line = t;
    }
    lines.push(line);
    if (head) y -= 6;
    for (const l of lines) {
      if (y < M) { page = pdf.addPage([W, H]); y = H - M; }
      page.drawText(l, { x: M, y, size, font, color: rgb(0.1, 0.1, 0.1) }); y -= 14;
    }
  }
  pdf.setTitle("Resume");
  return new Blob([(await pdf.save()) as BlobPart], { type: "application/pdf" });
}

export const buildDocx = (text: string): Promise<Blob> =>
  Packer.toBlob(new Document({ sections: [{ children: text.split("\n").map((l) =>
    new Paragraph({ children: [new TextRun({ text: l.trim(), bold: isHead(l), size: isHead(l) ? 24 : 21, font: "Calibri" })] })) }] }));

export function save(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Mobile share sheet (WhatsApp, email...) with the real file attached. False if unsupported. */
export async function share(blob: Blob, name: string): Promise<boolean> {
  const file = new File([blob], name, { type: blob.type });
  if (!navigator.canShare?.({ files: [file] })) return false;
  await navigator.share({ files: [file], title: "Resume" });
  return true;
}
