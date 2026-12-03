// extension/lib/jdExtract.ts
// Runs INSIDE the job page via chrome.scripting.executeScript({ func }). It must stay fully self-contained:
// no imports, no outside variables, every helper declared inside the function.
export type ScanJob = {
  portal: string; jobId: string; url: string; title: string; company: string; jdText: string;
  confidence: 'high' | 'medium' | 'low'; source: string;
};
export type ScanResult =
  | { ok: true; job: ScanJob }
  | { ok: false; reason: string; diag: { url: string; chars: number; candidates: string[] } };

export async function extractJobInPage(opts: { waitMs: number }): Promise<ScanResult> {
  const KEYWORDS = /responsibilit|requirement|qualification|experience|skills?\b|years?\b|you will|what you|about (the )?(role|job|us)|benefits|preferred|must have|nice to have|key roles|job description/gi;
  const NOISE = /(^|\n)\s*(apply( now)?|save|share|report( this)? job|similar jobs|login|sign in|register)\s*(?=\n|$)/gi;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const clean = (t: string) =>
    t.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(NOISE, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 15000);
  const hits = (t: string) => (t.match(KEYWORDS) || []).length;
  const htmlToText = (html: string) => {
    const withBreaks = html.replace(/<(br|\/p|\/li|\/div|\/h\d|\/tr)[^>]*>/gi, '\n').replace(/<li[^>]*>/gi, '- ');
    const doc = new DOMParser().parseFromString(withBreaks, 'text/html'); // inert: scripts and handlers never run
    return doc.body.textContent || '';
  };

  const host = location.hostname.replace(/^www\./, '');
  const portal = /naukri/.test(host) ? 'naukri' : /hirist/.test(host) ? 'hirist' : /instahyre/.test(host) ? 'instahyre'
    : /linkedin/.test(host) ? 'linkedin' : /himalayas/.test(host) ? 'himalayas' : 'external';

  type Cand = { text: string; source: string; base: number };
  const gather = (): { cands: Cand[]; ld: { title?: string; company?: string } } => {
    const cands: Cand[] = [];
    const ld: { title?: string; company?: string } = {};

    const sel = (window.getSelection?.()?.toString() || '').trim();
    if (sel.length >= 200) cands.push({ text: sel, source: 'your selection', base: 100 });

    for (const s of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
      try {
        const stack: unknown[] = [JSON.parse(s.textContent || 'null')];
        while (stack.length) {
          const n = stack.pop();
          if (Array.isArray(n)) stack.push(...n);
          else if (n && typeof n === 'object') {
            const o = n as Record<string, any>;
            const t = o['@type'];
            if (t === 'JobPosting' || (Array.isArray(t) && t.includes('JobPosting'))) {
              const text = htmlToText(String(o.description ?? ''));
              ld.title = String(o.title ?? '') || undefined;
              ld.company = String(o.hiringOrganization?.name ?? '') || undefined;
              if (text.length > 150) cands.push({ text, source: 'structured job data', base: 60 });
            }
            stack.push(...Object.values(o));
          }
        }
      } catch { /* ignore malformed block */ }
    }

    const SELECTORS = [
      '#job-details', '.jobs-description__content', '.jobs-box__html-content', // linkedin
      '[class*="JDC"]', '[class*="job-desc" i]', '[class*="jobDesc" i]', '[class*="dang-inner-html"]', // naukri, generic
      '#job-description', '[id*="job-desc" i]', '[class*="jd-desc" i]', '[class*="description" i]',
      '[data-testid*="description" i]', 'article', '[role="main"]', 'main',
    ];
    for (const q of SELECTORS) {
      for (const el of Array.from(document.querySelectorAll<HTMLElement>(q)).slice(0, 6)) {
        const text = el.innerText || '';
        if (text.length >= 200) cands.push({ text, source: q, base: 30 });
      }
    }

    // Heuristic: score readable blocks by job-like keywords, penalise navigation/link-heavy and page-sized blocks.
    const bodyLen = (document.body.innerText || '').length || 1;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('main *, article *, section, div')).slice(0, 1500)) {
      const tc = el.textContent?.length || 0;
      if (tc < 300 || tc > 25000 || tc > bodyLen * 0.85) continue;
      if (el.closest('nav, header, footer, aside, [role="navigation"], [role="banner"]')) continue;
      const text = el.innerText || '';
      if (text.length < 300) continue;
      const links = Array.from(el.querySelectorAll('a')).reduce((n, a) => n + (a.textContent?.length || 0), 0);
      if (links / text.length > 0.4) continue;
      const k = hits(text);
      if (k >= 2) cands.push({ text, source: 'detected block', base: 10 + Math.min(k, 12) });
    }
    return { cands, ld };
  };

  const score = (c: Cand) => c.base + Math.min(hits(c.text), 15) * 3 - Math.max(0, c.text.length - 9000) / 400;
  const pick = (cands: Cand[]) => cands.slice().sort((a, b) => score(b) - score(a))[0];

  // Single-page apps render late: poll until a good candidate appears and stops changing.
  const start = Date.now();
  let best: Cand | undefined, last = '', stable = 0, ldInfo: { title?: string; company?: string } = {}, all: Cand[] = [];
  while (Date.now() - start <= opts.waitMs) {
    const g = gather();
    all = g.cands; ldInfo = g.ld;
    best = pick(g.cands);
    const sig = best ? `${best.source}:${best.text.length}` : '';
    if (best && best.text.length >= 200 && hits(best.text) >= 2) { stable = sig === last ? stable + 1 : 0; if (stable >= 1) break; }
    last = sig;
    await sleep(500);
  }

  const diag = { url: location.href, chars: (document.body.innerText || '').length, candidates: all.slice(0, 6).map((c) => `${c.source}:${c.text.length}`) };
  if (!best) {
    const body = clean(document.body.innerText || '');
    if (body.length < 300) return { ok: false, reason: 'This page has no readable job text yet. Wait for it to load, or select the job text and scan again.', diag };
    best = { text: body, source: 'whole page', base: 0 };
  }

  const text = clean(best.text);
  const k = hits(text);
  const confidence: 'high' | 'medium' | 'low' = best.source === 'your selection' || (k >= 5 && text.length >= 400) ? 'high' : k >= 2 ? 'medium' : 'low';

  const h1 = document.querySelector<HTMLElement>('h1')?.innerText?.trim();
  const ogTitle = document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content?.trim();
  const docTitle = (ogTitle || document.title || '').trim();
  const title = (ldInfo.title || h1 || docTitle.split(/\s[|\-–·]\s/)[0] || 'Role').slice(0, 140);
  const atMatch = docTitle.match(/\bat\s+(.+?)(?:\s[|\-–·]\s|$)/i);
  const companyEl = document.querySelector<HTMLElement>('[class*="company" i] a, a[href*="/company/"], a[href*="/c/"], [class*="comp-name" i], [class*="employer-name" i]');
  const company = (ldInfo.company || companyEl?.innerText?.trim() || atMatch?.[1] || 'Company').slice(0, 100);

  const u = new URL(location.href);
  const id =
    u.searchParams.get('currentJobId') || u.pathname.match(/\/jobs\/view\/(\d+)/)?.[1] ||
    u.pathname.match(/(\d{5,})\/?$/)?.[1] || u.pathname.replace(/\W+/g, '-');
  return { ok: true, job: { portal, jobId: `${portal}-${id}`, url: location.href, title, company, jdText: text, confidence, source: best.source } };
}
