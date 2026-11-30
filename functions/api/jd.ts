// Cloudflare Pages Function: reads ONE public job page the user pasted, returns plain text.
// Safety: same-origin only, https allowlist, manual redirects re-checked, 8s timeout, 1.5 MB cap, no cookies/logins.
const ALLOWED = ["linkedin.com", "naukri.com", "indeed.com", "foundit.in", "wellfound.com", "glassdoor.com"];
const okHost = (u: URL) => u.protocol === "https:" && !u.port && !u.username && ALLOWED.some((d) => u.hostname === d || u.hostname.endsWith("." + d));
const H = { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" };
const out = (o: object, status = 200) => new Response(JSON.stringify(o), { status, headers: H });
const fail = (reason: string, status = 200) => out({ ok: false, reason }, status);

const toText = (h: string) => h.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ")
  .replace(/<(br|\/p|\/li|\/div|\/h\d)[^>]*>/gi, "\n").replace(/<li[^>]*>/gi, "- ").replace(/<[^>]+>/g, " ")
  .replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

function findJob(html: string) {
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const stack: unknown[] = [JSON.parse(m[1])];
      while (stack.length) {
        const n = stack.pop();
        if (Array.isArray(n)) stack.push(...n);
        else if (n && typeof n === "object") {
          const o = n as Record<string, unknown>, t = o["@type"];
          if (t === "JobPosting" || (Array.isArray(t) && t.includes("JobPosting"))) {
            const org = o.hiringOrganization as { name?: string } | undefined;
            const text = toText(String(o.description ?? ""));
            if (text.length > 80) return { title: String(o.title ?? ""), company: String(org?.name ?? ""), text };
          }
          stack.push(...Object.values(o));
        }
      }
    } catch { /* skip malformed block */ }
  }
  return null;
}

export const onRequestPost = async ({ request }: { request: Request }) => {
  if (request.headers.get("origin") !== new URL(request.url).origin) return fail("Forbidden", 403);
  let target: URL;
  try { target = new URL(String(((await request.json()) as { url?: string }).url ?? "")); } catch { return fail("That isn't a valid link."); }
  let html = "";
  for (let hop = 0; hop < 4; hop++) {
    if (!okHost(target)) return fail("That site isn't supported. Paste the description instead.");
    const r = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "user-agent": "ResumeTailor/1.0 (user-requested)", accept: "text/html" } }).catch(() => null);
    if (!r) return fail("The site didn't respond. Paste the description instead.");
    const loc = r.headers.get("location");
    if (r.status >= 300 && r.status < 400 && loc) { try { target = new URL(loc, target); } catch { return fail("Bad redirect."); } continue; }
    if (!r.ok) return fail(`The site refused the request (${r.status}). Paste the description instead.`);
    html = (await r.text()).slice(0, 1_500_000);
    break;
  }
  const job = findJob(html);
  return job ? out({ ok: true, ...job }) : fail("No public job details on that page (it may need a login). Paste the description instead.");
};
