import { useCallback, useEffect, useState } from "react";

export async function api(path, { method = "GET", body } = {}) {
  const raw = body instanceof Blob;
  const r = await fetch(`/api${path}`, { method, headers: body ? { "content-type": raw ? "application/octet-stream" : "application/json" } : {}, body: raw ? body : body && JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error ?? "Could not reach the server");
  return data;
}
export function useLoad(path) {
  const [state, set] = useState({ data: null, error: null });
  const reload = useCallback(() => api(path).then((data) => set({ data, error: null }), (e) => set((s) => ({ ...s, error: e.message }))), [path]);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload };
}
