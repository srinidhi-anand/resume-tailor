"use client";
import { useMemo, useState } from "react";
import { analyse, testConn, PROVIDERS, type Provider, type Analysis } from "@/lib/llm";
import { splitBullets, checkRewrite, applyEdits, has, norm, coverage } from "@/lib/verify";
import { readFile } from "@/lib/parse";
import { buildPdf, buildDocx, save, share } from "@/lib/export";

type Set_ = Set<string>;
export default function Page() {
  const [key, setKey] = useState(""), [provider, setProvider] = useState<Provider>("anthropic"), [model, setModel] = useState(PROVIDERS.anthropic.models[0]), [ok, setOk] = useState(false);
  const [text, setText] = useState(""), [jd, setJd] = useState(""), [co, setCo] = useState(""), [url, setUrl] = useState("");
  const [res, setRes] = useState<Analysis | null>(null);
  const [pick, setPick] = useState<Set_>(new Set()), [ack, setAck] = useState<Set_>(new Set());
  const [msg, setMsg] = useState(""), [busy, setBusy] = useState(false);
  const P = PROVIDERS[provider], cfg = { provider, model: model.trim(), key: key.trim() };
  const bullets = useMemo(() => splitBullets(text), [text]);
  const items = useMemo(() => (res?.rewrites ?? []).map((w) => checkRewrite(bullets, w, text)).filter((x) => x !== null), [res, bullets, text]);
  const flip = (s: Set_, id: string, set: (n: Set_) => void) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); set(n); };
  const run = async (f: () => Promise<void>) => { setBusy(true); setMsg(""); try { await f(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } setBusy(false); };
  const final = () => applyEdits(text, items.filter((i) => pick.has(i.b.id)).map((i) => ({ from: i.b.t, to: i.w.text })));
  const reqs = (res?.requirements ?? []).filter((r) => norm(jd).includes(norm(r)));
  const before = coverage(text, reqs), after = coverage(final(), reqs);
  const getJd = () => run(async () => {
    const r = await fetch("/api/jd", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: url.trim() }) });
    if (r.status === 404 || r.status === 405) throw new Error("Link reading works only on the deployed site. Paste the description for now.");
    const d = await r.json();
    if (!d.ok) throw new Error("Couldn't read that job page automatically. Please copy the job description from the page and paste it into the box below.");
    setJd(d.text); if (d.company) setCo(d.company + (d.title ? " | " + d.title : ""));
  });
  const pdf = () => run(async () => save(await buildPdf(final()), "resume.pdf"));
  const docx = () => run(async () => save(await buildDocx(final()), "resume.docx"));
  const send = () => run(async () => {
    const b = await buildPdf(final());
    if (!(await share(b, "resume.pdf"))) { save(b, "resume.pdf"); setMsg("Sharing isn't supported on this device, so the PDF was downloaded. Attach it in WhatsApp or email."); }
  });

  return (
    <main>
      <h1>Resume Tailor</h1>
      <p className="sub">Runs in your browser. Nothing is stored. Your resume goes only to the AI provider you choose.</p>
      {msg && <div className="msg bad" role="status">{msg}</div>}

      <section className="card">
        <div className="head"><h2>1. Connect</h2><span className={"badge" + (ok ? " ok" : "")}>{ok ? "Connected" : "Not connected"}</span></div>
        <label htmlFor="p">AI provider</label>
        <select id="p" value={provider} disabled={ok} onChange={(e) => { const p = e.target.value as Provider; setProvider(p); setModel(PROVIDERS[p].models[0]); }}>
          {(Object.keys(PROVIDERS) as Provider[]).map((p) => <option key={p} value={p}>{PROVIDERS[p].label}</option>)}
        </select>
        {P.needsKey && <><label htmlFor="k">API key</label>
        <input id="k" type="password" autoComplete="off" value={key} disabled={ok} onChange={(e) => setKey(e.target.value)} /></>}
        <label htmlFor="m">Model (pick one or type any model name)</label>
        <input id="m" list="models" value={model} disabled={ok} onChange={(e) => setModel(e.target.value)} />
        <datalist id="models">{P.models.map((m) => <option key={m} value={m} />)}</datalist>
        <p className="note">{P.hint}. Your resume goes only to this provider.</p>
        <div className="row">
          {ok ? <button className="ghost" onClick={() => { setKey(""); setOk(false); setText(""); setRes(null); }}>Disconnect and wipe</button>
              : <button disabled={busy} onClick={() => run(async () => { await testConn(cfg); setOk(true); })}>Test connection</button>}
        </div>
      </section>

      {ok && <section className="card">
        <div className="head"><h2>2. Resume (PDF, DOCX, TXT, MD, or LinkedIn Save to PDF)</h2></div>
        <input type="file" accept=".pdf,.docx,.txt,.md" onChange={(e) => { const f = e.target.files?.[0]; if (f) run(async () => setText(await readFile(f))); }} />
        <label htmlFor="t">Extracted text (fix anything the parser got wrong)</label>
        <textarea id="t" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="stats">{bullets.length} editable bullets found</div>
      </section>}

      {ok && text && <section className="card">
        <div className="head"><h2>3. Job</h2></div>
        <label htmlFor="u">Job link (optional: public LinkedIn, Naukri and similar pages)</label>
        <div className="row"><input id="u" value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} /><button className="ghost" disabled={busy || !url.trim()} onClick={getJd}>Fetch description</button></div>
        <p className="note">Some sites block automated reads or need a login. If a link fails, paste the description below.</p>
        <label htmlFor="c">Company (optional)</label>
        <input id="c" value={co} onChange={(e) => setCo(e.target.value)} />
        <label htmlFor="j">Job description</label>
        <textarea id="j" value={jd} onChange={(e) => setJd(e.target.value)} />
        <div className="row"><button disabled={busy} onClick={() => run(async () => { setRes(await analyse(cfg, co, jd, bullets, text)); setPick(new Set()); setAck(new Set()); })}>{busy ? "Working..." : "Analyse and tailor"}</button></div>
      </section>}

      {res && <section className="card">
        <div className="head"><h2>4. Review and export</h2></div>
        <div className="head"><div className="score">{after.pct}%</div><span className="badge">was {before.pct}% before edits</span></div>
        <p className="note">Share of the job&apos;s {reqs.length} key requirements found in your final resume (exact-term match, like an ATS keyword scan). Only edits you approve count.</p>
        <p className="note"><b>Matched:</b> {after.hit.join(", ") || "none"}</p>
        <p className="note"><b>Not in your resume:</b> {after.miss.join(", ") || "none"}</p>
        <h2>Strengths found in your resume</h2>
        <ul className="how">{res.strengths.filter((s) => has(text, s.evidence)).map((s, i) => <li key={i}>{s.point}</li>)}</ul>
        <h2>Missing from your resume</h2>
        <ul className="how">{res.gaps.map((g, i) => <li key={i} className="gap">{g}</li>)}<li>Add these only if they are true. They are never added automatically.</li></ul>
        <h2>Suggested edits</h2>
        {items.length === 0 && <p className="note">No safe edits found. Your bullets already fit, or the job needs experience your resume doesn&apos;t show.</p>}
        {items.map(({ b, w, bad }) => (
          <div key={b.id} className={"chg" + (bad.length ? " flag" : "")}>
            <div className="top"><span>Bullet {b.id.slice(1)}</span><span className={"chip " + (bad.length ? "bad" : "ok")}>{bad.length ? "Not in your resume" : "Verified against your resume"}</span></div>
            <div className="cols"><div><small>Original</small>{b.t}</div><div><small>Tailored</small>{w.text}</div></div>
            <div className="ft">
              {bad.length > 0 && <div><label><input type="checkbox" checked={ack.has(b.id)} onChange={() => { flip(ack, b.id, setAck); if (pick.has(b.id)) flip(pick, b.id, setPick); }} /> New items not found in your resume: <b>{bad.join(", ")}</b>. I confirm these are true.</label></div>}
              <label><input type="checkbox" disabled={bad.length > 0 && !ack.has(b.id)} checked={pick.has(b.id)} onChange={() => flip(pick, b.id, setPick)} /> Use this edit</label>
            </div>
          </div>
        ))}
        <div className="row"><button onClick={pdf} disabled={busy}>Export PDF</button><button className="ghost" onClick={docx} disabled={busy}>Export DOCX</button><button className="ghost" onClick={send} disabled={busy}>Share</button><span className="stats">{pick.size} edit(s) approved</span></div>
      </section>}
    </main>
  );
}
