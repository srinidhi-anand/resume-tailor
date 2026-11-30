export async function readFile(f: File): Promise<string> {
  if (f.size > 10 * 1024 * 1024) throw new Error("File is over 10 MB.");
  const ext = f.name.split(".").pop()?.toLowerCase();
  if (ext === "pdf") {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    const pdf = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
    let out = "";
    for (let i = 1; i <= pdf.numPages; i++) {
      const items = (await (await pdf.getPage(i)).getTextContent()).items as { str: string; transform: number[] }[];
      let line = "", y: number | null = null;
      for (const it of items) {
        if (y !== null && Math.abs(it.transform[5] - y) > 3) { out += line.trim() + "\n"; line = ""; }
        line += it.str; y = it.transform[5];
      }
      out += line.trim() + "\n\n";
    }
    return out.trim();
  }
  if (ext === "docx") {
    const mammoth = await import("mammoth/mammoth.browser");
    return (await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() })).value.trim();
  }
  if (ext === "txt" || ext === "md") return (await f.text()).trim();
  throw new Error("Use a PDF, DOCX, TXT or MD file.");
}
