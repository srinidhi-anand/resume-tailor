import { rows, splitLabel } from "@/lib/resume";
import { segments, type Contact } from "@/lib/contact";
import { norm } from "@/lib/verify";
import type { TemplateId } from "@/lib/export";

/** Live preview: same row kinds as the PDF and Word file, justified text, real bullets, clickable contact links. */
export function Preview({ contact, body, tpl, changed }: { contact: Contact; body: string; tpl: TemplateId; changed: Set<string> }) {
  const segs = segments(contact), rs = rows(body).filter((r) => r.k !== "blank");
  if (!body.trim() && !contact.name) return <div className={"paper t-" + tpl}><p className="mute">Your resume will appear here once you add it.</p></div>;
  return (
    <div className={"paper t-" + tpl} tabIndex={0} aria-label="Resume preview">
      {contact.name && <p className="pn">{contact.name}</p>}
      {segs.length > 0 && <p className="pk">{segs.map((s, i) => <span key={i}>{i > 0 && <span className="sep"> | </span>}
        {s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.text}</a> : s.text}</span>)}</p>}
      {rs.map((r, i) => {
        if (r.k === "head") return <h4 key={i} className="ph">{r.t.toUpperCase()}</h4>;
        if (r.k === "company") return <p key={i} className="pco">{r.t}</p>;
        if (r.k === "role") return <p key={i} className="pr"><i>{r.t}</i><span>{r.d}</span></p>;
        const lb = r.k === "text" ? splitLabel(r.t) : null, ch = changed.has(norm(r.t));
        return <p key={i} className={(r.k === "bullet" ? "pb" : "pt") + (ch ? " pc" : "")}>{lb ? <><b>{lb[0]}</b> {lb[1]}</> : r.t}</p>;
      })}
    </div>
  );
}
