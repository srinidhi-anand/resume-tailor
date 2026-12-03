// src/lib/domHelper.ts
export function attachBase64Pdf(
  input: HTMLInputElement,
  base64Pdf: string,
  fileName: string
): boolean {
  const binary = atob(base64Pdf);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

  const blob = new Blob([bytes], { type: 'application/pdf' });
  const file = new File([blob], fileName, { type: 'application/pdf' });

  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  input.dispatchEvent(new Event('input', { bubbles: true }));

  return input.files?.[0]?.name === fileName;
}

export async function waitFor<T>(
  fn: () => T | null | undefined,
  timeoutMs = 4000
): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = fn();
    if (res) return res;
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

/**
 * Common job-page apply flow:
 * 1. Checks if an inline <input type="file"> exists (either immediately or after clicking a reveal button).
 * 2. If found -> attaches tailored PDF directly and runs `submitDirect()`.
 * 3. If NOT found -> asks background.ts to sync the portal profile resume first, then runs `submitViaProfile()`.
 */
export async function applyWithTailoredFallback(opts: {
  portal: string;
  base64Pdf: string;
  fileName: string;
  autoSubmit: boolean;
  revealUploadInput?: () => Promise<HTMLInputElement | null>;
  submitDirect: () => Promise<boolean>;
  submitViaProfile: () => Promise<boolean>;
}): Promise<{
  ok: boolean;
  attachedTailoredPdf?: boolean;
  verified?: boolean;
  error?: string;
}> {
  const {
    portal,
    base64Pdf,
    fileName,
    autoSubmit,
    revealUploadInput,
    submitDirect,
    submitViaProfile,
  } = opts;

  // Step 1: Look for inline file input on the job page
  let fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!fileInput && revealUploadInput) {
    fileInput = await revealUploadInput();
  }

  // Branch A: Inline file input FOUND -> attach directly to job form
  if (fileInput && base64Pdf) {
    const attached = attachBase64Pdf(fileInput, base64Pdf, fileName);
    if (!attached) {
      return { ok: false, error: `Browser blocked attaching ${fileName} on ${portal}.` };
    }
    await waitFor(() => document.body.innerText.includes(fileName.replace(/\.pdf$/i, '')), 3500);

    if (!autoSubmit) {
      return { ok: true, attachedTailoredPdf: true, verified: false };
    }

    const verified = await submitDirect();
    return { ok: true, attachedTailoredPdf: true, verified };
  }

  // Branch B: No inline file input FOUND -> sync portal profile resume first, then apply
  const syncRes = await chrome.runtime.sendMessage({
    type: 'SYNC_PORTAL_PROFILE',
    portal,
    base64Pdf,
    fileName,
  });

  if (!syncRes?.ok) {
    return {
      ok: false,
      error:
        syncRes?.error ||
        `No inline file input on ${portal} and profile resume sync failed.`,
    };
  }

  if (!autoSubmit) {
    return { ok: true, attachedTailoredPdf: true, verified: false };
  }

  const verified = await submitViaProfile();
  return { ok: true, attachedTailoredPdf: true, verified };
}
