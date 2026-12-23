import "dotenv/config";
import { DateTime } from "luxon";
import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import path from "node:path";
import fs from "node:fs";
export const root = path.resolve(import.meta.dirname, ".."),
  data = path.resolve(process.env.DATA_DIR || path.join(root, "data"));
export const demo = process.env.DEMO !== "0";
for (const dir of ["uploads", "backups", "outbox"]) fs.mkdirSync(path.join(data, dir), { recursive: true });
export const now = () => Math.floor(Date.now() / 1000),
  zone = "Europe/Kyiv";
export const time = (v = now()) =>
  (typeof v === "number"
    ? DateTime.fromSeconds(v, { zone })
    : DateTime.fromISO(String(v), { zone })
  ).setLocale("uk");
export const day = (v = now()) => time(v).toISODate();
export const plus = (n, date = day()) => time(date).plus({ days: n }).toISODate();
export function formatDate(v, f) {
  if (!v) return "";
  const t = time(v);
  if (!t.isValid) return "";
  if (f === "U") return t.toSeconds();
  return t.toFormat(
    {
      "Y-m-d": "yyyy-MM-dd",
      "H:i": "HH:mm",
      "H:i:s": "HH:mm:ss",
      "j E": "d MMMM",
      "j E, H:i": "d MMMM, HH:mm",
      "j E, D": "d MMMM, ccc",
      l: "cccc",
      "d.m.Y": "dd.MM.yyyy",
      "d.m.Y H:i": "dd.MM.yyyy HH:mm",
    }[f] || f,
  );
}
export const random = (n = 32) => randomBytes(n).toString("hex");
export const number = () => random(6).toUpperCase();
export const digest = (s) => createHash("sha256").update(s).digest("hex");
export function hashPassword(p) {
  ensure(
    typeof p === "string" && p.length >= 8 && p.length <= 128 && !/^\d+$/.test(p),
    "Пароль має містити 8–128 символів і не може складатися тільки з цифр.",
  );
  const salt = random(16);
  return salt + ":" + scryptSync(p, salt, 64).toString("hex");
}
export function matches(p, hash) {
  if (!hash || typeof p !== "string" || p.length > 128) return false;
  const [salt, dig] = hash.split(":");
  return timingSafeEqual(scryptSync(p, salt, 64), Buffer.from(dig, "hex"));
}
export class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function ensure(test, msg = "Некоректні дані.", status = 400) {
  if (!test) throw new Problem(msg, status);
}
export function found(v) {
  ensure(v, "Запис не знайдено.", 404);
  return v;
}
export function integer(v, min = 0, max = 10000000) {
  ensure(typeof v === "number" || (typeof v === "string" && /^-?\d+$/.test(v)), "Очікується ціле число.");
  const n = Number(v);
  ensure(Number.isSafeInteger(n) && n >= min && n <= max, `Допустимий діапазон від ${min} до ${max}.`);
  return n;
}
export function text(v, max = 150, optional = false) {
  const s = typeof v === "string" ? v.trim() : "";
  ensure(
    (optional || s.length) && s.length <= max && !s.includes("\0"),
    "Перевірте текстові поля та довжину значень.",
  );
  return s;
}
export function email(v) {
  const s = text(v, 200).toLowerCase();
  ensure(/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(s), "Перевірте електронну адресу.");
  return s;
}
export function date(v) {
  ensure(typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) && day(v) === v, "Перевірте дату.");
  return v;
}
export const roles = { client: "Глядач", cashier: "Касир", control: "Контролер", admin: "Адміністратор" };
export function person(u) {
  if (!u) return {};
  const { hash, ...rest } = u;
  return {
    ...rest,
    till: ["cashier", "admin"].includes(u.role),
    checker: ["control", "admin"].includes(u.role),
    roleText: roles[u.role],
  };
}
export const statuses = {
  hold: "Бронь",
  paid: "Оплачено",
  cancel: "Скасовано",
  expired: "Час вийшов",
  refund: "Повернено",
};
export const kinds = { std: "Стандарт", vip: "VIP", access: "Для крісла колісного" };
export const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
export const group = (list, key) => Object.groupBy(list, (i) => i[key]);
export const sum = (rows, fn) => rows.reduce((a, r) => a + fn(r), 0);
export function permit(actor, ...allowed) {
  ensure(actor?.id && allowed.includes(actor.role), "Недостатньо прав.", 403);
}
