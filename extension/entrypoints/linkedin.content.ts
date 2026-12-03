import { attachBase64Pdf, waitFor } from '@root/lib/domHelper';

export default defineContentScript({
  matches: ['https://*.linkedin.com/*'],

  runAt: 'document_idle',
   main() {
    let lastJobId = '';

    function scanPage(force = false): boolean {
      const currentId =
        new URL(window.location.href).searchParams.get('currentJobId') ||
        window.location.pathname.match(/\/jobs\/view\/(\d+)/)?.[1] ||
        '';
      if (!force && (!currentId || currentId === lastJobId)) return false;

      const title =
        document.querySelector<HTMLElement>('.job-details-jobs-unified-top-card__job-title, h1')
          ?.innerText?.trim() || 'Role';
      const company =
        document.querySelector<HTMLElement>('.job-details-jobs-unified-top-card__company-name')
          ?.innerText?.trim() || 'Company';
      const jdText =
        document
          .querySelector<HTMLElement>(
            '#job-details, .jobs-description__content, .jobs-box__html-content'
          )
          ?.innerText?.trim() || '';

      if (jdText.length < 80) return false;

      lastJobId = currentId || window.location.href;
      chrome.runtime.sendMessage({
        type: 'JD_DETECTED',
        force,
        payload: {
          portal: 'linkedin',
          jobId: `li-${lastJobId}`,
          url: window.location.href,
          title,
          company,
          jdText,
        },
      });
      return true;
    }

    chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
      if (msg.type === 'SCAN_CURRENT_PAGE') {
        const found = scanPage(true);
        sendResponse({ ok: true, found });
        return;
      }
      if (msg.type !== 'APPLY_ON_LINKEDIN') return;

      (async () => {
        try {
          const easyApplyBtn = document.querySelector<HTMLElement>(
            '.jobs-apply-button, button[aria-label*="Easy Apply"]'
          );
          if (!easyApplyBtn) {
            throw new Error('Easy Apply button not found (job may require external application).');
          }
          if (/external|company site/i.test(easyApplyBtn.innerText || '')) {
            throw new Error('This LinkedIn job uses an external application site—apply manually.');
          }

          easyApplyBtn.click();
          let attachedTailoredPdf = false;

          for (let step = 0; step < 8; step++) {
            await new Promise((r) => setTimeout(r, 900));

            const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
            if (fileInput && msg.payload.base64Pdf && !attachedTailoredPdf) {
              const ok = attachBase64Pdf(fileInput, msg.payload.base64Pdf, msg.payload.fileName);
              if (!ok) throw new Error('Failed to attach tailored PDF to LinkedIn modal.');
              await waitFor(
                () => document.body.innerText.includes(msg.payload.fileName.replace(/\.pdf$/i, '')),
                3500
              );
              attachedTailoredPdf = true;
            }

            if (!msg.payload.autoSubmit && attachedTailoredPdf) {
              sendResponse({
                ok: true,
                attachedTailoredPdf: true,
                verified: false,
              });
              return;
            }

            const submitBtn = document.querySelector<HTMLButtonElement>(
              'button[aria-label*="Submit application"]'
            );
            if (submitBtn) {
              if (msg.payload.autoSubmit) {
                submitBtn.click();
                const confirmed = await waitFor(
                  () =>
                    /application sent|your application was sent/i.test(document.body.innerText)
                      ? true
                      : null,
                  5000
                );
                if (!confirmed) {
                  throw new Error(
                    'Clicked Submit on LinkedIn, but could not confirm "Application sent".'
                  );
                }
              }
              sendResponse({ ok: true, attachedTailoredPdf, verified: true });
              return;
            }

            const nextBtn = document.querySelector<HTMLButtonElement>(
              'button[aria-label*="Continue to next step"], button[aria-label*="Review your application"]'
            );
            if (!nextBtn) {
              throw new Error(
                'LinkedIn Easy Apply paused—answer required screening questions manually.'
              );
            }
            nextBtn.click();
          }

          throw new Error('LinkedIn Easy Apply exceeded max steps—finish remaining fields manually.');
        } catch (err: any) {
          sendResponse({ ok: false, error: err?.message || 'LinkedIn apply failed' });
        }
      })();
      return true;
    });
  },
});
