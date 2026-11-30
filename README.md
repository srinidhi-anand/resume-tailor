# Resume Tailor

Static Next.js + TypeScript app. Tailors a resume to a job description using only facts already in the resume.
Every AI edit must quote its source text, and code blocks any new number, tool or name until the user confirms it.

## Run locally
    npm install
    npm run dev                       # http://localhost:3000
    npm run build && npx wrangler pages dev out   # production build with the /api/jd function and headers

## Deploy (GitHub -> Actions -> Cloudflare Pages, free tier)
1. Push this folder to a new GitHub repo (main or master, both work). Commit package-lock.json.
2. Cloudflare: `npx wrangler login`, then `npx wrangler pages project create resume-tailor --production-branch=main` (use master here if that is your branch).
3. Create an API token with "Cloudflare Pages: Edit" only. Copy your Account ID.
4. GitHub repo > Settings > Secrets and variables > Actions: add CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.
5. Push to main. Actions runs typecheck + build + deploy. Site: https://resume-tailor.pages.dev
6. Cloudflare dashboard: add a rate-limit rule for /api/jd (e.g. 10 requests/min/IP). Turn on 2FA everywhere and protect main.

## AI providers
Anthropic, Gemini, Groq, OpenAI, OpenRouter, or Ollama (local). Keys live in memory only.
Ollama: `OLLAMA_ORIGINS=https://resume-tailor.pages.dev ollama serve` (Safari blocks localhost from https sites; use Chrome or Firefox).
Adding another provider host: add it to connect-src in scripts/csp.mjs and a branch in src/lib/llm.ts.

## Security notes
- No storage, no cookies, no analytics, no runtime CDN. Dependencies are pinned; Dependabot is enabled.
- scripts/csp.mjs writes out/_headers with a CSP that allows no inline script except hashed ones.
- The job-link function only fetches allowlisted job sites, re-checks redirects, and never uses logins.

## Templates and sharing
Classic, Modern and Compact templates (single-column, ATS-safe) apply to the PDF, Word file and live preview.
Files are named like Priya_Sharma_Resume_Acme_Data_Analyst.pdf from the resume name, company and role.
On phones, Share/WhatsApp/Email open the system share sheet with the file attached. On desktop the PDF downloads and a pre-filled WhatsApp or email draft opens; browsers can't attach files automatically.

## Contact, links and verification
Name, location, email, mobile and links are read from the resume header (and the PDF's own link annotations) into a form. They are checked before any export:
- Email: format, common typos (gmial.com), and a mail-server lookup over DNS-over-HTTPS (cloudflare-dns.com is allowed in connect-src).
- Mobile: country code and length/format rules (India: 10 digits starting 6-9). Proving you own a number needs an SMS service, which this static site doesn't have.
- Links: LinkedIn, GitHub, portfolio, Drive/Notion/Dropbox and social sites are checked by domain and path. Only http(s) links are allowed. They become clickable in the PDF, Word file and preview.

## Review and email
Each suggested edit can be Accepted or Skipped, or use "Accept all verified edits". Exporting with edits still undecided asks for confirmation.
"Send" emails the PDF directly through `functions/api/send.ts` (Resend). Add `RESEND_API_KEY` and `MAIL_FROM` (an address on a domain verified in Resend) under Cloudflare Pages > Settings > Variables, and a rate-limit rule for /api/send.
Without them, Send saves the PDF and opens your mail app.

## Layout
`src/lib/resume.ts` decides what each line is (heading, company, role + date, bullet, text). The PDF reader (`parse.ts`) rebuilds paragraphs and bullets from line geometry; the preview, PDF and Word export all render from the same rows, with justified text and real bullets.

## Cover letter and application tracker
The cover letter is written from the resume's facts only; anything not in the resume is flagged. The tracker keeps a list of applications in memory, with CSV export; "Remember" stores it in this browser only (off by default).

## Staying on free tiers
Hosting: Cloudflare Pages free. AI: bring your own key; Gemini and Groq have free tiers and Ollama is free and local. Email: Resend's free plan (about 100 emails/day) via /api/send, optional; without it the mail app opens. Nothing in the app needs a paid service.
