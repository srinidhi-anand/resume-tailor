// extension/entrypoints/background.ts
import { generateTailoredPackage, regenerateCoverLetterOnly } from '../lib/tailorAdapter';
import type { Cfg } from '@root/lib/llm';
import type { Contact } from '@root/lib/contact';
import type { TemplateId } from '@root/lib/export';
import { extractJobInPage, type ScanResult } from '../lib/jdExtract';

const WORKER_ORIGIN = 'https://tailor-resume-30a.pages.dev';

interface LocalStorageState {
  mode?: 'review' | 'autopilot';
  minMatchPct?: number;
  appliedIds?: string[];
  cfg?: Cfg;
  contact?: Contact;
  baseResume?: string;
  templateId?: TemplateId;
  tracker?: Array<{
    jobId: string;
    portal: string;
    title: string;
    company: string;
    route: string;
    matchPct?: number;
    appliedAt: string;
  }>;
}

export default defineBackground(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  let currentScanToken = 0;

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'JD_DETECTED') {
      handleIncomingJD(msg.payload, sender.tab?.id, Boolean(msg.force))
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    if (msg.type === 'SCAN_ACTIVE_TAB') {
      scanActiveTab(Boolean(msg.acceptLowConfidence))
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'Scan failed' }));
      return true;
    }
    if (msg.type === 'CANCEL_SCAN') {
      currentScanToken++;
      sendResponse({ ok: true });
    }
    // Inside chrome.runtime.onMessage.addListener in background.ts:
    if (msg.type === 'SYNC_PORTAL_PROFILE') {
      syncPortalProfileResume(msg.portal, msg.base64Pdf, msg.fileName)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (msg.type === 'TAILOR_BY_URL') {
      handleUrlTailor(msg.url)
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    if (msg.type === 'RETAILOR_DRAFT') {
      handleIncomingJD(
        msg.payload,
        msg.payload.tabId,
        true,
        msg.boostKeywords || [],
        msg.confirmedSkills || [],
        true // keep existing cover letter during resume re-tailor
      )
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    if (msg.type === 'REWRITE_COVER_LETTER') {
      handleCoverLetterRewrite(msg.payload)
        .then((letter) => sendResponse({ ok: true, coverLetter: letter }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    if (msg.type === 'DISPATCH_APPLICATION') {
      dispatchApplication(msg.payload)
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err.message || 'Apply failed' }));
      return true;
    }
  });

  async function scanActiveTab(acceptLowConfidence: boolean) {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id || !tab.url || !/^https?:/i.test(tab.url)) {
      return { ok: false, error: 'Open a job page in a normal browser tab first.' };
    }
    let result: ScanResult | undefined;
    try {
      const [inj] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: extractJobInPage,
        args: [{ waitMs: 6000 }],
      });
      result = inj?.result as ScanResult | undefined;
    } catch {
      return {
        ok: false,
        error: 'Chrome blocked reading this tab. Click the extension icon while this tab is open, then Scan again.',
      };
    }
    if (!result) return { ok: false, error: 'No answer from the page. Reload it and scan again.' };
    if (!result.ok) return { ok: false, error: result.reason };

    const job = result.job;
    if (job.confidence === 'low' && !acceptLowConfidence) {
      return { ok: false, needsConfirm: true, preview: job.jdText.slice(0, 280), title: job.title };
    }
    handleIncomingJD({ ...job, tabId: tab.id }, tab.id, true).catch(() => {});
    return { ok: true, title: job.title, company: job.company, confidence: job.confidence, source: job.source };
  }

  async function handleCoverLetterRewrite(draft: any): Promise<string> {
    const { cfg, contact, baseResume } = (await chrome.storage.local.get([
      'cfg',
      'contact',
      'baseResume',
    ])) as LocalStorageState;

    if (!cfg || !contact?.name) {
      throw new Error('Complete your API key and Contact info in Settings first.');
    }

    const letter = await regenerateCoverLetterOnly({
      cfg,
      contact,
      tailoredBody: draft.tailoredBody || baseResume || '',
      jdText: draft.jdText,
      jobTitle: draft.title,
      company: draft.company,
    });

    const { currentDraft } = await chrome.storage.session.get(['currentDraft']);
    if (currentDraft) {
      await chrome.storage.session.set({
        currentDraft: { ...currentDraft, coverLetter: letter },
      });
    }
    return letter;
  }

  async function handleUrlTailor(targetUrl: string) {
    const res = await fetch(targetUrl);
    const html = await res.text();
    const docText = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (docText.length < 120) {
      throw new Error('Could not extract JD from URL (login required). Open tab & click Re-scan.');
    }

    const portal = targetUrl.includes('naukri')
      ? 'naukri'
      : targetUrl.includes('hirist')
        ? 'hirist'
        : targetUrl.includes('instahyre')
          ? 'instahyre'
          : targetUrl.includes('linkedin')
            ? 'linkedin'
            : 'himalayas';

    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await handleIncomingJD(
      {
        portal,
        jobId: `url-${btoa(targetUrl).slice(0, 16)}`,
        url: targetUrl,
        title: 'Target Role',
        company: new URL(targetUrl).hostname.replace('www.', ''),
        jdText: docText,
      },
      activeTab?.id,
      true
    );
    return { ok: true };
  }

  async function syncPortalProfileResume(
    portal: string,
    base64Pdf: string,
    fileName: string
  ): Promise<boolean> {
    const profileUrls: Record<string, string> = {
      naukri: 'https://naukri.com',
      hirist: 'https://hirist.tech',
      instahyre: 'https://instahyre.com',
      indeed: 'https://indeed.com',
      himalayas: 'https://himalayas.app',
    };

    const profileUrl = profileUrls[portal];
    if (!profileUrl) {
      throw new Error(`No inline upload box found on ${portal}, and automatic profile sync is not supported for this site.`);
    }

    const tab = await chrome.tabs.create({ url: profileUrl, active: false });
    if (!tab.id) throw new Error(`Could not open ${portal} profile tab.`);

    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          chrome.tabs.onUpdated.removeListener(listener);
          reject(new Error(`Timed out loading ${portal} profile page (check login).`));
        }, 15000);

        const listener = (tabId: number, info: { status?: string }) => {
          if (tabId === tab.id && info.status === 'complete') {
            clearTimeout(timeout);
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
          }
        };
        chrome.tabs.onUpdated.addListener(listener);
      });

      const injectionResults = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [base64Pdf, fileName],
        func: async (b64: string, name: string) => {
          const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
          const baseName = name.replace(/\.pdf$/i, '');

          let input: HTMLInputElement | null = null;
          for (let i = 0; i < 12; i++) {
            input = document.querySelector<HTMLInputElement>(
              'input[type="file"][accept*="pdf"], input[type="file"]#attachCV, input[type="file"]'
            );
            if (input) break;

            const trigger = Array.from(document.querySelectorAll<HTMLElement>('button, a, span, div')).find(
              (el) => /^(update|upload|replace|change)\s+resume$/i.test((el.textContent || '').trim())
            );
            trigger?.click();
            await sleep(500);
          }

          if (!input) {
            return { ok: false, error: 'Resume upload input not found on profile page (ensure you are logged in).' };
          }

          const binary = atob(b64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          const file = new File([new Blob([bytes], { type: 'application/pdf' })], name, {
            type: 'application/pdf',
          });

          const dt = new DataTransfer();
          dt.items.add(file);
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          input.dispatchEvent(new Event('input', { bubbles: true }));

          for (let i = 0; i < 16; i++) {
            await sleep(500);
            if (document.body.innerText.includes(baseName)) {
              return { ok: true };
            }
          }

          return { ok: false, error: `Uploaded ${name}, but profile page did not confirm the update.` };
        },
      });

      const result = injectionResults[0]?.result;
      if (!result?.ok) {
        throw new Error(result?.error || `Failed to sync resume on ${portal} profile.`);
      }
      return true;
    } finally {
      await chrome.tabs.remove(tab.id).catch(() => { });
    }
  }


  async function handleIncomingJD(
    job: any,
    tabId?: number,
    force = false,
    boostKeywords: string[] = [],
    confirmedSkills: string[] = [],
    preserveCoverLetter = false
  ) {
    const {
      mode = 'review',
      minMatchPct = 60,
      appliedIds = [],
      cfg,
      contact,
      baseResume,
      templateId = 'modern',
    } = (await chrome.storage.local.get([
      'mode',
      'minMatchPct',
      'appliedIds',
      'cfg',
      'contact',
      'baseResume',
      'templateId',
    ])) as LocalStorageState;

    const myToken = ++currentScanToken;

    if (!force && appliedIds.includes(job.jobId)) return;
    if (!cfg || !baseResume || !contact?.name) {
      const errMsg = 'Complete your API key, Contact info, and Master Resume in Settings first.';
      chrome.runtime.sendMessage({ type: 'DRAFT_ERROR', error: errMsg }).catch(() => { });
      throw new Error(errMsg);
    }

    try {
      const fullJdText = (job.jdText || '').trim();
      const emailMatch = fullJdText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
      const route = emailMatch ? 'direct_email' : 'portal_form';

      const pkg = await generateTailoredPackage({
        cfg,
        contact,
        baseResumeBody: baseResume,
        templateId,
        jdText: fullJdText,
        jobTitle: job.title,
        company: job.company,
        boostKeywords,
        confirmedSkills,
        existingCoverLetter: preserveCoverLetter ? job.coverLetter : undefined,
      });

      if (myToken !== currentScanToken) return;

      const draft = {
        ...job,
        route,
        recipientEmail: emailMatch?.[0] || null,
        coverLetter: pkg.coverLetterText,
        tailoredBody: pkg.tailoredBody,
        jdText: fullJdText,
        baseBody: pkg.baseBody,
        requirements: pkg.requirements,
        base64Pdf: pkg.base64Pdf,
        fileName: pkg.fileName,
        matchPct: pkg.matchPct,
        acceptedEditsCount: pkg.acceptedEditsCount,
        rejectedHallucinations: pkg.rejectedHallucinations,
        diffs: pkg.diffs,
        missingSkills: pkg.missingSkills,
        tabId,
      };

      await chrome.storage.session.set({ currentDraft: draft });
      chrome.runtime.sendMessage({ type: 'DRAFT_READY', payload: draft }).catch(() => { });

      // Assisted flow only: the person always reviews and presses the final button.
    } catch (err: any) {
      chrome.runtime
        .sendMessage({ type: 'DRAFT_ERROR', error: err.message || 'Tailoring failed' })
        .catch(() => { });
      throw err;
    }
  }

  async function dispatchApplication({ draft, autoSubmit }: any) {
    let attachedTailoredPdf = false;
    let verified = false;
    if (draft.route === 'direct_email' && draft.recipientEmail) {
      const { cfg, contact } = (await chrome.storage.local.get(['cfg', 'contact'])) as LocalStorageState;
      if (!cfg?.key || !contact?.email) throw new Error('Add your token and email in Settings first.');
      const res = await fetch(`${WORKER_ORIGIN}/api/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}` },
        body: JSON.stringify({
          to: draft.recipientEmail,
          replyTo: contact.email,
          name: contact.name,
          subject: `Application for ${draft.title} - ${draft.company}`,
          message: draft.coverLetter,
          filename: draft.fileName,
          pdf: draft.base64Pdf,
        }),
      });
      if (res.status === 501) throw new Error('Email sending is not set up on the server. Download the PDF and email it yourself.');
      if (!res.ok) throw new Error(`Email send failed (HTTP ${res.status})`);
      attachedTailoredPdf = true;
      verified = true;
    } else {
      const actionMap: Record<string, { action: string; script: string }> = {
        hirist: { action: 'APPLY_ON_HIRIST', script: 'content-scripts/hirist.js' },
        instahyre: { action: 'APPLY_ON_INSTAHYRE', script: 'content-scripts/instahyre.js' },
        naukri: { action: 'APPLY_ON_NAUKRI', script: 'content-scripts/naukri.js' },
        linkedin: { action: 'APPLY_ON_LINKEDIN', script: 'content-scripts/linkedin.js' },
        himalayas: { action: 'APPLY_ON_HIMALAYAS', script: 'content-scripts/himalayas.js' },
      };

      const target = actionMap[draft.portal];
      if (!target) throw new Error(`Unsupported portal: ${draft.portal}`);

      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const targetTabId = activeTab?.id ?? draft.tabId;
      if (!targetTabId) throw new Error('No active job tab found. Open the job page first.');

      const payload = {
        base64Pdf: draft.base64Pdf,
        fileName: draft.fileName,
        autoSubmit,
      };

      let tabRes: any;
      try {
        tabRes = await chrome.tabs.sendMessage(targetTabId, { type: target.action, payload });
      } catch {
        await chrome.scripting.executeScript({
          target: { tabId: targetTabId },
          files: [target.script],
        });
        await new Promise((r) => setTimeout(r, 300));
        tabRes = await chrome.tabs.sendMessage(targetTabId, { type: target.action, payload });
      }

      if (tabRes && !tabRes.ok) {
        throw new Error(tabRes.error || `Submission failed on ${draft.portal}`);
      }

      attachedTailoredPdf = Boolean(tabRes?.attachedTailoredPdf);
      verified = Boolean(tabRes?.verified);
    }

    const { appliedIds = [], tracker = [] } = (await chrome.storage.local.get([
      'appliedIds',
      'tracker',
    ])) as LocalStorageState;

    await chrome.storage.local.set({
      appliedIds: [...appliedIds, draft.jobId],
      tracker: [
        {
          jobId: draft.jobId,
          portal: draft.portal,
          title: draft.title,
          company: draft.company,
          route: draft.route,
          matchPct: draft.matchPct,
          attachedTailoredPdf,
          appliedAt: new Date().toISOString(),
        },
        ...tracker,
      ],
    });

    await chrome.storage.session.remove('currentDraft');
    return { ok: true, attachedTailoredPdf, verified };
  }
});
