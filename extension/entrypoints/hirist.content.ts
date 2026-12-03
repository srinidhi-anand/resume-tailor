import { applyWithTailoredFallback, attachBase64Pdf, waitFor } from '@root/lib/domHelper';

export default defineContentScript({
  matches: ['https://*.hirist.tech/*', 'https://*.hirist.com/*'],
  runAt: 'document_idle',
  main() {
    let lastUrl = '';

    function scanPage(force = false): boolean {
      const url = window.location.href;
      if (!force && url === lastUrl) return false;
      if (!window.location.pathname.includes('/j/')) return false;

      const jdEl = document.querySelector<HTMLElement>(
        '[class*="job-description"], [class*="jd-desc"], main'
      );
      const jdText = jdEl?.innerText?.trim() || '';
      if (jdText.length < 80) return false;

      lastUrl = url;
      const title = document.querySelector<HTMLElement>('h1')?.innerText?.trim() || 'Role';
      const company =
        document.querySelector<HTMLElement>('[class*="company"], a[href*="/c/"]')?.innerText?.trim() ||
        'Company';
      const jobId = window.location.pathname.split('-').pop() || url;

      chrome.runtime.sendMessage({
        type: 'JD_DETECTED',
        force,
        payload: { portal: 'hirist', jobId, url, title, company, jdText },
      });
      return true;
    }

    chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
      if (msg.type === 'SCAN_CURRENT_PAGE') {
        const found = scanPage(true);
        sendResponse({ ok: true, found });
        return;
      }
      if (msg.type !== 'APPLY_ON_HIRIST') return;
      (async () => {
        try {
          const clickApplyAndConfirm = async (): Promise<boolean> => {
            const applyBtn = Array.from(document.querySelectorAll<HTMLElement>('button, a')).find((b) =>
              /^apply(\s+now)?$/i.test((b.textContent || '').trim())
            );
            if (!applyBtn) throw new Error('Apply button not found on job page.');
            applyBtn.click();

            const submitBtn = await waitFor(
              () =>
                Array.from(document.querySelectorAll<HTMLElement>('button, a')).find((b) =>
                  /^(submit|save & apply|confirm)$/i.test((b.textContent || '').trim())
                ),
              2000
            );
            submitBtn?.click();

            const confirmed = await waitFor(() => {
              if (/applied successfully|application submitted|you have applied/i.test(document.body.innerText)) {
                return true;
              }
              const btnNow = Array.from(document.querySelectorAll('button, a, span')).find((el) =>
                /^applied$/i.test((el.textContent || '').trim())
              );
              return btnNow ? true : null;
            }, 6000);

            if (!confirmed) {
              throw new Error('Clicked Apply, but could not verify submission confirmation.');
            }
            return true;
          };

          const res = await applyWithTailoredFallback({
            portal: 'hirist', // 'hirist' or 'instahyre'
            base64Pdf: msg.payload.base64Pdf,
            fileName: msg.payload.fileName,
            autoSubmit: msg.payload.autoSubmit,
            revealUploadInput: async () => {
              const updateBtn = Array.from(document.querySelectorAll<HTMLElement>('button, a')).find((el) =>
                /(update resume|upload resume|change resume)/i.test(el.textContent || '')
              );
              updateBtn?.click();
              return waitFor(() => document.querySelector<HTMLInputElement>('input[type="file"]'), 2500);
            },
            submitDirect: clickApplyAndConfirm,
            submitViaProfile: clickApplyAndConfirm,
          });

          sendResponse(res);
        } catch (err: any) {
          sendResponse({ ok: false, error: err?.message || 'Apply failed on hirist' });
        }
      })();
      return true;
    });
  },
});
