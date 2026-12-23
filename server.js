import { spawn } from "node:child_process";
import { app, url, errors } from "./src/web.js";
import { initialize, db, expire, close } from "./src/db.js";
import "./src/auth.js";
import "./src/routes.js";
import "./src/admin.js";
import "./src/reports.js";
import { backup } from "./src/backup.js";
import { day } from "./src/common.js";
errors();
await initialize();
await backup();
let saved = day();
const timer = setInterval(async () => {
  try {
    await db(expire);
    if (day() !== saved) {
      await backup();
      saved = day();
    }
  } catch (e) {
    console.error(e.message);
  }
}, 10000);
timer.unref();
app.on("ready", () => {
  if (
    process.env.KADR_OPEN === "1" &&
    process.platform === "win32" &&
    /^http:[/][/]127[.]0[.]0[.]1:[0-9]+$/.test(url)
  )
    spawn("explorer.exe", [url], { stdio: "ignore", detached: true }).unref();
});
const server = app.listen(Number(process.env.PORT || 3000), process.env.HOST || "127.0.0.1", () => {
  console.log("КАДР працює на " + url);
  app.emit("ready");
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    clearInterval(timer);
    server.close(async () => {
      await close();
      process.exit(0);
    });
  });
