import { data, day, now } from "./common.js";
import { db, close } from "./db.js";
import { DatabaseSync, backup as copy } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
export async function backup(manual = false) {
  const postgres = !!process.env.DATABASE_URL;
  const out = path.join(
    data,
    "backups",
    day() + (manual ? "-" + now() : "") + (postgres ? ".json" : ".sqlite"),
  );
  if (fs.existsSync(out)) return;
  const tmp = out + ".part";
  if (postgres) {
    const tables = [
      ...fs
        .readFileSync(new URL("./schema.sql", import.meta.url), "utf8")
        .matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g),
    ]
      .map((m) => m[1])
      .filter((t) => !["sessions", "tokens"].includes(t));
    const rows = await db(async (q) => {
      const r = {};
      for (const name of tables) r[name] = await q.all("SELECT * FROM " + name);
      return r;
    });
    fs.writeFileSync(tmp, JSON.stringify(rows));
  } else {
    const src = new DatabaseSync(path.join(data, "kadr.sqlite"), { readOnly: true });
    try {
      await copy(src, tmp);
    } finally {
      src.close();
    }
  }
  fs.renameSync(tmp, out);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await backup(true);
  await close();
}
