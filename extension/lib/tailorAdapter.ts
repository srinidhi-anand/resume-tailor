// extension/lib/tailorAdapter.ts
import { analyse, coverLetter, type Cfg } from '@root/lib/llm';
import {
  splitSections,
  splitBullets,
  checkRewrite,
  applyEdits,
  rankSkills,
  orderSections,
  joinSections,
  coverage,
  addSkills,
} from '@root/lib/verify';
import { normalizeText } from '@root/lib/resume';
import { buildPdf, fileBase, type TemplateId } from '@root/lib/export';
import type { Contact } from '@root/lib/contact';
import { cleanRawResumeText } from './resumeCleaner';

export interface BulletDiff {
  id: string;
  section: string;
  req?: string;
  before: string;
  after: string;
  accepted: boolean;
}

export interface TailoredPackage {
  baseBody: string;
  tailoredBody: string;
  coverLetterText: string;
  base64Pdf: string;
  fileName: string;
  matchPct: number;
  acceptedEditsCount: number;
  rejectedHallucinations: number;
  diffs: BulletDiff[];
  requirements: string[];
  missingSkills: string[];
}

export async function generateTailoredPackage(params: {
  cfg: Cfg;
  contact: Contact;
  baseResumeBody: string;
  templateId?: TemplateId;
  jdText: string;
  jobTitle: string;
  company: string;
  boostKeywords?: string[];
  confirmedSkills?: string[];
  existingCoverLetter?: string;
}): Promise<TailoredPackage> {
  const {
    cfg,
    contact,
    baseResumeBody,
    templateId = 'modern',
    jdText,
    jobTitle,
    company,
    boostKeywords = [],
    confirmedSkills = [],
    existingCoverLetter,
  } = params;

  const { body: cleanBody } = cleanRawResumeText(normalizeText(baseResumeBody));
  let sections = splitSections(cleanBody);
  if (confirmedSkills.length > 0) {
    sections = addSkills(sections, confirmedSkills);
  }
  const normalizedBaseBody = joinSections(sections);
  const bullets = splitBullets(sections);
  const fullResumeText = `${contact.name}\n${normalizedBaseBody}`;

  const effectiveJd =
    boostKeywords.length > 0
      ? `${jdText}\n\nPRIORITY KEYWORDS TO ALIGN TRUTHFULLY WHERE SUPPORTED BY RESUME: ${boostKeywords.join(', ')}`
      : jdText;

  // Only generate cover letter on initial scan; skip it when re-tailoring resume bullets
  const [analysis, letter] = await Promise.all([
    analyse(cfg, company, effectiveJd, bullets, fullResumeText),
    existingCoverLetter !== undefined
      ? Promise.resolve(existingCoverLetter)
      : coverLetter(cfg, company, jobTitle, jdText, fullResumeText, contact.name || 'Candidate'),
  ]);

  const diffs: BulletDiff[] = [];
  let rejectedHallucinations = 0;

  for (const rw of analysis.rewrites) {
    const checked = checkRewrite(bullets, rw, fullResumeText);
    if (!checked) continue;
    if (checked.bad.length === 0) {
      diffs.push({
        id: checked.b.id,
        section: checked.b.sec,
        req: rw.req,
        before: checked.b.t,
        after: rw.text,
        accepted: true,
      });
    } else {
      rejectedHallucinations++;
    }
  }

  const rebuilt = await rebuildFromAcceptedDiffs({
    baseBody: normalizedBaseBody,
    diffs,
    requirements: analysis.requirements,
    contact,
    templateId,
    company,
    jobTitle,
  });

  return {
    baseBody: normalizedBaseBody,
    tailoredBody: rebuilt.tailoredBody,
    coverLetterText: letter,
    base64Pdf: rebuilt.base64Pdf,
    fileName: rebuilt.fileName,
    matchPct: rebuilt.matchPct,
    acceptedEditsCount: diffs.filter((d) => d.accepted).length,
    rejectedHallucinations,
    diffs,
    requirements: analysis.requirements,
    missingSkills: rebuilt.missingSkills,
  };
}

export async function regenerateCoverLetterOnly(params: {
  cfg: Cfg;
  contact: Contact;
  tailoredBody: string;
  jdText: string;
  jobTitle: string;
  company: string;
}): Promise<string> {
  const { cfg, contact, tailoredBody, jdText, jobTitle, company } = params;
  const fullResumeText = `${contact.name}\n${tailoredBody}`;
  return coverLetter(cfg, company, jobTitle, jdText, fullResumeText, contact.name || 'Candidate');
}

export async function rebuildFromAcceptedDiffs(params: {
  baseBody: string;
  diffs: BulletDiff[];
  requirements: string[];
  contact: Contact;
  templateId: TemplateId;
  company: string;
  jobTitle: string;
}) {
  const { baseBody, diffs, requirements, contact, templateId, company, jobTitle } = params;
  const sections = splitSections(baseBody);
  const bullets = splitBullets(sections);

  const activeEdits = diffs
    .filter((d) => d.accepted)
    .map((d) => {
      const b = bullets.find((x) => x.id === d.id);
      return b ? { b, to: d.after } : null;
    })
    .filter((x): x is { b: (typeof bullets)[number]; to: string } => x !== null);

  const editedSections = applyEdits(sections, activeEdits);
  const rankedSections = orderSections(rankSkills(editedSections, requirements));
  const tailoredBody = joinSections(rankedSections);
  const { pct: matchPct, miss: missingSkills } = coverage(tailoredBody, requirements);

  const pdfBlob = await buildPdf(contact, tailoredBody, templateId);
  const pdfBytes = new Uint8Array(await pdfBlob.arrayBuffer());
  const base64Pdf = uint8ToBase64(pdfBytes);
  const fileName = `${fileBase(contact.name || 'Candidate', company, jobTitle)}.pdf`;

  return { tailoredBody, base64Pdf, fileName, matchPct, missingSkills };
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}
