import { data } from "./common.js";
import fs from "node:fs";
import path from "node:path";

const folder = path.join(data, "outbox");
const names = fs.readdirSync(folder).sort().reverse().slice(0, 5);
if (!names.length) console.log("Листів ще немає.");
for (const name of names) {
  const file = path.join(folder, name, "letter.txt");
  if (fs.existsSync(file)) console.log("\n" + fs.readFileSync(file, "utf8") + "\n");
}
