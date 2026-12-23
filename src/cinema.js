import {
  day,
  time,
  now,
  ensure,
  integer,
  found,
  group,
  kinds,
  formatDate,
  sum,
  person,
  statuses,
} from "./common.js";

export async function setGenres(q, id, names) {
  await q.all("DELETE FROM movie_genres WHERE movie_id=?", id);
  for (const name of new Set(names)) {
    ensure(name && name.length <= 50, "Перевірте назву жанру.");
    await q.all("INSERT INTO genres(name) VALUES(?) ON CONFLICT(name) DO NOTHING", name);
    await q.all("INSERT INTO movie_genres(movie_id,genre_id) SELECT ?,id FROM genres WHERE name=?", id, name);
  }
}
export async function saveHall(q, values, id) {
  if (id) {
    const existing = found(await q.one("SELECT * FROM halls WHERE id=?", id));
    const upcoming = await q.all(
      "SELECT fmt FROM shows WHERE hall_id=? AND ends>? AND canceled=0",
      id,
      now(),
    );
    ensure(
      upcoming.every((s) => values.formats.split(",").includes(s.fmt)),
      "Цей формат є в розкладі.",
    );
    if (values.row_count !== existing.row_count || values.cols !== existing.cols) {
      ensure(
        !(await q.one("SELECT 1 FROM lines l JOIN seats s ON s.id=l.seat_id WHERE s.hall_id=?", id)),
        "Зал має історію бронювань. Створіть новий зал.",
      );
      await q.all(
        "DELETE FROM seats WHERE hall_id=? AND (row_no>? OR num>?)",
        id,
        values.row_count,
        values.cols,
      );
    }
  }
  const hall = await q.save("halls", values, id);
  for (let r = 1; r <= hall.row_count; r++)
    for (let c = 1; c <= hall.cols; c++) {
      const kind = r === hall.row_count ? "vip" : r === 1 && c < 3 ? "access" : "std";
      await q.all(
        "INSERT INTO seats(hall_id,row_no,num,kind) VALUES(?,?,?,?) ON CONFLICT(hall_id,row_no,num) DO NOTHING",
        hall.id,
        r,
        c,
        kind,
      );
    }
  return hall;
}
export async function saveShow(q, v, id) {
  const m = found(await q.one("SELECT * FROM movies WHERE id=?", v.movie_id)),
    h = found(await q.one("SELECT * FROM halls WHERE id=?", v.hall_id));
  if (id) {
    const old = found(await q.one("SELECT * FROM shows WHERE id=?", id));
    ensure(
      !old.canceled &&
        old.starts > now() &&
        !(await q.one("SELECT 1 FROM orders WHERE show_id=? AND status IN ('hold','paid')", id)),
      "Не можна змінити завершений сеанс або сеанс з активними замовленнями.",
    );
  }
  ensure(!h.closed && h.formats.split(",").includes(v.fmt), "Зал закрито або формат недоступний.");
  ensure(
    v.starts > now() && m.status === "now" && day(v.starts) >= m.premiere,
    "Перевірте початок та дату прокату.",
  );
  v.ends = v.starts + 60 * m.duration;
  v.available = v.ends + 60 * v.cleanup;
  const clash = await q.one(
    "SELECT available FROM shows WHERE hall_id=? AND id<>? AND canceled=0 AND starts<? AND available>?",
    h.id,
    id || 0,
    v.available,
    v.starts,
  );
  ensure(
    !clash,
    "Зал зайнятий з урахуванням прибирання до " + formatDate(clash?.available, "d.m.Y H:i") + ".",
  );
  return q.save("shows", v, id);
}
export function seatRow(x) {
  return { ...x, label: `Ряд ${x.row_no} · Місце ${x.num}`, kindText: kinds[x.kind] };
}
export function seatPrices(s, tariffs) {
  const t = time(s.starts);
  const extra = sum(tariffs, (x) =>
    x.weekdays.includes(String(t.weekday)) && x.hour_from <= t.hour && x.hour_to > t.hour
      ? x.extra + (s.fmt === "3D" ? x.three_d : 0)
      : 0,
  );
  return {
    std: Math.max(1, s.base + extra),
    vip: Math.max(1, s.premium + extra),
    access: Math.max(1, s.base + extra - 30),
  };
}
export function moviePicture(m) {
  const cover = m.poster || (m.artwork ? "/static/img/p" + m.artwork + ".jpg" : "/static/logo.svg");
  return {
    ...m,
    cover,
    banner: m.backdrop || (m.artwork ? "/static/img/b" + m.artwork + ".jpg" : cover),
    cast: m.actors,
    runtime:
      (m.duration >= 60 ? Math.floor(m.duration / 60) + " год " : "") +
      String(m.duration % 60).padStart(2, "0") +
      " хв",
    statusText: { now: "У прокаті", soon: "Незабаром", archive: "Архів" }[m.status],
  };
}
export function describe(s, m, h, tariffs = []) {
  const prices = seatPrices(s, tariffs);
  return {
    ...s,
    movie: m,
    hall: h,
    prices,
    start: s.starts,
    end: s.ends,
    label: m.title + " · " + h.name + " · " + formatDate(s.starts, "d.m.Y H:i"),
    price: prices.std,
    free: s.capacity - s.taken,
  };
}
export async function program(q, user = {}) {
  const movies = (await q.all("SELECT * FROM movies WHERE status<>'archive' ORDER BY id")).map(moviePicture);
  const halls = (await q.all("SELECT * FROM halls ORDER BY id")).map((h) => ({
    ...h,
    rows: h.row_count,
    cover: h.picture || "/static/img/hall1.jpg",
  }));
  const tariffs = await q.all("SELECT * FROM tariffs");
  const genres = await q.all("SELECT * FROM genres ORDER BY name");
  const tags = group(
    await q.all("SELECT mg.*,g.name FROM movie_genres mg JOIN genres g ON mg.genre_id=g.id ORDER BY g.id"),
    "movie_id",
  );
  const liked = await q.all("SELECT movie_id FROM favorites WHERE user_id=?", user.id || 0);
  const sales = await q.all(
    "SELECT s.movie_id,count(*) AS sold FROM shows s JOIN lines l ON l.show_id=s.id JOIN orders o ON o.id=l.order_id WHERE o.status='paid' GROUP BY s.movie_id",
  );
  for (const m of movies) {
    m.genres = tags[m.id] || [];
    m.tags = m.genres.map((g) => g.name).join(", ");
    m.liked = liked.some((f) => f.movie_id === m.id);
    m.sales = sales.find((s) => s.movie_id === m.id)?.sold || 0;
  }
  const slots = await q.all(
    `SELECT s.*,
 (SELECT COUNT(*) FROM seats a WHERE a.hall_id=s.hall_id AND a.blocked=0) AS capacity,
 (SELECT COUNT(*) FROM lines l WHERE l.show_id=s.id AND active=1) AS taken
 FROM shows s JOIN halls h ON h.id=s.hall_id JOIN movies m ON m.id=s.movie_id
 WHERE s.starts>? AND s.canceled=0 AND h.closed=0 AND m.status='now' ORDER BY s.starts,s.id`,
    now(),
  );
  const entries = slots.map((s) =>
    describe(
      s,
      movies.find((m) => m.id === s.movie_id),
      halls.find((h) => h.id === s.hall_id),
      tariffs,
    ),
  );
  const films = movies.map((m) => card(m, entries));
  return { films, halls, entries, genres, formats: ["2D", "3D", "IMAX"] };
}
export function card(m, entries) {
  const times = entries.filter((s) => s.movie_id === m.id);
  return {
    ...m,
    times: times.filter((t) => day(t.start) === day(times[0].start)),
    low: Math.min(...times.map((t) => t.price)),
    formats: [...new Set(times.map((t) => t.fmt))].join(", "),
  };
}
export async function getShow(q, id) {
  const s = found(await q.one("SELECT * FROM shows WHERE id=?", id));
  const h = await q.one("SELECT * FROM halls WHERE id=?", s.hall_id),
    m = moviePicture(await q.one("SELECT * FROM movies WHERE id=?", s.movie_id));
  return describe(s, m, h, await q.all("SELECT * FROM tariffs"));
}
export function isOpen(s) {
  ensure(
    !s.canceled && !s.hall.closed && s.movie.status === "now" && s.starts > now(),
    "Продаж на цей сеанс закрито.",
  );
}
export async function places(q, s) {
  const list = await q.all(
    "SELECT a.*,o.status FROM seats a LEFT JOIN lines l ON l.seat_id=a.id AND l.show_id=? AND l.active=1 LEFT JOIN orders o ON l.order_id=o.id WHERE hall_id=? ORDER BY row_no,num",
    s.id,
    s.hall.id,
  );
  return list.map((x) => ({
    ...seatRow(x),
    price: s.prices[x.kind],
    state: x.status || (x.blocked ? "blocked" : x.kind),
  }));
}
export async function getOrder(q, code, actor) {
  const o = found(await q.one("SELECT * FROM orders WHERE code=?", code));
  if (actor) ensure(actor.till || o.user_id === actor.id, "Замовлення іншого глядача.", 403);
  o.show = await getShow(q, o.show_id);
  o.user = person(await q.one("SELECT * FROM users WHERE id=?", o.user_id));
  o.statusText = statuses[o.status];
  const lines = await q.all(
    "SELECT l.*,s.row_no,s.num,s.kind,t.code,t.price AS paidprice,t.used FROM lines l JOIN seats s ON s.id=l.seat_id LEFT JOIN tickets t ON t.line_id=l.id WHERE l.order_id=? ORDER BY s.row_no,s.num",
    o.id,
  );
  o.lines = lines.map((l) => ({
    ...l,
    seat: seatRow(l),
    ticket: l.code
      ? {
          code: l.code,
          price: l.paidprice,
          used: l.used,
          status: !l.active
            ? "Повернено"
            : l.used
              ? "Використано"
              : o.show.ends <= now()
                ? "Сеанс завершено"
                : "Дійсний",
        }
      : null,
  }));
  o.items = await q.all("SELECT * FROM items WHERE order_id=?", o.id);
  o.payment = await q.one("SELECT * FROM payments WHERE order_id=?", o.id);
  return o;
}
export async function orderList(q, uid) {
  const rows = await q.all(
    `SELECT o.*,u.email,m.title,s.starts,h.name FROM orders o JOIN users u ON u.id=o.user_id JOIN shows s ON s.id=o.show_id JOIN movies m ON m.id=s.movie_id JOIN halls h ON h.id=s.hall_id ${uid ? "WHERE o.user_id=?" : ""} ORDER BY o.created DESC,o.id DESC`,
    ...(uid ? [uid] : []),
  );
  return rows.map((o) => ({
    ...o,
    user: { email: o.email },
    statusText: statuses[o.status],
    show: { movie: { title: o.title }, hall: { name: o.name }, start: o.starts },
  }));
}
