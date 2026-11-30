"use client";
import { useMemo, useState } from "react";
import { analyse, testConn, PROVIDERS, type Provider, type Analysis } from "@/lib/llm";
import { splitBullets, splitSections, joinSections, checkRewrite, applyEdits, has, norm, coverage, type Section, type Bullet } from "@/lib/verify";
import { readFile } from "@/lib/parse";
import { buildPdf, buildDocx, save, share, TEMPLATES, fileBase, candidateName, layout, isHead, type TemplateId } from "@/lib/export";

type S = Set<string>;
const toggle = (s: S, id: string) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; };
const without = (s: S, ids: string[]) => new Set([...s].filter((x) => !ids.includes(x)));

export default function Page() {
  const [provider, setProvider] = useState<Provider>("anthropic"), [model, setModel] = useState(PROVIDERS.anthropic.models[0]);
  const [key, setKey] = useState(""), [ok, setOk] = useState(false);
  const [sections, setSections] = useState<Section[]>([]), [paste, setPaste] = useState("");
  const [jd, setJd] = useState(""), [company, setCompany] = useState(""), [role, setRole] = useState(""), [url, setUrl] = useState(""), [tpl, setTpl] = useState<TemplateId>("classic"), [to, setTo] = useState("");
  const [res, setRes] = useState<Analysis | null>(null);
  const [pick, setPick] = useState<S>(new Set()), [ack, setAck] = useState<S>(new Set()), [extra, setExtra] = useState<S>(new Set());
  const [toast, setToast] = useState<{ k: "ok" | "bad"; t: string } | null>(null), [busy, setBusy] = useState(false);
  const P = PROVIDERS[provider], cfg = { provider, model: model.trim(), key: key.trim() };

  const text = useMemo(() => joinSections(sections), [sections]);
  const bullets = useMemo(() => splitBullets(text), [text]);
  const secOf = (b: Bullet) => sections.find((s) => s.body.includes(b.t))?.name ?? "Other";
  const items = useMemo(() => (res?.rewrites ?? []).map((w) => checkRewrite(bullets, w, text)).filter((x) => x !== null), [res, bullets, text]);
  const chosen = items.filter((i) => pick.has(i.b.id));
  const edited = applyEdits(text, chosen.map((i) => ({ from: i.b.t, to: i.w.text })));
  const skillsAdd = [...extra].join(", ");
  const final = (() => {
    if (!extra.size) return edited;
    const s = splitSections(edited), i = s.findIndex((x) => /skill/i.test(x.name));
    if (i >= 0) s[i] = { ...s[i], body: s[i].body + "\n" + skillsAdd }; else s.push({ name: "Skills", body: skillsAdd });
    return joinSections(s);
  })();
  const reqs = (res?.requirements ?? []).filter((r) => norm(jd).includes(norm(r)));
  const before = coverage(text, reqs), mid = coverage(edited, reqs), after = coverage(final, reqs);
  const changed = new Set([...chosen.map((i) => norm(i.w.text)), ...(skillsAdd ? [norm(skillsAdd)] : [])]);

  const run = async (f: () => Promise<void>) => { setBusy(true); setToast(null); try { await f(); } catch (e) { setToast({ k: "bad", t: e instanceof Error ? e.message : String(e) }); } setBusy(false); };
  const reset = () => { setPick(new Set()); setAck(new Set()); setExtra(new Set()); setRes(null); };
  const load = (t: string) => {
    if (t.trim().length < 80) throw new Error("Almost no text was found. Use a text-based PDF or DOCX, or paste the text.");
    setSections(splitSections(t)); reset();
  };
  const getJd = () => run(async () => {
    const r = await fetch("/api/jd", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: url.trim() }) });
    if (r.status === 404 || r.status === 405) throw new Error("Link reading works only on the deployed site. Paste the description for now.");
    const d = await r.json();
    if (!d.ok) throw new Error("Couldn't read that job page automatically. Please copy the job description from the page and paste it into the box below.");
    setJd(d.text); setCompany(d.company ?? ""); setRole(d.title ?? "");
    setToast({ k: "ok", t: "Job description loaded. Check it, then analyse." });
  });
  const tailor = (sec?: string) => run(async () => {
    const bs = sec ? bullets.filter((b) => secOf(b) === sec) : bullets;
    const r = await analyse(cfg, [company, role].filter(Boolean).join(" - "), jd, bs, text);
    if (sec && res) {
      setRes({ ...res, rewrites: [...res.rewrites.filter((w) => !bs.some((b) => b.id === w.id)), ...r.rewrites] });
      const ids = bs.map((b) => b.id); setPick(without(pick, ids)); setAck(without(ack, ids));
    } else { reset(); setRes(r); }
  });
  const nm = candidateName(final), base = fileBase(nm, company, role);
  const forJob = role && company ? `the ${role} role at ${company}` : role ? `the ${role} role` : company ? `a role at ${company}` : "the open role";
  const subject = `Application for ${role || "the open role"}${company ? " at " + company : ""}${nm ? " - " + nm : ""}`;
  const body = `Hello,\n\nPlease find my resume attached for ${forJob}.\n\nRegards,\n${nm}`;
  const wa = `Hello, I'm sharing my resume for ${forJob}.${nm ? " " + nm : ""}`;
  const mail = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to.trim()) ? to.trim() : "";
  const pdf = () => run(async () => save(await buildPdf(final, tpl), base + ".pdf"));
  const docx = () => run(async () => save(await buildDocx(final, tpl), base + ".docx"));
  const deliver = (kind: "any" | "whatsapp" | "email") => run(async () => {
    const b = await buildPdf(final, tpl), name = base + ".pdf";
    if (await share(b, name, kind === "whatsapp" ? wa : body, subject)) return;
    save(b, name);
    if (kind === "whatsapp") window.open("https://wa.me/?text=" + encodeURIComponent(wa), "_blank", "noopener,noreferrer");
    if (kind === "email") window.location.href = `mailto:${mail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    setToast({ k: "ok", t: `Saved ${name}. Attach it in ${kind === "whatsapp" ? "WhatsApp" : kind === "email" ? "your email" : "your message"}. Browsers can't attach files for you.` });
  });
  const alert = toast && <div className={"alert " + toast.k} role="status">{toast.t}</div>;

  if (!ok) return (
    <main className="gate"><div className="card">
      <h1>Resume Tailor</h1>
      <p className="lead">Fit your resume to a job using only what it already says. Nothing is stored.</p>
      <label htmlFor="p">AI provider</label>
      <select id="p" value={provider} onChange={(e) => { const p = e.target.value as Provider; setProvider(p); setModel(PROVIDERS[p].models[0]); }}>
        {(Object.keys(PROVIDERS) as Provider[]).map((p) => <option key={p} value={p}>{PROVIDERS[p].label}</option>)}
      </select>
      {P.needsKey && <><label htmlFor="k">API key</label><input id="k" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></>}
      <label htmlFor="m">Model (pick one or type any model name)</label>
      <input id="m" list="models" value={model} onChange={(e) => setModel(e.target.value)} />
      <datalist id="models">{P.models.map((m) => <option key={m} value={m} />)}</datalist>
      <p className="note">{P.hint}. Your key stays in this tab and your resume goes only to this provider.</p>
      {alert}
      <div className="row"><button disabled={busy} onClick={() => run(async () => { await testConn(cfg); setOk(true); })}>{busy ? "Checking..." : "Connect"}</button></div>
    </div></main>
  );

  const groups = [...new Set(items.map((i) => secOf(i.b)))];
  return (<>
    <header className="bar"><h1>Resume Tailor</h1>
      <div className="right"><span className="pill">{P.label}, {cfg.model}</span>
        <button className="ghost small" onClick={() => { setKey(""); setOk(false); setSections([]); reset(); }}>Disconnect</button></div></header>
    <div className="app">
      <div>
        {alert}
        <section className="card">
          <div className="card-h"><span className="num">1</span><h2>Your resume</h2>{sections.length > 0 && <span className="badge ok">{sections.length} sections read</span>}</div>
          {sections.length === 0 ? (<>
            <label className="drop">Choose a resume file<small>PDF, DOCX, TXT or MD. A LinkedIn profile saved as PDF works too.</small>
              <input className="vh" type="file" accept=".pdf,.docx,.txt,.md" onChange={(e) => { const f = e.target.files?.[0]; if (f) run(async () => load(await readFile(f))); }} /></label>
            <label htmlFor="pt">Or paste your resume text</label>
            <textarea id="pt" rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} />
            <div className="row"><button className="ghost" disabled={!paste.trim()} onClick={() => run(async () => load(paste))}>Use pasted text</button></div>
          </>) : (<>
            <p className="note">Each section was read from your file. Fix anything that looks wrong; this is what the AI works from.</p>
            {sections.map((s, i) => (
              <details className="sec" key={i} open>
                <summary>{s.name}<span className="mute">{splitBullets(s.body).length} bullets</span></summary>
                <textarea aria-label={s.name} rows={Math.min(14, Math.max(3, s.body.split("\n").length + 1))} value={s.body}
                  onChange={(e) => setSections(sections.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
              </details>))}
            <div className="row"><button className="ghost small" onClick={() => { setSections([]); reset(); }}>Use a different resume</button></div>
          </>)}
        </section>

        {sections.length > 0 && <section className="card">
          <div className="card-h"><span className="num">2</span><h2>The job</h2></div>
          <label htmlFor="u">Job link (optional)</label>
          <div className="row"><input id="u" value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} />
            <button className="ghost" disabled={busy || !url.trim()} onClick={getJd}>Fetch description</button></div>
          <p className="note">Works for many public LinkedIn and Naukri pages. If a page can&apos;t be read, copy its description and paste it below.</p>
          <div className="two"><div><label htmlFor="c">Company</label><input id="c" value={company} onChange={(e) => setCompany(e.target.value)} /></div>
            <div><label htmlFor="r">Role</label><input id="r" value={role} onChange={(e) => setRole(e.target.value)} /></div></div>
          <label htmlFor="j">Job description</label><textarea id="j" rows={10} value={jd} onChange={(e) => setJd(e.target.value)} />
          <div className="row"><button disabled={busy || jd.trim().length < 80} onClick={() => tailor()}>{busy ? "Working..." : "Analyse and tailor"}</button></div>
        </section>}

        {res && <section className="card">
          <div className="card-h"><span className="num">3</span><h2>Review</h2></div>
          <div className="score-row"><div className="score">{after.pct}%</div>
            <div><progress max={100} value={after.pct} /><p className="note">of the job&apos;s {reqs.length} key requirements appear in your final resume (was {before.pct}%). Exact-term match, like an ATS scan.</p></div></div>
          {res.strengths.filter((s) => has(text, s.evidence)).length > 0 && <><h3>Already working for you</h3>
            <ul className="l">{res.strengths.filter((s) => has(text, s.evidence)).map((s, i) => <li key={i}>{s.point}</li>)}</ul></>}
          {mid.miss.length > 0 && <><h3>Skills the job asks for that your resume doesn&apos;t show</h3>
            <p className="note">Add one only if you genuinely have it. Ticking confirms it&apos;s true. Nothing is added automatically.</p>
            {mid.miss.map((s) => <label className="chk" key={s}><input type="checkbox" checked={extra.has(s)} onChange={() => setExtra(toggle(extra, s))} /> I have <b>{s}</b>. Add it to my skills.</label>)}</>}
          {items.length === 0 && <p className="note">No safe wording edits found. Your bullets already fit, or the job needs experience your resume doesn&apos;t show.</p>}
          {groups.map((g) => (<div key={g}>
            <div className="grp"><h3>{g}</h3><button className="ghost small" disabled={busy} onClick={() => tailor(g)}>Rework this section</button></div>
            {items.filter((i) => secOf(i.b) === g).map(({ b, w, bad }) => (
              <div key={b.id} className={"chg" + (bad.length ? " flag" : "")}>
                <div className="top"><span>Suggested edit</span><span className={"chip" + (bad.length ? " bad" : "")}>{bad.length ? "Not in your resume" : "Verified against your resume"}</span></div>
                <div className="cols"><div><small>Original</small>{b.t}</div><div><small>Tailored</small>{w.text}</div></div>
                <div className="ft">
                  {bad.length > 0 && <label><input type="checkbox" checked={ack.has(b.id)} onChange={() => { setAck(toggle(ack, b.id)); setPick(without(pick, [b.id])); }} /> New items not found in your resume: {bad.join(", ")}. I confirm these are true.</label>}
                  <label><input type="checkbox" disabled={bad.length > 0 && !ack.has(b.id)} checked={pick.has(b.id)} onChange={() => setPick(toggle(pick, b.id))} /> Use this edit</label>
                </div>
              </div>))}
          </div>))}
        </section>}
      </div>

      <aside className="side">
        <div className="tools">
          <div className="seg" role="group" aria-label="Resume template">
            {(Object.keys(TEMPLATES) as TemplateId[]).map((t) => <button key={t} className="ghost" aria-pressed={tpl === t} onClick={() => setTpl(t)}>{TEMPLATES[t].label}</button>)}
          </div>
          <p className="note">{TEMPLATES[tpl].desc}</p>
          <div className="row"><button disabled={busy || !text} onClick={pdf}>Download PDF</button><button className="ghost" disabled={busy || !text} onClick={docx}>Download Word</button></div>
          <div className="row"><button className="ghost" disabled={busy || !text} onClick={() => deliver("any")}>Share</button>
            <button className="ghost" disabled={busy || !text} onClick={() => deliver("whatsapp")}>WhatsApp</button>
            <button className="ghost" disabled={busy || !text} onClick={() => deliver("email")}>Email</button></div>
          <input type="email" aria-label="Recruiter email (optional)" placeholder="Recruiter email (optional, used by Email)" value={to} onChange={(e) => setTo(e.target.value)} />
          <p className="note">File name: {base}.pdf</p>
        </div>
        <div className={"paper t-" + tpl} tabIndex={0} aria-label="Resume preview">
          {text ? (() => {
            const L = final.split("\n"), { nameIdx, hdrEnd } = layout(L);
            return L.map((l, i) => <p key={i} className={i === nameIdx ? "pn" : i > nameIdx && i < hdrEnd ? "pk" : i > nameIdx && isHead(l) ? "ph" : changed.has(norm(l.replace(/^[\s•\-–*▪·]+/, ""))) ? "pc" : undefined}>{l || "\u00a0"}</p>);
          })() : <p className="mute">Your resume will appear here once you add it.</p>}
        </div>
      </aside>
    </div>
  </>);
}
