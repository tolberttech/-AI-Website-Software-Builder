"use client";
import CodeMirror, { type Extension } from "@uiw/react-codemirror";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { php } from "@codemirror/lang-php";
import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api, attempt, RequestError, showError } from "@/lib/client";

const lang = (p: string): Extension[] => { const e = p.split(".").pop()!; return ({ html: () => [html()], css: () => [css()], js: () => [javascript({ jsx: true })], mjs: () => [javascript()], jsx: () => [javascript({ jsx: true })], ts: () => [javascript({ typescript: true })], tsx: () => [javascript({ jsx: true, typescript: true })], json: () => [json()], md: () => [markdown()], php: () => [php()], py: () => [python()], sql: () => [sql()] } as Record<string, () => Extension[]>)[e]?.() ?? []; };

export default function CodePane({ id, path, hash, readOnly, onSaved, ask }: { id: string; path: string; hash: string | undefined; readOnly: boolean; onSaved: () => void; ask: (prompt: string) => Promise<void> }) {
  const [file, setFile] = useState<{ hash: string; text: string | null; size: number } | null>(null), [text, setText] = useState(""), [busy, setBusy] = useState(false), dirty = !!file && file.text !== null && text !== file.text, stale = !!file && !!hash && hash !== file.hash;
  const load = () => api(`/projects/${id}/file?${new URLSearchParams({ path })}`).then((f) => { setFile(f); setText(f.text ?? ""); }, showError);
  // Reload when the file changes elsewhere, unless there are unsaved edits here.
  useEffect(() => { if (hash && hash !== file?.hash && !dirty) void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [hash, path]);
  useEffect(() => { if (!dirty) return; const w = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener("beforeunload", w); return () => removeEventListener("beforeunload", w); }, [dirty]);
  async function save() {
    if (!file || !dirty) return;
    setBusy(true);
    try { const r = await api<{ hash: string }>(`/projects/${id}/file`, "PUT", { path, text, baseHash: file.hash }); setFile({ ...file, text, hash: r.hash }); onSaved(); }
    catch (e) { if ((e as RequestError).code === "conflict") showError(new RequestError("This file changed while you were editing. Copy your changes, then load the new version.")); else showError(e); }
    setBusy(false);
  }
  return (
    <div className="flex h-full min-h-0 flex-col bg-card" onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); void save(); } }}>
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5"><span className="min-w-0 flex-1 truncate font-mono text-xs">{path}{dirty && " (not saved)"}</span>
        {stale && dirty && <Button size="sm" variant="outline" onClick={load}>Load new version</Button>}
        {!readOnly && file?.text !== null && <><Button size="sm" variant="ghost" disabled={busy} onClick={() => attempt(() => ask(`Explain what ${path} does, in plain words. Do not change any files.`))}>Explain</Button><Button size="sm" variant="ghost" disabled={busy || dirty} onClick={() => attempt(() => ask(`Check ${path} for mistakes and fix any you find.`))}>Find and fix</Button><Button size="sm" disabled={!dirty || busy} onClick={save}>Save</Button></>}</div>
      {file && file.text === null ? <p className="p-6 text-muted-foreground">This is a binary file ({Math.ceil(file.size / 1024)} KB), so it cannot be edited here.</p>
        : file && <CodeMirror value={text} onChange={setText} readOnly={readOnly} extensions={lang(path)} height="100%" className="min-h-0 flex-1 overflow-auto text-[13px] [&_.cm-editor]:h-full [&_.cm-scroller]:font-mono!" />}
    </div>
  );
}
