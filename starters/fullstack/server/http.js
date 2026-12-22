export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function text(value, label, { min = 1, max = 500 } = {}) {
  const v = typeof value === "string" ? value.trim() : "";
  if (v.length < min) throw new HttpError(400, min > 1 ? `${label} needs at least ${min} characters` : `${label} is required`);
  if (v.length > max) throw new HttpError(400, `${label} is too long`);
  return v;
}
export function id(value) {
  if (!/^\d{1,15}$/.test(value)) throw new HttpError(404, "Not found");
  return Number(value);
}
