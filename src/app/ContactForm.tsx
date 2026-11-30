"use client";
import { useState } from "react";
import { checkEmail, checkLink, checkPhone, COUNTRIES, emailDomain, formatPhone, KINDS, mailServerExists, normUrl, type Contact, type LinkKind } from "@/lib/contact";

type Mx = "idle" | "busy" | "ok" | "none" | "unknown";

/** Email input with live format check, typo hint, and an optional mail-server (MX) lookup. */
export function EmailField({ id, label, value, onChange, hint }: { id: string; label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  const [mx, setMx] = useState<{ for: string; s: Mx }>({ for: "", s: "idle" });
  const err = checkEmail(value), good = !!value.trim() && !err, st = mx.for === value.trim() ? mx.s : "idle";
  const verify = async () => {
    const v = value.trim(); setMx({ for: v, s: "busy" });
    const r = await mailServerExists(emailDomain(v));
    setMx({ for: v, s: r === true ? "ok" : r === false ? "none" : "unknown" });
  };
  return (<div>
    <label htmlFor={id}>{label}</label>
    <div className="row tight"><input id={id} type="email" inputMode="email" autoComplete="email" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!err} />
      <button type="button" className="ghost small" disabled={!good || st === "busy"} onClick={verify}>{st === "busy" ? "Checking..." : "Verify"}</button></div>
    {err && <p className="fld bad">{err}</p>}
    {good && st === "idle" && <p className="fld ok">Format looks valid. {hint ?? "Press Verify to check the domain can receive mail."}</p>}
    {good && st === "ok" && <p className="fld ok">Verified: {emailDomain(value)} accepts email.</p>}
    {good && st === "none" && <p className="fld bad">{emailDomain(value)} has no mail server. Check the spelling.</p>}
    {good && st === "unknown" && <p className="fld">Couldn&apos;t reach the lookup service. The format is fine.</p>}
  </div>);
}

export function ContactForm({ c, set }: { c: Contact; set: (c: Contact) => void }) {
  const up = (p: Partial<Contact>) => set({ ...c, ...p });
  const perr = checkPhone(c.cc, c.phone);
  return (<>
    <div className="two">
      <div><label htmlFor="cn">Full name</label><input id="cn" autoComplete="name" value={c.name} onChange={(e) => up({ name: e.target.value })} /></div>
      <div><label htmlFor="cl">Location</label><input id="cl" autoComplete="address-level2" value={c.location} placeholder="City, Country" onChange={(e) => up({ location: e.target.value })} /></div>
    </div>
    <EmailField id="ce" label="Email" value={c.email} onChange={(v) => up({ email: v })} />
    <label htmlFor="cp">Mobile number</label>
    <div className="row tight">
      <select aria-label="Country code" className="cc" value={c.cc} onChange={(e) => up({ cc: e.target.value })}>
        {Object.entries(COUNTRIES).map(([k, v]) => <option key={k} value={k}>{v.dial ? `+${v.dial} ${v.name}` : v.name}</option>)}
      </select>
      <input id="cp" type="tel" inputMode="tel" autoComplete="tel-national" value={c.phone} placeholder={c.cc === "XX" ? "+44 20 7946 0958" : "98765 43210"}
        onChange={(e) => up({ phone: e.target.value })} aria-invalid={!!perr} />
    </div>
    {perr ? <p className="fld bad">{perr}</p> : c.phone.trim() ? <p className="fld ok">Valid. Will appear as {formatPhone(c.cc, c.phone)} and be tap-to-call.</p> : null}
    <p className="note">Mobile numbers are checked for the right length and format. Sending a one-time code to prove you own a number needs an SMS service, which this site doesn&apos;t use.</p>

    <h3>Links</h3>
    <p className="note">LinkedIn, GitHub, portfolio, a Drive folder or any social site. Each shows as a clickable label in the PDF and Word file.</p>
    {c.links.map((l) => {
      const m = checkLink(l.kind, l.url);
      return (<div className="lnk" key={l.id}>
        <select aria-label="Link type" value={l.kind} onChange={(e) => set({ ...c, links: c.links.map((x) => (x.id === l.id ? { ...x, kind: e.target.value as LinkKind } : x)) })}>
          {(Object.keys(KINDS) as LinkKind[]).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}
        </select>
        <input aria-label={KINDS[l.kind] + " link"} inputMode="url" value={l.url} placeholder="https://" aria-invalid={!!m}
          onChange={(e) => set({ ...c, links: c.links.map((x) => (x.id === l.id ? { ...x, url: e.target.value } : x)) })}
          onBlur={() => { const n = normUrl(l.url); if (n && n !== l.url) set({ ...c, links: c.links.map((x) => (x.id === l.id ? { ...x, url: n } : x)) }); }} />
        {normUrl(l.url) && !m ? <a className="btn-link" href={normUrl(l.url)} target="_blank" rel="noopener noreferrer">Open</a> : <span />}
        <button type="button" className="ghost small" aria-label="Remove link" onClick={() => set({ ...c, links: c.links.filter((x) => x.id !== l.id) })}>Remove</button>
        {m && <p className="fld bad">{m}</p>}
      </div>);
    })}
    <div className="row"><button type="button" className="ghost small" onClick={() => set({ ...c, links: [...c.links, { id: "l" + Math.random().toString(36).slice(2, 8), kind: "portfolio", url: "" }] })}>+ Add link</button></div>
  </>);
}
