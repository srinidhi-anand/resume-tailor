// Cloudflare Pages Function: LLM proxy. The OpenRouter key lives ONLY here (Pages > Settings > Variables and Secrets).
// Secrets/vars: APP_TOKEN (shared bearer token), OPENROUTER_API_KEY, OR_MODELS (optional, comma list, tried in order).
// Safety: bearer token (constant-time compare), only extension/same-origin callers, size caps, no cookies, no logging of content.
// Add a Cloudflare rate-limiting rule for /api/tailor (e.g. 30 requests / minute per IP).
type KV = { get(k: string): Promise<string | null>; put(k: string, v: string, o?: { expirationTtl: number }): Promise<void> };
// RATE_LIMIT is an optional KV binding (Pages > Settings > Functions > KV namespace bindings). Free KV allows ~1,000 writes/day.
type Env = { APP_TOKEN?: string; OPENROUTER_API_KEY?: string; OR_MODELS?: string; RATE_LIMIT?: KV };

// Approximate per-IP limiter (KV is eventually consistent): abuse protection, not a hard guarantee.
async function overLimit(kv: KV | undefined, ip: string, max = 20): Promise<boolean> {
  if (!kv) return false;
  const key = `rl:${ip}:${Math.floor(Date.now() / 60_000)}`;
  const n = Number((await kv.get(key).catch(() => null)) ?? 0);
  if (n >= max) return true;
  await kv.put(key, String(n + 1), { expirationTtl: 120 }).catch(() => {});
  return false;
}
const H = { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" };
const out = (o: object, status = 200) => new Response(JSON.stringify(o), { status, headers: H });

function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

const parseJson = (raw: string): boolean => {
  try { JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)); return true; } catch { return false; }
};

export const onRequestPost = async ({ request, env }: { request: Request; env: Env }) => {
  if (!env.APP_TOKEN || !env.OPENROUTER_API_KEY) return out({ ok: false, reason: "not_configured" }, 501);
  const origin = request.headers.get("origin") ?? "";
  if (origin && !origin.startsWith("chrome-extension://") && origin !== new URL(request.url).origin) return out({ ok: false, reason: "Forbidden" }, 403);
  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token || !safeEqual(token, env.APP_TOKEN)) return out({ ok: false, reason: "Unauthorized" }, 401);
  if (await overLimit(env.RATE_LIMIT, request.headers.get("cf-connecting-ip") ?? "unknown")) return out({ ok: false, reason: "Too many requests. Wait a minute and try again." }, 429);

  let d: { system?: unknown; user?: unknown; max?: unknown };
  try { d = (await request.json()) as typeof d; } catch { return out({ ok: false, reason: "Bad request." }, 400); }
  const system = String(d.system ?? ""), user = String(d.user ?? "");
  if (!system || !user || system.length > 12_000 || user.length > 120_000) return out({ ok: false, reason: "Request too large or empty." }, 400);
  const max = Math.min(Math.max(Number(d.max) || 2000, 200), 4000);

  const models = (env.OR_MODELS ?? "nvidia/nemotron-3-ultra-550b-a55b:free").split(",").map((m) => m.trim()).filter(Boolean).slice(0, 3);
  const deadline = Date.now() + 80_000;
  let lastErr = "No model answered.";

  for (const model of models) {
    // strict = only endpoints that honour JSON mode; loose = fallback when a model has no such endpoint
    for (const strict of [true, false]) {
      const left = deadline - Date.now();
      if (left < 5000) return out({ ok: false, reason: lastErr }, 504);
      const body: Record<string, unknown> = {
        model, temperature: 0, max_tokens: max,
        messages: [{ role: "system", content: system }, { role: "user", content: user + "\n\nRespond with a JSON object only." }],
        ...(strict ? { response_format: { type: "json_object" }, provider: { require_parameters: true } } : {}),
      };
      const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST", signal: AbortSignal.timeout(Math.min(left, 45_000)),
        headers: { authorization: `Bearer ${env.OPENROUTER_API_KEY}`, "content-type": "application/json", "x-title": "TailorApply" },
        body: JSON.stringify(body),
      }).catch(() => null);
      if (!r) { lastErr = `${model} timed out.`; break; }
      if (r.status === 401 || r.status === 402) return out({ ok: false, reason: "OpenRouter rejected the key or credit (check the key on the server)." }, 502);
      if (r.status === 429) { lastErr = `${model} is rate-limited.`; break; }
      if (!r.ok) { lastErr = `${model} returned ${r.status}.`; continue; } // try loose mode, then next model
      const j = (await r.json().catch(() => ({}))) as { choices?: { message?: { content?: string } }[] };
      const text = j.choices?.[0]?.message?.content ?? "";
      if (text.trim() && parseJson(text)) return out({ ok: true, text, model });
      lastErr = `${model} returned an unusable reply.`;
      break;
    }
  }
  return out({ ok: false, reason: lastErr }, 502);
};
