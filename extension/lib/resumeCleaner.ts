// extension/lib/resumeCleaner.ts
import { readFile } from '@root/lib/parse';
import { BULLET, hasMark, isDated, isHeading, stripMark } from '@root/lib/resume';
import type { Contact, Link, LinkKind } from '@root/lib/contact';

export function cleanRawResumeText(
  rawText: string,
  extractedUrls: string[] = []
): {
  contact: Partial<Contact>;
  body: string;
} {
  const rawLines = rawText
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trim());

  const firstHeadIdx = rawLines.findIndex((l) => isHeading(l));
  const headerLines = firstHeadIdx > 0 ? rawLines.slice(0, firstHeadIdx).filter(Boolean) : [];
  const bodyLines = firstHeadIdx > 0 ? rawLines.slice(firstHeadIdx) : rawLines;

  const name = headerLines[0] && !/[@|+]/.test(headerLines[0]) ? headerLines[0] : '';
  const contactStr = headerLines.join(' | ');
  const emailMatch = contactStr.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = contactStr.match(/(\+\d{1,3})[\s-]?(\d[\d\s-]{7,13}\d)/);
  const locPart = contactStr
    .split('|')
    .map((p) => p.trim())
    .find(
      (p) =>
        p &&
        p !== name &&
        !p.includes('@') &&
        !/\d{5}/.test(p) &&
        !/linkedin|github|vercel|portfolio/i.test(p)
    );

  const textUrls = (contactStr.match(/https?:\/\/[^\s|)]+/gi) || []).map((u) =>
    u.replace(/[.,;]+$/, '')
  );
  const allUrls = Array.from(new Set([...extractedUrls, ...textUrls]));

  const links: Link[] = allUrls.map((url, idx) => {
    const kind: LinkKind = /linkedin/i.test(url)
      ? 'linkedin'
      : /github/i.test(url)
        ? 'github'
        : 'other';
    return {
      id: `imp-${Date.now()}-${idx}`,
      kind,
      label: kind === 'linkedin' ? 'LinkedIn' : kind === 'github' ? 'GitHub' : 'Portfolio',
      url,
    };
  });

  const cleaned: string[] = [];
  let inProjects = false;

  for (let i = 0; i < bodyLines.length; i++) {
    const line = bodyLines[i];
    if (!line) continue;

    // 1. Strip leaked page headers/footers anywhere inside the body
    if (name && line.toLowerCase().startsWith(name.toLowerCase())) continue;
    if (
      (line.includes('@') && line.includes('|')) ||
      (/\+91|\+\d{1,3}/.test(line) && /linkedin|github|portfolio/i.test(line)) ||
      /^page\s+\d+/i.test(line)
    ) {
      continue;
    }

    // 2. Section Headings
    if (isHeading(line)) {
      inProjects = /project/i.test(line);
      cleaned.push(line.replace(/:$/, '').toUpperCase());
      continue;
    }

    const prev = cleaned[cleaned.length - 1] || '';
    const prevStripped = stripMark(prev);
    const curStripped = stripMark(line);

    // 3. Re-join wrapped continuation lines:
    // - Starts with lowercase or "(" or "Stack:"
    // - Previous line ends with comma, slash, hyphen, or doesn't end with sentence punctuation
    const prevEndsSentence = /[.!?]$/.test(prevStripped);
    const isContinuation =
      prev &&
      !isHeading(prev) &&
      !isDated(prev) &&
      !isDated(line) &&
      (/^[a-z(]/.test(curStripped) ||
        /^Stack:/i.test(curStripped) ||
        /[,/(-]$/.test(prevStripped) ||
        (!prevEndsSentence && hasMark(prev) && hasMark(line) && curStripped.split(' ').length <= 12));

    if (isContinuation) {
      const sep = prevStripped.endsWith('-') ? '' : ' ';
      cleaned[cleaned.length - 1] = prev + sep + curStripped;
      continue;
    }

    // 4. In PROJECTS, format each project as a clean single-bullet entry (Title + description + Stack)
    if (inProjects) {
      cleaned.push(`${BULLET} ${curStripped}`);
    } else {
      cleaned.push(line);
    }
  }

  return {
    contact: {
      ...(name ? { name } : {}),
      ...(emailMatch ? { email: emailMatch[0] } : {}),
      ...(phoneMatch ? { cc: phoneMatch[1], phone: phoneMatch[2]!.trim() } : {}),
      ...(locPart ? { location: locPart } : {}),
      ...(links.length ? { links } : {}),
    },
    body: cleaned.join('\n').trim(),
  };
}

export async function importAndCleanResume(file: File) {
  const ext = file.name.split('.').pop()?.toLowerCase();

  if (ext === 'pdf') {
    // Load main library and matching worker from the exact same package in-process
    const pdfjs = await import('pdfjs-dist');
    const pdfjsWorker = await import('pdfjs-dist/build/pdf.worker.min.mjs');
    (globalThis as any).pdfjsWorker = pdfjsWorker;

    const { toLines, stripRunning, mergeLines } = await import('@root/lib/parse');
    const { normalizeText } = await import('@root/lib/resume');

    const pdf = await pdfjs.getDocument({
      data: await file.arrayBuffer(),
      useWorkerFetch: false,
    }).promise;

    const lines: any[] = [];
    const urls: string[] = [];

    for (let i = 1; i <= pdf.numPages; i++) {
      const pg = await pdf.getPage(i);
      lines.push(...toLines((await pg.getTextContent()).items as any[], i));
      for (const a of (await pg.getAnnotations()) as { subtype?: string; url?: string }[]) {
        if (a.subtype === 'Link' && a.url && !urls.includes(a.url)) urls.push(a.url);
      }
    }

    const extracted = normalizeText(
      mergeLines(
        stripRunning(lines, pdf.numPages).map((l) => ({ ...l, s: normalizeText(l.s) }))
      )
    );
    return cleanRawResumeText(extracted, urls);
  }

  const { text, urls } = await readFile(file);
  return cleanRawResumeText(text, urls);
}
