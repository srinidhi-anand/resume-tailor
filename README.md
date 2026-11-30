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
