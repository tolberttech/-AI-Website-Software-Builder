import fs from "node:fs/promises";
import pg from "pg";

// Identity columns are bigint, which pg returns as strings by default.
pg.types.setTypeParser(20, Number);

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 8 });
export const query = (text, params) => pool.query(text, params);

/** Applies each new file in migrations/ once, in name order, inside a transaction. */
export async function migrate() {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(727272)");
    await client.query("CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await client.query("SELECT name FROM _migrations")).rows.map((r) => r.name));
    const dir = new URL("../migrations/", import.meta.url);
    for (const name of (await fs.readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(name)) continue;
      try {
        await client.query("BEGIN");
        await client.query(await fs.readFile(new URL(name, dir), "utf8"));
        await client.query("INSERT INTO _migrations (name) VALUES ($1)", [name]);
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${name} failed: ${e.message}`);
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(727272)").catch(() => {});
    client.release();
  }
}

/** Runs fn inside a transaction. */
export async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
