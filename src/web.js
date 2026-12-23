import express from "express";
import multer from "multer";
import cookieParser from "cookie-parser";
import nunjucks from "nunjucks";
import fs from "node:fs";
import path from "node:path";
import { db, expire } from "./db.js";
import {
  person,
  now,
  time,
  random,
  digest,
  root,
  data,
  demo,
  formatDate,
  ensure,
  permit,
  Problem,
} from "./common.js";
import { sendMail } from "./documents.js";

export const app = express(),
  url = process.env.BASE_URL || "http://127.0.0.1:" + (process.env.PORT || 3000);
const templates = nunjucks.configure(path.join(root, "views"), {
  autoescape: true,
  express: app,
  noCache: demo,
});
templates.addFilter("date", formatDate);
templates.addFilter("firstThree", (rows) => rows.slice(0, 3));
templates.addFilter("truncatechars", (v, n) => (v?.length > n ? v.slice(0, n - 1) + "…" : v));
templates.addFilter("floatformat", (v, n) => Number(v).toFixed(n));
templates.addFilter("urlencode", (v) => encodeURIComponent(v ?? ""));
app.disable("x-powered-by");
app.set("query parser", "simple");
app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "DENY");
  res.set("Referrer-Policy", "same-origin");
  res.set(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-src https://www.openstreetmap.org; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  );
  next();
});
app.use("/static", express.static(path.join(root, "static")));
app.use("/uploads", express.static(path.join(data, "uploads")));
app.use(
  cookieParser(),
  express.urlencoded({ extended: false, limit: "64kb" }),
  express.json({ limit: "64kb" }),
);
const parse = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: 5 * 1024 * 1024, fields: 100 },
}).single("image");
app.use((req, res, next) => (req.is("multipart/form-data") ? parse(req, res, next) : next()));
const cookie = {
  httpOnly: true,
  sameSite: "lax",
  secure: url.startsWith("https:"),
  maxAge: 604800000,
  path: "/",
};
async function createSession(q, userId = null) {
  const id = random(),
    sid = digest(id),
    csrf = random();
  const session = await q.save("sessions", { sid, user_id: userId, csrf, expires: now() + 604800 });
  return { id, session };
}
export function upload(file, fallback = "") {
  if (!file) return fallback;
  const bytes = file.buffer;
  const type =
    bytes.subarray(0, 3).toString("hex") === "ffd8ff"
      ? "jpg"
      : bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
        ? "png"
        : bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP"
          ? "webp"
          : "";
  ensure(type, "Додайте JPG, PNG або WebP розміром до 5 МБ.");
  const name = random(16) + "." + type;
  fs.writeFileSync(path.join(data, "uploads", name), bytes);
  return "/uploads/" + name;
}
export const view = (template, vars = {}) => ({ template, vars });
export const go = (redirect, message) => ({ redirect, message });
export const json = (value) => ({ json: value });
export const file = (content, mime, filename) => ({ content, mime, filename });
export const field = (name, label, type = "text", value = "", required = true, options = []) => ({
  name,
  label,
  type,
  value,
  required,
  options,
});
export function route(method, pattern, roles, handle) {
  app[method](pattern, async (req, res) => {
    const mails = [];
    res.set("Cache-Control", "no-store");
    const result = await db(async (q) => {
      await expire(q);
      let session = await q.one("SELECT * FROM sessions WHERE sid=?", digest(req.cookies.kadr || ""));
      const b = req.body || {};
      if (method === "post")
        ensure(session && b._csrf && session.csrf === b._csrf, "Сесія завершена. Оновіть сторінку.", 403);
      let newCookie;
      async function rotate(id) {
        if (session) await q.all("DELETE FROM sessions WHERE sid=?", session.sid);
        const next = await createSession(q, id);
        session = next.session;
        newCookie = next.id;
      }
      if (!session) await rotate();
      const user = person(
        session.user_id
          ? await q.one("SELECT * FROM users WHERE id=? AND blocked=0 AND verified=1", session.user_id)
          : null,
      );
      if (session.user_id && !user.id) await rotate();
      if (roles && !user.id)
        return { ...go("/login/?next=" + encodeURIComponent(req.originalUrl)), newCookie };
      if (Array.isArray(roles)) permit(user, ...roles);
      const flash = session.flash;
      if (flash) await q.all("UPDATE sessions SET flash=NULL WHERE sid=?", session.sid);
      const result = await handle({ q, user, b, query: req.query, params: req.params, req, rotate, mails });
      if (result.message) await q.all("UPDATE sessions SET flash=? WHERE sid=?", result.message, session.sid);
      return {
        ...result,
        newCookie,
        base: {
          request: { path: req.path },
          year: time().year,
          csrf: session.csrf,
          user,
          demo,
          localmail: !process.env.SMTP_HOST,
          messages: flash ? [{ text: flash, tags: "success" }] : [],
        },
      };
    });
    if (result.newCookie) res.cookie("kadr", result.newCookie, cookie);
    for (const message of mails)
      try {
        await sendMail(message);
      } catch (e) {
        console.error("Пошта", e.message);
      }
    if (result.redirect) return res.redirect(303, result.redirect);
    if (result.json !== undefined) return res.json(result.json);
    if (result.content) {
      if (result.filename) res.attachment(result.filename);
      res.type(result.mime);
      return res.send(result.content);
    }
    res.render(result.template + ".njk", { ...result.base, ...result.vars });
  });
}
export function errors() {
  app.use((_req, res) => res.status(404).render("404.njk"));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    let status = err instanceof Problem ? err.status : 500;
    let msg = err instanceof Problem ? err.message : "Сталася помилка. Повторіть дію.";
    if (err instanceof multer.MulterError) {
      status = 400;
      msg = "Перевірте розмір зображення. Максимум 5 МБ.";
    }
    if (err.code === "23505" || err.message.includes("UNIQUE constraint")) {
      status = 409;
      msg = "Такий запис уже існує.";
    }
    if (status === 500) console.error(err);
    res.status(status);
    if (req.body?.action === "quote" || req.headers["x-requested-with"] === "fetch")
      return res.json({ error: msg });
    res.render("error.njk", { status, msg, year: time().year });
  });
}
