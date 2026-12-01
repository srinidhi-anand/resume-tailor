"use client";
import { useEffect, useMemo, useState } from "react";
import { analyse, coverLetter, testConn, PROVIDERS, type Provider, type Analysis } from "@/lib/llm";
import { unsupported, splitBullets, splitSections, joinSections, checkRewrite, applyEdits, addSkills, rankSkills, orderSections, has, norm, coverage, type Section, type Bullet } from "@/lib/verify";
import { readFile, type Loaded } from "@/lib/parse";
import { normalizeText, repairText } from "@/lib/resume";
import { buildPdf, buildDocx, save, share, TEMPLATES, fileBase, type TemplateId } from "@/lib/export";
import { parseContact, contactErrors, checkEmail, EMPTY, type Contact } from "@/lib/contact";
import { ContactForm, EmailField } from "./ContactForm";
import { Preview } from "./Preview";
import { Tracker, type App } from "./Tracker";

type S = Set<string>;
const toggle = (s: S, id: string) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; };
const without = (s: S, ids: string[]) => new Set([...s].filter((x) => !ids.includes(x)));
const b64 = async (b: Blob) => { const u = new Uint8Array(await b.arrayBuffer()); let o = ""; for (let i = 0; i < u.length; i += 0x8000) o += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(o); };

export default function Page() {
  const [provider, setProvider] = useState<Provider>("anthropic"), [model, setModel] = useState(PROVIDERS.anthropic.models[0]);
  const [key, setKey] = useState(""), [ok, setOk] = useState(false);
  const [sections, setSections] = useState<Section[]>([]), [paste, setPaste] = useState("");
  const [jd, setJd] = useState(""), [company, setCompany] = useState(""), [role, setRole] = useState(""), [url, setUrl] = useState(""), [tpl, setTpl] = useState<TemplateId>("classic"), [to, setTo] = useState(""), [msgEdit, setMsgEdit] = useState<string | null>(null);
  const [contact, setContact] = useState<Contact>(EMPTY), [rej, setRej] = useState<S>(new Set());
  const [letter, setLetter] = useState(""), [apps, setApps] = useState<App[]>([]), [remember, setRemember] = useState(false);
  useEffect(() => { try { const v = localStorage.getItem("rt-apps"); if (v) { setApps(JSON.parse(v)); setRemember(true); } } catch { /* storage unavailable */ } }, []);
  const saveApps = (a: App[]) => { setApps(a); try { if (remember) localStorage.setItem("rt-apps", JSON.stringify(a)); } catch { /* ignore */ } };
  const setRem = (r: boolean) => { setRemember(r); try { if (r) localStorage.setItem("rt-apps", JSON.stringify(apps)); else localStorage.removeItem("rt-apps"); } catch { /* ignore */ } };
  const [res, setRes] = useState<Analysis | null>(null);
  const [pick, setPick] = useState<S>(new Set()), [ack, setAck] = useState<S>(new Set()), [extra, setExtra] = useState<S>(new Set());
  const [toast, setToast] = useState<{ k: "ok" | "bad"; t: string } | null>(null), [busy, setBusy] = useState(false);
  const P = PROVIDERS[provider], cfg = { provider, model: model.trim(), key: key.trim() };

  const text = useMemo(() => joinSections(sections), [sections]);
  const bullets = useMemo(() => splitBullets(sections), [sections]);
  const secOf = (b: Bullet) => b.sec;
  const items = useMemo(() => (res?.rewrites ?? []).map((w) => checkRewrite(bullets, w, text)).filter((x) => x !== null), [res, bullets, text]);
  const chosen = items.filter((i) => pick.has(i.b.id));
  // Only short skill-like terms may be offered as "skills you may have"; sentences from the job text are dropped.
  const okReq = (r: string) => r.length >= 2 && r.length <= 40 && r.trim().split(/\s+/).length <= 4 && !/[,;]|\.$/.test(r);
  const reqs = (res?.requirements ?? []).filter((r) => okReq(r) && norm(jd).includes(norm(r)));
  const editedSecs = applyEdits(sections, chosen.map((i) => ({ b: i.b, to: i.w.text })));
  const edited = joinSections(editedSecs);
  const skillsAdd = [...extra].join(", ");
  const final = joinSections(orderSections(rankSkills(addSkills(editedSecs, [...extra]), reqs)));
  const before = coverage(text, reqs), mid = coverage(edited, reqs), after = coverage(final, reqs);
  const changed = new Set([...chosen.map((i) => norm(i.w.text)), ...(skillsAdd ? [norm("Additional skills: " + skillsAdd)] : [])]);

  const run = async (f: () => Promise<void>) => { setBusy(true); setToast(null); try { await f(); } catch (e) { setToast({ k: "bad", t: e instanceof Error ? e.message : String(e) }); } setBusy(false); };
  const reset = () => { setLetter(""); setPick(new Set()); setAck(new Set()); setRej(new Set()); setExtra(new Set()); setRes(null); };
  const load = ({ text: t, urls }: Loaded) => {
    if (t.trim().length < 80) throw new Error("Almost no text was found. Use a text-based PDF or DOCX, or paste the text.");
    const all = splitSections(repairText(t)), head = all[0]?.name === "Contact" ? all[0].body : "";
    setContact(parseContact(head, urls)); setSections(all.filter((x) => x.name !== "Contact")); setMsgEdit(null); reset();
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
      const ids = bs.map((b) => b.id); setPick(without(pick, ids)); setAck(without(ack, ids)); setRej(without(rej, ids));
    } else { reset(); setRes(r); }
  });
  const nm = contact.name.trim(), base = fileBase(nm, company, role);
  const forJob = role && company ? `the ${role} role at ${company}` : role ? `the ${role} role` : company ? `a role at ${company}` : "the open role";
  const subject = `Application for ${role || "the open role"}${company ? " at " + company : ""}${nm ? " - " + nm : ""}`;
  const defMsg = `Hello,\n\nPlease find my resume attached for ${forJob}.\n\nRegards,\n${nm}`, msg = msgEdit ?? defMsg;
  const wa = `Hello, I'm sharing my resume for ${forJob}.${nm ? " " + nm : ""}`;
  const mail = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to.trim()) && !checkEmail(to) ? to.trim() : "";
  const cErr = contactErrors(contact), blocked = !text || cErr.length > 0;
  const pending = items.filter((i) => !pick.has(i.b.id) && !rej.has(i.b.id)).length;
  const okToExport = () => {
    if (cErr.length) { setToast({ k: "bad", t: "Fix your contact details first: " + cErr[0] }); return false; }
    return pending === 0 || window.confirm(`${pending} suggested edit${pending > 1 ? "s are" : " is"} not accepted or skipped yet, so ${pending > 1 ? "they" : "it"} won't be in the resume. Continue anyway?`);
  };
  const logApp = (to2 = "") => saveApps([{ id: Math.random().toString(36).slice(2, 9), company, role, url: url.trim(), date: new Date().toISOString().slice(0, 10), status: "Applied", to: to2, pct: after.pct }, ...apps]);
  const letterFlags = letter ? unsupported(letter, text) : [];
  const makeLetter = () => run(async () => setLetter(await coverLetter(cfg, company, role, jd, text, contact.name.trim())));
  const letterPdf = () => run(async () => { if (cErr.length) { setToast({ k: "bad", t: "Fix your contact details first: " + cErr[0] }); return; } save(await buildPdf(contact, "", tpl, letter), fileBase(nm, company, role) + "_Cover_Letter.pdf"); });
  const pdf = () => run(async () => { if (okToExport()) save(await buildPdf(contact, final, tpl), base + ".pdf"); });
  const docx = () => run(async () => { if (okToExport()) save(await buildDocx(contact, final, tpl), base + ".docx"); });
  const deliver = (kind: "any" | "whatsapp" | "email") => run(async () => {
    if (!okToExport()) return;
    const b = await buildPdf(contact, final, tpl), name = base + ".pdf";
    if (await share(b, name, kind === "whatsapp" ? wa : msg, subject)) return;
    save(b, name);
    if (kind === "whatsapp") window.open("https://wa.me/?text=" + encodeURIComponent(wa), "_blank", "noopener,noreferrer");
    if (kind === "email") window.location.href = `mailto:${mail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(msg)}`;
    setToast({ k: "ok", t: `Saved ${name}. Attach it in ${kind === "whatsapp" ? "WhatsApp" : kind === "email" ? "your email" : "your message"}. Browsers can't attach files for you.` });
  });
  /** Sends the PDF straight from the site (needs the /api/send function configured); otherwise falls back to the mail app. */
  const sendMail = () => run(async () => {
    if (!mail) throw new Error("Enter and check the recipient's email first.");
    if (!okToExport()) return;
    const b = await buildPdf(contact, final, tpl), name = base + ".pdf";
    const r = await fetch("/api/send", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: mail, replyTo: contact.email.trim(), name: nm, subject, message: msg, filename: name, pdf: await b64(b) }) }).catch(() => null);
    if (r?.ok) { logApp(mail); setToast({ k: "ok", t: `Sent to ${mail} with ${name} attached. Replies go to ${contact.email.trim()}.` }); return; }
    if (!r || [404, 405, 501].includes(r.status)) {
      save(b, name); window.location.href = `mailto:${mail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(msg)}`;
      setToast({ k: "ok", t: `Direct sending isn't set up on this site, so your mail app opened and ${name} was saved. Attach it there.` }); return;
    }
    throw new Error(((await r.json().catch(() => ({}))) as { reason?: string }).reason ?? "Couldn't send the email.");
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
        <button className="ghost small" onClick={() => { setKey(""); setOk(false); setSections([]); setContact(EMPTY); reset(); }}>Disconnect</button></div></header>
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
            <div className="row"><button className="ghost" disabled={!paste.trim()} onClick={() => run(async () => load({ text: normalizeText(paste.trim()), urls: [] }))}>Use pasted text</button></div>
          </>) : (<>
            <p className="note">Each section was read from your file. Fix anything that looks wrong; this is what the AI works from.</p>
            {sections.map((s, i) => (
              <details className="sec" key={i} open>
                <summary>{s.name}<span className="mute">{splitBullets(s.body).length} bullets</span></summary>
                <textarea aria-label={s.name} rows={Math.min(14, Math.max(3, s.body.split("\n").length + 1))} value={s.body}
                  onChange={(e) => setSections(sections.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
              </details>))}
            <div className="row"><button className="ghost small" onClick={() => { setSections([]); setContact(EMPTY); reset(); }}>Use a different resume</button></div>
          </>)}
        </section>

        {sections.length > 0 && <section className="card">
          <div className="card-h"><span className="num">2</span><h2>Contact and links</h2>{cErr.length === 0 ? <span className="badge ok">Ready</span> : <span className="badge">{cErr.length} to fix</span>}</div>
          <p className="note">Read from your resume. Check it: these details and links go at the top of the PDF and Word file.</p>
          <ContactForm c={contact} set={setContact} />
        </section>}

        {sections.length > 0 && <section className="card">
          <div className="card-h"><span className="num">3</span><h2>The job</h2></div>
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
          <div className="card-h"><span className="num">4</span><h2>Review</h2></div>
          <div className="score-row"><div className="score">{after.pct}%</div>
            <div><progress max={100} value={after.pct} /><p className="note">of the job&apos;s {reqs.length} key requirements appear in your final resume (was {before.pct}%). Exact-term match, like an ATS scan.</p></div></div>
          {res.strengths.filter((s) => has(text, s.evidence)).length > 0 && <><h3>Already working for you</h3>
            <ul className="l">{res.strengths.filter((s) => has(text, s.evidence)).map((s, i) => <li key={i}>{s.point}</li>)}</ul></>}
          {mid.miss.length > 0 && <><h3>Skills the job asks for that your resume doesn&apos;t show</h3>
            <p className="note">Add one only if you genuinely have it. Ticking confirms it&apos;s true. Nothing is added automatically.</p>
            {mid.miss.map((s) => <label className="chk" key={s}><input type="checkbox" checked={extra.has(s)} onChange={() => setExtra(toggle(extra, s))} /> I have <b>{s}</b>. Add it to my skills.</label>)}</>}
          {items.length > 0 && <div className="accept"><span><b>{chosen.length}</b> accepted, <b>{rej.size}</b> skipped, <b>{pending}</b> to review</span>
            <span className="row tight"><button className="small" onClick={() => { const ok = items.filter((i) => i.bad.length === 0).map((i) => i.b.id); setPick(new Set([...pick, ...ok])); setRej(without(rej, ok)); }}>Accept all verified edits</button>
              <button className="ghost small" onClick={() => { setPick(new Set()); setRej(new Set(items.map((i) => i.b.id))); }}>Skip all</button></span></div>}
          {items.length === 0 && <p className="note">No safe wording edits found. Your bullets already fit, or the job needs experience your resume doesn&apos;t show.</p>}
          {groups.map((g) => (<div key={g}>
            <div className="grp"><h3>{g}</h3><button className="ghost small" disabled={busy} onClick={() => tailor(g)}>Rework this section</button></div>
            {items.filter((i) => secOf(i.b) === g).map(({ b, w, bad }) => (
              <div key={b.id} className={"chg" + (bad.length ? " flag" : "")}>
                <div className="top"><span>Suggested edit{w.req ? ` \u00b7 ${w.req}` : ""}</span><span className={"chip" + (bad.length ? " bad" : "")}>{bad.length ? "Not in your resume" : "Verified against your resume"}</span></div>
                <div className="cols"><div><small>Original</small>{b.t}</div><div><small>Tailored</small>{w.text}</div></div>
                <div className="ft">
                  {bad.length > 0 && <label><input type="checkbox" checked={ack.has(b.id)} onChange={() => { setAck(toggle(ack, b.id)); setPick(without(pick, [b.id])); }} /> New items not found in your resume: {bad.join(", ")}. I confirm these are true.</label>}
                  <span className="row tight"><button className="small" aria-pressed={pick.has(b.id)} disabled={bad.length > 0 && !ack.has(b.id)} onClick={() => { setPick(toggle(pick, b.id)); setRej(without(rej, [b.id])); }}>{pick.has(b.id) ? "Accepted" : "Accept"}</button>
                    <button className="ghost small" aria-pressed={rej.has(b.id)} onClick={() => { setRej(toggle(rej, b.id)); setPick(without(pick, [b.id])); }}>{rej.has(b.id) ? "Skipped" : "Skip"}</button></span>
                </div>
              </div>))}
          </div>))}
        </section>}

        {res && <section className="card">
          <div className="card-h"><span className="num">5</span><h2>Cover letter</h2></div>
          <p className="note">Written only from facts in your resume. Items it adds that your resume doesn&apos;t contain are flagged.</p>
          <div className="row"><button disabled={busy || !text} onClick={makeLetter}>{busy ? "Working..." : letter ? "Write again" : "Write cover letter"}</button></div>
          {letter && <>
            <label htmlFor="cl2">Edit the letter</label>
            <textarea id="cl2" rows={14} value={letter} onChange={(e) => setLetter(e.target.value)} />
            {letterFlags.length > 0 && <p className="fld bad">Not found in your resume: {letterFlags.join(", ")}. Remove or confirm they&apos;re true.</p>}
            <div className="row"><button disabled={busy || cErr.length > 0} onClick={letterPdf}>Download letter PDF</button>
              <button className="ghost" onClick={() => setMsgEdit(letter)}>Use as email message</button>
              <button className="ghost" onClick={() => navigator.clipboard?.writeText(letter)}>Copy</button></div>
          </>}
        </section>}

        {sections.length > 0 && <Tracker apps={apps} setApps={saveApps} remember={remember} setRemember={setRem} />}
      </div>

      <aside className="side">
        <div className="tools">
          <div className="seg" role="group" aria-label="Resume template">
            {(Object.keys(TEMPLATES) as TemplateId[]).map((t) => <button key={t} className="ghost" aria-pressed={tpl === t} onClick={() => setTpl(t)}>{TEMPLATES[t].label}</button>)}
          </div>
          <p className="note">{TEMPLATES[tpl].desc}</p>
          {cErr.length > 0 && text && <p className="fld bad">Before exporting: {cErr[0]}{cErr.length > 1 ? ` (+${cErr.length - 1} more)` : ""}</p>}
          {pending > 0 && <p className="fld">{pending} suggested edit{pending > 1 ? "s" : ""} still to accept or skip.</p>}
          <div className="row"><button className="ghost" disabled={!company && !role} onClick={() => logApp()}>Log application</button></div>
          <div className="row"><button disabled={busy || blocked} onClick={pdf}>Download PDF</button><button className="ghost" disabled={busy || blocked} onClick={docx}>Download Word</button></div>
          <div className="row"><button className="ghost" disabled={busy || blocked} onClick={() => deliver("any")}>Share</button>
            <button className="ghost" disabled={busy || blocked} onClick={() => deliver("whatsapp")}>WhatsApp</button></div>
          <div className="mailbox">
            <h3>Email this resume</h3>
            <EmailField id="to" label="Recipient email" value={to} onChange={setTo} hint="Press Verify to check the domain." />
            <label htmlFor="ms">Message</label>
            <textarea id="ms" rows={5} maxLength={3000} value={msg} onChange={(e) => setMsgEdit(e.target.value)} />
            <p className="note">Subject: {subject}. The PDF is attached and replies go to {contact.email.trim() || "your email"}.</p>
            <div className="row"><button disabled={busy || blocked || !mail} onClick={sendMail}>{busy ? "Sending..." : `Send${chosen.length ? " with " + chosen.length + " accepted edit" + (chosen.length > 1 ? "s" : "") : ""}`}</button></div>
          </div>
          <p className="note">File name: {base}.pdf</p>
        </div>
        <Preview contact={contact} body={final} tpl={tpl} changed={changed} />
      </aside>
    </div>
  </>);
}
