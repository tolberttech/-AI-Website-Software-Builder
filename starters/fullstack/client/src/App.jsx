import { useEffect, useState } from "react";
import { api, useLoad } from "./api.js";

const STATUS = { new: "New", active: "Active", done: "Done" };

export default function App() {
  const [user, setUser] = useState(undefined);
  const [page, setPage] = useState("overview");
  useEffect(() => { api("/me").then((d) => setUser(d.user), () => setUser(null)); }, []);
  if (user === undefined) return <p className="center">Loading…</p>;
  if (!user) return <SignIn onDone={setUser} />;
  const pages = { overview: ["Overview", Overview], records: ["Records", Records], notifications: ["Notifications", Notifications], ...(user.role === "admin" ? { people: ["People", People] } : {}) };
  const Page = pages[page][1];
  return (
    <div className="shell">
      <aside>
        <strong className="brand">My application</strong>
        <nav aria-label="Main">{Object.entries(pages).map(([k, [label]]) => <button key={k} aria-current={k === page ? "page" : undefined} onClick={() => setPage(k)}>{label}</button>)}</nav>
        <div className="me"><span>{user.name}<small>{user.role}</small></span><button className="quiet" onClick={() => api("/logout", { method: "POST" }).then(() => setUser(null))}>Sign out</button></div>
      </aside>
      <main><h1>{pages[page][0]}</h1><Page user={user} /></main>
    </div>
  );
}

function SignIn({ onDone }) {
  const [mode, setMode] = useState("login"), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError("");
    try { onDone((await api(`/${mode}`, { method: "POST", body: Object.fromEntries(new FormData(e.currentTarget)) })).user); }
    catch (x) { setError(x.message); setBusy(false); }
  }
  return (
    <form className="signin card" onSubmit={submit}>
      <h1>{mode === "login" ? "Sign in" : "Create an account"}</h1>
      {mode === "register" && <label>Name<input name="name" required autoComplete="name" /></label>}
      <label>Email<input name="email" type="email" required autoComplete="email" /></label>
      <label>Password<input name="password" type="password" required minLength={mode === "register" ? 8 : 1} autoComplete={mode === "login" ? "current-password" : "new-password"} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{mode === "login" ? "Sign in" : "Create account"}</button>
      <button type="button" className="quiet" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}>{mode === "login" ? "Create an account instead" : "I already have an account"}</button>
    </form>
  );
}

function Overview() {
  const { data, error } = useLoad("/report");
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p>Loading…</p>;
  const max = Math.max(1, ...data.byDay.map((d) => d.count));
  return (
    <>
      <div className="stats">{Object.entries(data.byStatus).map(([k, n]) => <div className="card" key={k}><b>{n}</b>{STATUS[k]}</div>)}</div>
      <section className="card"><h2>Added in the last 14 days</h2>
        <div className="bars" role="img" aria-label={data.byDay.map((d) => `${d.day}: ${d.count}`).join(", ")}>{data.byDay.map((d) => <i key={d.day} title={`${d.day}: ${d.count}`} style={{ height: `${(d.count / max) * 100}%` }} />)}</div>
      </section>
    </>
  );
}

function Records({ user }) {
  const [q, setQ] = useState(""), [status, setStatus] = useState(""), [page, setPage] = useState(1), [editing, setEditing] = useState(null), [problem, setProblem] = useState("");
  const { data, error, reload } = useLoad(`/records?${new URLSearchParams({ q, status, page })}`);
  const canEdit = user.role !== "member";
  const remove = (r) => confirm(`Delete "${r.title}"?`) && api(`/records/${r.id}`, { method: "DELETE" }).then(reload, (e) => setProblem(e.message));
  return (
    <>
      <div className="toolbar">
        <input type="search" aria-label="Search records" placeholder="Search" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {canEdit && <><a className="button" href="/api/records.csv">Export CSV</a><button className="primary" onClick={() => setEditing({})}>Add record</button></>}
      </div>
      {(error || problem) && <p className="error" role="alert">{error || problem}</p>}
      {editing && <RecordForm record={editing} onClose={(saved) => { setEditing(null); if (saved) reload(); }} />}
      {data && !data.records.length && <p className="card empty">{q || status ? "Nothing matches your search." : "No records yet."}</p>}
      {data?.records.length > 0 && <div className="card table"><table>
        <thead><tr><th>Title</th><th>Status</th><th>Added by</th><th>Date</th><th><span className="sr">Actions</span></th></tr></thead>
        <tbody>{data.records.map((r) => <tr key={r.id}><td>{r.title}</td><td><span className={`tag ${r.status}`}>{STATUS[r.status]}</span></td><td>{r.created_by ?? "Removed user"}</td><td>{new Date(r.created_at).toLocaleDateString()}</td>
          <td className="actions">{canEdit && <button className="quiet" onClick={() => setEditing(r)}>Edit</button>}{user.role === "admin" && <button className="quiet" onClick={() => remove(r)}>Delete</button>}</td></tr>)}</tbody>
      </table></div>}
      {data && data.total > data.size && <div className="toolbar"><button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {Math.ceil(data.total / data.size)}</span><button disabled={page * data.size >= data.total} onClick={() => setPage(page + 1)}>Next</button></div>}
    </>
  );
}

function RecordForm({ record, onClose }) {
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget), file = f.get("file");
    f.delete("file");
    setBusy(true); setError("");
    try {
      const { record: saved } = await api(record.id ? `/records/${record.id}` : "/records", { method: record.id ? "PUT" : "POST", body: Object.fromEntries(f) });
      if (file?.size) await api(`/records/${saved.id}/files?${new URLSearchParams({ name: file.name })}`, { method: "POST", body: new Blob([file]) });
      onClose(true);
    } catch (x) { setError(x.message); setBusy(false); }
  }
  return (
    <form className="card form" onSubmit={submit}>
      <h2>{record.id ? "Edit record" : "Add record"}</h2>
      <label>Title<input name="title" required maxLength={200} defaultValue={record.title} autoFocus /></label>
      <label>Details<textarea name="details" rows={4} defaultValue={record.details} /></label>
      <label>Status<select name="status" defaultValue={record.status ?? "new"}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label>Attach a file (up to 5 MB)<input name="file" type="file" /></label>
      {record.id && <Files id={record.id} />}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="toolbar"><button className="primary" disabled={busy}>Save</button><button type="button" onClick={() => onClose(false)}>Cancel</button></div>
    </form>
  );
}
function Files({ id }) {
  const { data } = useLoad(`/records/${id}/files`);
  return data?.files.length ? <ul>{data.files.map((f) => <li key={f.id}><a href={`/api/files/${f.id}`}>{f.name}</a></li>)}</ul> : null;
}

function Notifications() {
  const { data, error, reload } = useLoad("/notifications");
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p>Loading…</p>;
  if (!data.notifications.length) return <p className="card empty">No notifications yet.</p>;
  return <><div className="toolbar"><button onClick={() => api("/notifications/read", { method: "POST" }).then(reload)}>Mark all as read</button></div><ul className="card list">{data.notifications.map((n) => <li key={n.id} className={n.read ? "" : "unread"}>{n.message}<small>{new Date(n.created_at).toLocaleString()}</small></li>)}</ul></>;
}

function People({ user }) {
  const { data, error, reload } = useLoad("/users"), [problem, setProblem] = useState("");
  const save = (u, change) => api(`/users/${u.id}`, { method: "PATCH", body: { role: u.role, active: u.active, ...change } }).then(reload, (e) => setProblem(e.message));
  return <>{(error || problem) && <p className="error" role="alert">{error || problem}</p>}<div className="card table"><table>
    <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Access</th></tr></thead>
    <tbody>{data?.users.map((u) => <tr key={u.id}><td>{u.name}</td><td>{u.email}</td>
      <td><select aria-label={`Role for ${u.name}`} disabled={u.id === user.id} value={u.role} onChange={(e) => save(u, { role: e.target.value })}><option value="admin">Admin</option><option value="staff">Staff</option><option value="member">Member</option></select></td>
      <td><button className="quiet" disabled={u.id === user.id} onClick={() => save(u, { active: !u.active })}>{u.active ? "Turn off" : "Turn on"}</button></td></tr>)}</tbody>
  </table></div></>;
}
