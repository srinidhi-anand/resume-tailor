import { applyWithTailoredFallback, attachBase64Pdf, waitFor } from "@root/lib/domHelper";

// extension/entrypoints/instahyre.content.ts
export default defineContentScript({
  matches: ['https://*.instahyre.com/*'],
  runAt: 'document_idle',

  main() {
    let lastSignature = '';

    function scanPage(force = false): boolean {
      const titleEl = document.querySelector<HTMLElement>('.employer-job-name, .job-title, h1');
      const companyEl = document.querySelector<HTMLElement>('.employer-name, .company-name');
      const jdContainer =
        document.querySelector<HTMLElement>('#job-description, .job-description, main') ||
        document.body;
      const jdText = jdContainer.innerText.trim();

      if (!titleEl || jdText.length < 80) return false;

      const title = titleEl.innerText.trim() || 'Unknown Role';
      const company = companyEl?.innerText?.trim() || 'Unknown Company';
      const sig = `${company}-${title}`;

      if (!force && sig === lastSignature) return false;
      lastSignature = sig;

      const jobId = `instahyre-${company}-${title}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');

      chrome.runtime.sendMessage({
        type: 'JD_DETECTED',
        force,
        payload: {
          portal: 'instahyre',
          jobId,
          url: window.location.href,
          title,
          company,
          jdText,
        },
      });
      return true;
    }


    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg.type === 'SCAN_CURRENT_PAGE') {
        const found = scanPage(true);
        sendResponse({ ok: true, found });
        return;
      }
      if (msg.type === 'APPLY_ON_INSTAHYRE') {
        (async () => {
          try {
            const already = Array.from(document.querySelectorAll('button, a, span')).find((el) =>
              /^applied$/i.test((el.textContent || '').trim())
            );
            if (already) {
              sendResponse({ ok: false, error: 'Already applied to this job on Instahyre.' });
              return;
            }

            const clickApplyAndConfirm = async (): Promise<boolean> => {
              const applyBtn = Array.from(document.querySelectorAll<HTMLElement>('button, a')).find(
                (b) => /^apply$/i.test((b.textContent || '').trim())
              );
              if (!applyBtn) throw new Error('Apply button not found on Instahyre.');
              applyBtn.click();

              const confirmed = await waitFor(() => {
                if (/applied|application submitted/i.test(document.body.innerText)) return true;
                return null;
              }, 5000);

              if (!confirmed) {
                throw new Error('Clicked Apply on Instahyre, but could not verify confirmation.');
              }
              return true;
            };

            const res = await applyWithTailoredFallback({
              portal: 'instahyre',
              base64Pdf: msg.payload.base64Pdf,
              fileName: msg.payload.fileName,
              autoSubmit: msg.payload.autoSubmit,
              revealUploadInput: async () => {
                const updateResumeBtn = Array.from(
                  document.querySelectorAll<HTMLElement>('button, a')
                ).find((el) =>
                  /(update resume|upload resume|change resume)/i.test(el.textContent || '')
                );
                updateResumeBtn?.click();
                return waitFor(
                  () => document.querySelector<HTMLInputElement>('input[type="file"]'),
                  2500
                );
              },
              submitDirect: clickApplyAndConfirm,
              submitViaProfile: clickApplyAndConfirm,
            });

            sendResponse(res);
          } catch (err: any) {
            sendResponse({ ok: false, error: err?.message || 'Instahyre apply failed' });
          }
        })();
        return true;
      }
    });
  },
});
