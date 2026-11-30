"use client";
export type App = { id: string; company: string; role: string; url: string; date: string; status: string; to: string; pct: number };
export const STATUSES = ["Applied", "Interview", "Offer", "Rejected", "No reply"];
const q = (v: string | number) => `"${String(v).replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`;

/** Application log. Lives in memory; saved on this device only if "Remember" is ticked. CSV export opens in Excel/Sheets. */
export function Tracker({ apps, setApps, remember, setRemember }: { apps: App[]; setApps: (a: App[]) => void; remember: boolean; setRemember: (r: boolean) => void }) {
  const csv = () => {
    const t = [["Date", "Company", "Role", "Status", "Sent to", "Match %", "Job link"], ...apps.map((a) => [a.date, a.company, a.role, a.status, a.to, a.pct, a.url])].map((r) => r.map(q).join(",")).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([t], { type: "text/csv" })); a.download = "applications.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (<section className="card">
    <div className="card-h"><span className="num">6</span><h2>Applications</h2><span className="badge">{apps.length}</span></div>
    {apps.length === 0 && <p className="note">Nothing logged yet. Sending an email logs it automatically, or use &quot;Log application&quot; beside the downloads.</p>}
    {apps.map((a) => (<div className="app-row" key={a.id}>
      <div><b>{a.role || "Role"}</b> at {a.company || "company"}<div className="mute">{a.date}{a.to ? ` · sent to ${a.to}` : ""} · match {a.pct}%</div></div>
      <select aria-label="Status" value={a.status} onChange={(e) => setApps(apps.map((x) => (x.id === a.id ? { ...x, status: e.target.value } : x)))}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
      <button className="ghost small" aria-label="Delete" onClick={() => setApps(apps.filter((x) => x.id !== a.id))}>Delete</button>
    </div>))}
    <label className="chk"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember this list on this device (stored in your browser only, off by default)</label>
    <div className="row"><button className="ghost small" disabled={!apps.length} onClick={csv}>Download CSV</button></div>
  </section>);
}
