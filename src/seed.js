import catalog from "./catalog.json" with { type: "json" };
import { time, now, day, plus, hashPassword, person } from "./common.js";
import { saveShow, saveHall, setGenres, getOrder } from "./cinema.js";
import { bonus, book, pay, quote } from "./sales.js";
import { expire } from "./db.js";

export async function seed(q) {
  await expire(q);
  const fresh =
    !(await q.one("SELECT id FROM users LIMIT 1")) && !(await q.one("SELECT id FROM movies LIMIT 1"));
  if (fresh) {
    for (const [prefix, role, first_name] of [
      ["user", "client", "Віктор"],
      ["cash", "cashier", "Каса"],
      ["check", "control", "Контроль"],
      ["admin", "admin", "Адмін"],
    ]) {
      const u = await q.save("users", {
        email: prefix + "@kadr.test",
        role,
        first_name,
        verified: 1,
        hash: hashPassword("Kadr2026!"),
      });
      if (role === "client") await bonus(q, u.id, 50, "Вітальні бонуси");
    }
    for (const [i, { genres, cast, ...data }] of catalog.entries()) {
      const m = await q.save("movies", {
        ...data,
        actors: cast,
        artwork: i + 1,
        premiere: plus(i < 12 ? -7 : i - 8),
        status: i < 12 ? "now" : "soon",
        cost: 2000,
      });
      await setGenres(q, m.id, genres);
    }
    for (const [i, [row_count, cols]] of [
      [8, 12],
      [7, 10],
      [5, 8],
    ].entries()) {
      const h = await saveHall(q, {
        name: "Зал " + (i + 1),
        row_count,
        cols,
        formats: i ? "2D,3D" : "2D,3D,IMAX",
        picture: "/static/img/hall" + (i + 1) + ".jpg",
      });
      await q.all("UPDATE seats SET blocked=1 WHERE hall_id=? AND row_no=2 AND num=?", h.id, cols);
    }
    for (const [i, [name, price]] of [
      ["Попкорн S · солоний", 65],
      ["Попкорн L · карамель", 105],
      ["Кола · 0,5 л", 50],
      ["Начос із сиром", 95],
      ["Комбо · попкорн і кола", 125],
    ].entries())
      await q.save("products", { name, price, stock: 80, picture: "/static/img/snack" + (i + 1) + ".jpg" });
    for (const [kind, name, percent, detail] of [
      ["code", "Вечір у КАДРІ", 15, "Введіть код під час оформлення."],
      ["morning", "Ранкове кіно", 10, "Усі сеанси до 12:00."],
      ["student", "Студентська", 15, "Адміністратор активує знижку після перевірки студентського."],
      ["birth", "День народження", 25, "Показ у ваш день народження."],
      ["loyal", "Постійний глядач", 5, "Після п’яти оплачених замовлень."],
    ])
      await q.save("offers", {
        kind,
        name,
        percent,
        detail,
        code: kind === "code" ? "KADR15" : null,
        starts: day(),
        ends: plus(365),
      });
    for (const [name, weekdays, hour_from, extra, three_d] of [
      ["Об’ємний формат", "1234567", 0, 0, 30],
      ["Вечірній", "1234567", 18, 20, 0],
      ["Вихідні", "67", 0, 20, 0],
    ])
      await q.save("tariffs", { name, weekdays, hour_from, hour_to: 24, extra, three_d });
  }
  const films = await q.all("SELECT * FROM movies WHERE status='now' AND artwork>0 ORDER BY artwork");
  const halls = await q.all(
    "SELECT * FROM halls WHERE closed=0 AND picture LIKE '/static/img/hall%' ORDER BY id",
  );
  if (!films.length || !halls.length) return;
  const today = day();
  const immediate = Math.floor(now() / 60) * 60 + 1260;
  if (fresh)
    await saveShow(q, {
      movie_id: films[0].id,
      hall_id: halls[0].id,
      starts: immediate,
      fmt: "IMAX",
      base: 150,
      premium: 240,
      cleanup: 15,
    });
  for (let d = 0; d < 8; d++)
    for (const [i, h] of halls.entries()) {
      const date = plus(d, today);
      const first = time(date).toSeconds(),
        last = time(plus(1, date)).toSeconds();
      if (
        !fresh &&
        (await q.one("SELECT 1 FROM shows WHERE hall_id=? AND starts>=? AND starts<?", h.id, first, last))
      )
        continue;
      for (let j = 0; j < 4; j++) {
        const m = films[(j * 3 + i + d * 3) % films.length];
        const starts = time(date)
          .set({ hour: 9 + 4 * j, minute: i * 10 })
          .toSeconds();
        if (
          starts <= now() + 60 ||
          m.premiere > date ||
          (await q.one(
            "SELECT 1 FROM shows WHERE canceled=0 AND hall_id=? AND starts<? AND available>?",
            h.id,
            starts + 60 * (m.duration + 15),
            starts,
          ))
        )
          continue;
        const available = h.formats.split(","),
          fmt = available.includes("IMAX") ? "IMAX" : available.includes("3D") && j % 2 ? "3D" : available[0];
        await saveShow(q, {
          movie_id: m.id,
          hall_id: h.id,
          starts,
          fmt,
          base: i ? 140 : 180,
          premium: 260,
          cleanup: 15,
        });
      }
    }
  if (fresh) {
    const cash = person(await q.one("SELECT * FROM users WHERE role='cashier'"));
    for (const s of await q.all("SELECT * FROM shows WHERE starts>? ORDER BY starts LIMIT 10", now() + 600)) {
      const rows = await q.all(
        "SELECT id FROM seats WHERE hall_id=? AND blocked=0 ORDER BY row_no,num",
        s.hall_id,
      );
      const mid = Math.floor(rows.length / 2);
      const o = await book(
        q,
        cash,
        s.id,
        rows.slice(mid - 2, mid + 1 + (s.id % 5)).map((r) => r.id),
      );
      const { summary } = await quote(q, await getOrder(q, o.code), {});
      await pay(q, cash, o.code, { method: "cash", total: summary.total });
    }
  }
}
