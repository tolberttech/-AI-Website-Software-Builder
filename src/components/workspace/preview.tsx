"use client";
import { ArrowDown, ArrowUp, CopyPlus, ExternalLink, ImageUp, Monitor, MousePointerClick, Play, RotateCw, Smartphone, Square, Tablet, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, attempt } from "@/lib/client";
import { Stages } from "./chat";
import type { Workspace } from "./use-project";

export type Element = { page: string | null; index: number | null; tag: string; text: string | null; html: string; attrs: { href: string | null; src: string | null; alt: string | null }; parents: { index: number; tag: string; id: string }[]; style: Record<string, string>; rev: number };
type Device = "desktop" | "tablet" | "mobile";
const WIDTH = { desktop: "100%", tablet: "820px", mobile: "390px" }, DEVICES = [["desktop", Monitor], ["tablet", Tablet], ["mobile", Smartphone]] as const;

export function Preview({ id, ws, selected, setSelected, onError }: { id: string; ws: Workspace; selected: Element | null; setSelected: (e: Element | null) => void; onError: (m: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null), { data } = ws, [device, setDevice] = useState<Device>("desktop"), [edit, setEdit] = useState(false), [nonce, setNonce] = useState(0), path = useRef("/"), reselect = useRef<number | null>(null);
  const p = data?.project, app = p?.runtime !== "STATIC", origin = p ? new URL(p.previewUrl).origin : "", rev = p?.rev ?? 0, running = data?.sandbox?.status === "RUNNING", building = data?.build && ["QUEUED", "RUNNING"].includes(data.build.status), canEdit = data?.access !== "view";
  const post = useCallback((m: object) => frame.current?.contentWindow?.postMessage({ aib: 1, ...m }, origin), [origin]);
  const refs = useRef({ edit, rev, setSelected, onError });
  useEffect(() => { refs.current = { edit, rev, setSelected, onError }; });
  useEffect(() => {
    if (!origin) return;
    const on = (e: MessageEvent) => {
      if (e.origin !== origin || e.source !== frame.current?.contentWindow || !e.data?.aib) return;
      const r = refs.current;
      if (e.data.type === "ready") { path.current = String(e.data.path || "/"); post({ type: "edit", on: r.edit }); if (reselect.current !== null) { post({ type: "select", index: reselect.current }); reselect.current = null; } }
      if (e.data.type === "selected") r.setSelected({ ...e.data.element, page: e.data.page, rev: r.rev });
      if (e.data.type === "error") r.onError(String(e.data.message).slice(0, 500));
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, [origin, post]);
  useEffect(() => { post({ type: "edit", on: edit }); if (!edit) refs.current.setSelected(null); }, [edit, post]);

  // Websites follow every change. Applications change when a new build is running.
  const version = app ? `${data?.sandbox?.status}-${data?.sandbox?.rev}` : String(rev);
  const src = p ? `${origin}${path.current.startsWith("/") ? path.current : "/"}` : undefined;
  const run = () => attempt(() => api(`/projects/${id}/build`, "POST")).then(() => ws.refresh());
  return (
    <div className="flex h-full min-h-0 flex-col bg-secondary/50">
      <div className="flex flex-wrap items-center gap-1 border-b bg-card px-2 py-1.5">
        <div role="group" aria-label="Screen size" className="flex">{DEVICES.map(([d, I]) => <Button key={d} size="icon-sm" variant={device === d ? "secondary" : "ghost"} aria-pressed={device === d} aria-label={d} className="capitalize" onClick={() => setDevice(d)}><I /></Button>)}</div>
        <Button size="icon-sm" variant="ghost" aria-label="Reload preview" onClick={() => setNonce(nonce + 1)}><RotateCw /></Button>
        {canEdit && (!app || running) && <Button size="sm" variant={edit ? "default" : "ghost"} aria-pressed={edit} onClick={() => setEdit(!edit)}><MousePointerClick />Edit</Button>}
        <span className="flex-1" />
        {app && canEdit && (building ? <span className="px-2 text-sm text-muted-foreground" role="status">Building…</span> : <Button size="sm" variant={running && data?.sandbox?.rev === rev ? "ghost" : "default"} onClick={run}><Play />{running ? (data?.sandbox?.rev === rev ? "Rebuild" : "Update preview") : "Run"}</Button>)}
        {app && running && canEdit && <Button size="icon-sm" variant="ghost" aria-label="Stop the application" onClick={() => attempt(() => api(`/projects/${id}/stop`, "POST"), "Stopping the application")}><Square /></Button>}
        {p && <Button size="icon-sm" variant="ghost" asChild><a href={p.previewUrl} target="_blank" rel="noreferrer" aria-label="Open preview in a new tab"><ExternalLink /></a></Button>}
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-auto">
          {app && !running ? <div className="grid h-full place-content-center gap-4 p-8 text-center"><h2 className="text-xl font-semibold">{building || data?.sandbox?.status === "STARTING" ? "Building your application" : data?.sandbox?.status === "ERROR" ? "The last build failed" : "Run your application to see it"}</h2>
              {data?.sandbox?.status === "ERROR" && !building && <p className="max-w-md text-destructive">{data.sandbox.error}</p>}
              {data?.build && (building || data.sandbox?.status === "ERROR") ? <div className="justify-self-center text-left"><Stages stages={data.build.stages} /></div> : <p className="max-w-md text-muted-foreground">It is installed, built, tested and started in its own sandbox with a PostgreSQL database.</p>}</div>
            : p && <iframe key={`${version}-${nonce}`} ref={frame} title="Preview" src={src} sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-modals allow-downloads" className="mx-auto block h-full border-x bg-white transition-[width]" style={{ width: WIDTH[device], maxWidth: "100%" }} />}
        </div>
        {edit && selected && <Inspector key={`${selected.page}-${selected.index}-${selected.rev}`} id={id} el={selected} device={device} isStatic={!app} close={() => setSelected(null)} pick={(i) => post({ type: "select", index: i })} done={(i) => { reselect.current = i; setSelected(null); void ws.refresh(); }} />}
      </div>
    </div>
  );
}

const STYLE: [prop: string, label: string, kind: "color" | "text" | string[]][] = [["color", "Text colour", "color"], ["background-color", "Background", "color"], ["font-size", "Text size", "text"], ["font-weight", "Weight", ["400", "500", "600", "700", "800"]], ["text-align", "Align", ["left", "center", "right"]], ["width", "Width", "text"], ["height", "Height", "text"], ["padding", "Inner space", "text"], ["margin", "Outer space", "text"], ["border-radius", "Corners", "text"], ["display", "Show", ["block", "inline-block", "flex", "grid", "none"]]];
const hex = (c: string) => { const m = c.match(/[\d.]+/g)?.map(Number); return m && (m[3] ?? 1) > 0 ? `#${m.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}` : "#ffffff"; };
const SECTIONS: Record<string, string> = {
  "Text": `<section>\n  <h2>New section</h2>\n  <p>Write something here.</p>\n</section>`,
  "Three cards": `<section>\n  <h2>New section</h2>\n  <ul class="cards">\n    <li><h3>First</h3><p>Describe it.</p></li>\n    <li><h3>Second</h3><p>Describe it.</p></li>\n    <li><h3>Third</h3><p>Describe it.</p></li>\n  </ul>\n</section>`,
  "Contact form": `<section>\n  <h2>Contact us</h2>\n  <form method="post" action="/__forms/contact">\n    <label>Name<input name="name" required></label>\n    <label>Email<input name="email" type="email" required></label>\n    <label>Message<textarea name="message" rows="5"></textarea></label>\n    <button type="submit">Send</button>\n  </form>\n</section>`,
};

function Inspector({ id, el, device, isStatic, close, pick, done }: { id: string; el: Element; device: Device; isStatic: boolean; close: () => void; pick: (i: number) => void; done: (i: number | null) => void }) {
  const [text, setText] = useState(el.text ?? ""), [attrs, setAttrs] = useState({ href: el.attrs.href ?? "", src: el.attrs.src ?? "", alt: el.attrs.alt ?? "" }), [styles, setStyles] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const direct = isStatic && el.index !== null && el.page, inSection = el.tag === "section" ? el.index : el.parents.find((x) => x.tag === "section")?.index;
  const save = async (edit: object, keep: number | null = el.index) => { setBusy(true); if (await attempt(() => api(`/projects/${id}/visual`, "POST", { path: el.page, rev: el.rev, edit }))) done(keep); setBusy(false); };
  const upload = async (f: File) => { setBusy(true); await attempt(async () => { const { path } = await api<{ path: string }>(`/projects/${id}/upload?${new URLSearchParams({ name: f.name })}`, "POST", f); const up = "../".repeat(el.page!.split("/").length - 1); await api(`/projects/${id}/visual`, "POST", { path: el.page, rev: el.rev + 1, edit: { op: "attrs", index: el.index, attrs: { src: up + path } } }); done(el.index); }); setBusy(false); };
  return (
    <aside aria-label="Edit element" className="w-72 shrink-0 overflow-y-auto border-l bg-card p-4 max-md:absolute max-md:inset-x-0 max-md:bottom-0 max-md:z-20 max-md:max-h-[55%] max-md:w-full max-md:border-t">
      <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Edit &lt;{el.tag}&gt;</h2><Button size="icon-sm" variant="ghost" aria-label="Close" onClick={close}><X /></Button></div>
      {!direct ? <p className="text-sm text-muted-foreground">{isStatic ? "A script draws this part of the page, so it cannot be edited directly. " : "This application is built from code. "}Describe the change in the chat; the AI knows what you selected.</p> : (
        <div className="grid gap-5">
          {el.parents.length > 0 && <div className="flex flex-wrap gap-1 text-xs"><span className="text-muted-foreground">Select outer:</span>{el.parents.slice(0, 4).map((x) => <button key={x.index} className="rounded bg-muted px-1.5 hover:bg-accent" onClick={() => pick(x.index)}>{x.id ? `#${x.id}` : x.tag}</button>)}</div>}
          {el.text !== null && !["img", "input", "svg", "hr", "br"].includes(el.tag) && <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void save({ op: "text", index: el.index, text }); }}><Label htmlFor="v-text">Text</Label><Textarea id="v-text" rows={3} value={text} onChange={(e) => setText(e.target.value)} /><Button size="sm" disabled={busy || text === el.text}>Save text</Button></form>}
          {el.tag === "a" && <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void save({ op: "attrs", index: el.index, attrs: { href: attrs.href } }); }}><Label htmlFor="v-href">Link to</Label><Input id="v-href" value={attrs.href} onChange={(e) => setAttrs({ ...attrs, href: e.target.value })} /><Button size="sm" disabled={busy || attrs.href === el.attrs.href}>Save link</Button></form>}
          {el.tag === "img" && <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void save({ op: "attrs", index: el.index, attrs: { src: attrs.src, alt: attrs.alt } }); }}><Label htmlFor="v-file"><ImageUp className="size-4" />Replace image</Label><Input id="v-file" type="file" accept="image/*" disabled={busy} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /><Label htmlFor="v-src">Image address</Label><Input id="v-src" value={attrs.src} onChange={(e) => setAttrs({ ...attrs, src: e.target.value })} /><Label htmlFor="v-alt">Description for screen readers</Label><Input id="v-alt" value={attrs.alt} onChange={(e) => setAttrs({ ...attrs, alt: e.target.value })} /><Button size="sm" disabled={busy}>Save image</Button></form>}
          <form className="grid gap-2.5" onSubmit={(e) => { e.preventDefault(); void save({ op: "style", index: el.index, device, styles }); }}>
            <h3 className="text-sm font-semibold">Style</h3><p className="text-xs text-muted-foreground">{device === "desktop" ? "Applies to all screens. Choose tablet or mobile above to change only those." : `Applies to ${device} screens${device === "tablet" ? " and smaller" : ""} only.`}</p>
            {STYLE.map(([prop, label, kind]) => { const v = styles[prop] ?? "", now = el.style[prop] ?? "", set = (x: string) => setStyles({ ...styles, [prop]: x }), fid = `v-${prop}`; return <div key={prop} className="grid grid-cols-[6.5rem_1fr] items-center gap-2"><Label htmlFor={fid} className="text-xs font-normal">{label}</Label>
              {kind === "color" ? <input id={fid} type="color" value={v || hex(now)} onChange={(e) => set(e.target.value)} className="h-8 w-full rounded border bg-transparent p-1" /> : kind === "text" ? <Input id={fid} value={v} placeholder={now} onChange={(e) => set(e.target.value)} className="h-8" /> : <select id={fid} value={v} onChange={(e) => set(e.target.value)} className="h-8 rounded-md border bg-transparent px-2 text-sm"><option value="">{now || "Default"}</option>{(kind as string[]).map((o) => <option key={o} value={o}>{o === "none" ? "Hidden" : o}</option>)}</select>}</div>; })}
            <Button size="sm" disabled={busy || !Object.keys(styles).length}>Apply style</Button></form>
          <div className="grid gap-2"><h3 className="text-sm font-semibold">Arrange</h3><div className={cn("grid grid-cols-2 gap-2")}>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => save({ op: "move", index: el.index, direction: "up" }, null)}><ArrowUp />Earlier</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => save({ op: "move", index: el.index, direction: "down" }, null)}><ArrowDown />Later</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => save({ op: "duplicate", index: el.index })}><CopyPlus />Duplicate</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => save({ op: "delete", index: el.index }, null)}><Trash2 />Remove</Button></div></div>
          {inSection !== undefined && inSection !== null && <div className="grid gap-2"><h3 className="text-sm font-semibold">Add a section below</h3>{Object.entries(SECTIONS).map(([n, html]) => <Button key={n} size="sm" variant="outline" disabled={busy} onClick={() => save({ op: "insert", index: inSection, html }, null)}>{n}</Button>)}</div>}
        </div>)}
    </aside>
  );
}
