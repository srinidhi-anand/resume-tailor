// Runs after `next build`. Hashes every inline script Next emits so the CSP needs no 'unsafe-inline'.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const hashes = new Set();
for (const f of walk("out").filter((f) => f.endsWith(".html")))
  for (const m of readFileSync(f, "utf8").matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g))
    if (m[1].trim()) hashes.add(`'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`);
const csp = [
  "default-src 'none'",
  `script-src 'self' ${[...hashes].join(" ")}`,
  "style-src 'self'", "img-src 'self' data:", "font-src 'self'",
  "connect-src 'self' https://cloudflare-dns.com https://api.anthropic.com https://generativelanguage.googleapis.com https://api.groq.com https://api.openai.com https://openrouter.ai http://localhost:11434 http://127.0.0.1:11434",
  "worker-src 'self' blob:", "manifest-src 'self'",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join("; ");
writeFileSync("out/_headers", `/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin
  Cache-Control: no-store
/_next/static/*
  Cache-Control: public, max-age=31536000, immutable
`);
console.log(`CSP written with ${hashes.size} inline-script hashes`);
