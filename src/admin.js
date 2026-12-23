import { route, field, view, go, upload } from "./web.js";
import { profileData, profileFields } from "./auth.js";
import {
  ensure,
  found,
  time,
  day,
  plus,
  integer,
  text,
  now,
  date,
  roles,
  kinds,
  formatDate,
} from "./common.js";
import { saveHall, saveShow, setGenres, seatRow } from "./cinema.js";
import { bonus, stopShow } from "./sales.js";

const sections = {
  movies: "Фільми",
  shows: "Сеанси",
  halls: "Кінозали",
  seats: "Місця",
  users: "Користувачі",
  tariffs: "Тарифи",
  offers: "Акції та коди",
  products: "Кінобар",
  items: "Продажі бару",
  reviews: "Відгуки",
  feedback: "Звернення",
  logs: "Журнал дій",
};
const menu = Object.entries(sections);
const create = new Set(["movies", "shows", "halls", "tariffs", "offers", "products"]);
const readOnly = new Set(["logs", "reviews", "items"]);
const admin = ["admin"];
const formats = ["2D", "3D", "IMAX"];
const offerTypes = {
  code: "Промокод",
  student: "Студентська",
  birth: "День народження",
  morning: "До 12:00",
  loyal: "Після п’яти покупок",
};
const status = { now: "У прокаті", soon: "Незабаром", archive: "Архів" };
function table(k) {
  ensure(Object.hasOwn(sections, k), "Розділ не знайдено.", 404);
  return k;
}
function pick(value, allowed) {
  ensure(allowed.includes(value), "Виберіть значення зі списку.");
  return value;
}
const stamp = (t) => formatDate(t, "d.m.Y H:i");
const options = (a) => a.map((x) => [x, x]);
async function list(q, key) {
  const spec = {
    movies: [
      "Назва,Статус,Тривалість,IMDb",
      "SELECT * FROM movies ORDER BY id DESC",
      (r) => [r.title, status[r.status], r.duration + " хв", r.rating],
    ],
    shows: [
      "Показ,Зал,Початок,Кінець,Зал вільний,Стан",
      `SELECT s.*,m.title,h.name FROM shows s JOIN movies m ON m.id=s.movie_id JOIN halls h ON h.id=s.hall_id ORDER BY s.starts`,
      (r) => [
        r.title + " · " + r.fmt,
        r.name,
        stamp(r.starts),
        stamp(r.ends),
        stamp(r.available),
        r.canceled ? "Скасовано" : r.ends <= now() ? "Архів" : r.starts <= now() ? "Триває" : r.base + " грн",
      ],
    ],
    halls: [
      "Назва,Розмір,Формати,Доступність",
      "SELECT * FROM halls ORDER BY id",
      (r) => [r.name, r.row_count + " × " + r.cols, r.formats, r.closed ? "Закрито" : "Відкрито"],
    ],
    seats: [
      "Зал,Місце,Тип,Стан",
      "SELECT s.*,h.name FROM seats s JOIN halls h ON h.id=s.hall_id ORDER BY s.hall_id,s.row_no,s.num",
      (r) => [r.name, seatRow(r).label, kinds[r.kind], r.blocked ? "Блок" : "Доступне"],
    ],
    users: [
      "Глядач,Пошта,Роль,Бонуси,Стан",
      "SELECT id,email,first_name,last_name,role,balance,blocked,verified FROM users ORDER BY id DESC",
      (r) => [
        r.first_name + " " + r.last_name,
        r.email,
        roles[r.role],
        r.balance,
        r.blocked ? "Блок" : r.verified ? "Активний" : "Очікує",
      ],
    ],
    tariffs: [
      "Тариф,Дні,Час,Доплата,3D",
      "SELECT * FROM tariffs ORDER BY id",
      (r) => [r.name, r.weekdays, r.hour_from + "–" + r.hour_to, r.extra, r.three_d],
    ],
    offers: [
      "Акція,Код,Знижка,Від,До",
      "SELECT * FROM offers ORDER BY id",
      (r) => [r.name, r.code || "—", r.percent + "%", r.starts, r.ends],
    ],
    products: [
      "Назва,Ціна,Запас",
      "SELECT * FROM products ORDER BY id",
      (r) => [r.name, r.price + " грн", r.stock],
    ],
    items: [
      "Замовлення,Назва,Кількість,Сума,Стан",
      "SELECT i.*,o.code,o.status FROM items i JOIN orders o ON i.order_id=o.id ORDER BY i.id DESC",
      (r) => [r.code, r.name, r.qty, r.qty * r.price, r.status === "paid" ? "Оплачено" : "Повернено"],
    ],
    reviews: [
      "Фільм,Автор,Оцінка,Відгук",
      "SELECT r.*,u.email,m.title FROM reviews r JOIN users u ON u.id=r.user_id JOIN movies m ON m.id=r.movie_id ORDER BY r.created DESC",
      (r) => [r.title, r.email, r.score, r.body],
    ],
    feedback: [
      "Час,Автор,Повідомлення,Відповідь",
      "SELECT * FROM feedback ORDER BY id DESC",
      (r) => [stamp(r.created), r.email, r.body, r.answer || "—"],
    ],
    logs: [
      "Час,Працівник,Дія",
      "SELECT l.*,u.email FROM logs l JOIN users u ON u.id=l.user_id ORDER BY l.id DESC",
      (r) => [stamp(r.created), r.email, r.body],
    ],
  };
  const [heads, sql, project] = spec[key];
  return {
    heads: heads.split(","),
    records: (await q.all(sql)).map((r) => ({
      id: r.id,
      values: project(r),
      email: r.email,
      code: r.code,
      hall_id: r.hall_id,
      open: !r.canceled && r.starts > now(),
      canCopy: !r.canceled,
    })),
  };
}
async function editor(q, key, row) {
  const input = (name, label, type = "text", fallback = "", required = true, choices = []) =>
    field(name, label, type, row[name] ?? fallback, required, choices);
  const select = (name, label, options, fallback) => input(name, label, "select", fallback, true, options);
  const num = (name, label, defaultValue = 0) => input(name, label, "number", defaultValue);
  const check = (name, label) => input(name, label, "checkbox", false, false);
  const image = input("image", "Фото до 5 МБ", "file", "", false);
  const name = input("name", "Назва");
  switch (key) {
    case "movies": {
      const tags = row.id
        ? (
            await q.all(
              "SELECT g.name FROM movie_genres mg JOIN genres g ON mg.genre_id=g.id WHERE movie_id=?",
              row.id,
            )
          )
            .map((x) => x.name)
            .join(", ")
        : "";
      return [
        input("title", "Назва"),
        input("original", "Оригінальна назва", "text", "", false),
        input("description", "Сюжет", "textarea"),
        input("genres", "Жанри через кому", "text", tags),
        num("duration", "Тривалість, хв", 120),
        num("year", "Рік", time().year),
        input("country", "Країна", "text", "Україна"),
        input("director", "Режисер"),
        input("actors", "Актори"),
        input("audio", "Озвучення", "text", "Українська"),
        select("age", "Вік", options([0, 6, 12, 16, 18]), 12),
        num("rating", "IMDb", 8),
        num("cost", "Витрати, грн"),
        input("trailer", "Посилання на трейлер", "url", "", false),
        input("premiere", "Початок прокату", "date", day()),
        select("status", "Статус", Object.entries(status), "now"),
        field("image", "Постер, до 5 МБ", "file", "", false),
      ];
    }
    case "halls":
      return [
        name,
        num("row_count", "Рядів", 8),
        num("cols", "Місць у ряді", 12),
        input("formats", "Формати через кому", "text", "2D,3D"),
        check("closed", "Тимчасово закрито"),
        image,
      ];
    case "seats":
      return [select("kind", "Категорія", Object.entries(kinds)), check("blocked", "Заблоковано")];
    case "shows": {
      const films = await q.all("SELECT id,title FROM movies WHERE status='now' ORDER BY title"),
        halls = await q.all("SELECT id,name,formats FROM halls WHERE closed=0 ORDER BY id");
      return [
        select(
          "movie_id",
          "Фільм",
          films.map((m) => [m.id, m.title]),
        ),
        select(
          "hall_id",
          "Зал",
          halls.map((h) => [h.id, h.name + " · " + h.formats]),
        ),
        field(
          "starts",
          "Початок за Києвом",
          "datetime-local",
          time(row.starts ?? now() + 1200).toFormat("yyyy-MM-dd'T'HH:mm"),
        ),
        select("fmt", "Формат", options(formats), "2D"),
        num("base", "Стандарт, грн", 150),
        num("premium", "VIP, грн", 250),
        num("cleanup", "Прибирання, хв", 15),
      ];
    }
    case "users":
      return [
        ...profileFields(row),
        select("role", "Роль", Object.entries(roles)),
        check("verified", "Підтверджена адреса"),
        check("student", "Студентський перевірено"),
        check("blocked", "Заблоковано"),
        num("adjustment", "Коригування балансу, ±"),
      ];
    case "tariffs":
      return [
        name,
        input("weekdays", "Дні тижня від 1 до 7", "text", "1234567"),
        num("hour_from", "Від години"),
        num("hour_to", "До години", 24),
        num("extra", "Зміна ціни, грн"),
        num("three_d", "Доплата за 3D"),
      ];
    case "products":
      return [name, num("price", "Ціна", 100), num("stock", "Запас", 10), image];
    case "offers":
      return [
        name,
        input("detail", "Умови", "textarea"),
        select("kind", "Тип", Object.entries(offerTypes), "code"),
        input("code", "Код для типу «Промокод»", "text", "", false),
        num("percent", "Знижка, %", 10),
        input("starts", "Початок", "date", day()),
        input("ends", "Завершення", "date", plus(30)),
      ];
    case "feedback":
      return [input("answer", "Відповідь на пошту", "textarea")];
  }
}
route("get", "/admin", admin, () => go("/admin/movies/"));
route("get", "/admin/:section", admin, async ({ q, params, query }) => {
  const key = table(params.section),
    { heads, records } = await list(q, key);
  const term = String(query.q || "")
    .trim()
    .toLowerCase();
  const filtered = records.filter(
    (r) =>
      (!query.hall || Number(query.hall) === r.hall_id) && r.values.join(" ").toLowerCase().includes(term),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / 35)),
    page = Math.min(pages, integer(query.page || 1, 1));
  return view("admin", {
    menu,
    key,
    title: sections[key],
    canCreate: create.has(key),
    readOnly: readOnly.has(key),
    heads,
    records: filtered.slice(35 * (page - 1), 35 * page),
    page,
    pages,
    term,
    hall: query.hall || "",
  });
});
route("get", "/admin/:section/:id", admin, async ({ q, params }) => {
  const key = table(params.section),
    id = params.id === "new" ? null : integer(params.id, 1);
  ensure(!readOnly.has(key) && (id || create.has(key)), "Дія недоступна.", 403);
  const row = id ? found(await q.one("SELECT * FROM " + key + " WHERE id=?", id)) : {};
  return view("editor", {
    title: sections[key],
    key,
    id,
    fields: await editor(q, key, row),
    note:
      key === "feedback"
        ? row.body
        : key === "seats"
          ? seatRow(row).label
          : key === "users"
            ? "Бонуси · " + row.balance
            : "",
  });
});
route("post", "/admin/:section/:id", admin, async ({ q, params, user, req, b, mails }) => {
  const key = table(params.section),
    id = params.id === "new" ? null : integer(params.id, 1);
  const old = id ? found(await q.one("SELECT * FROM " + key + " WHERE id=?", id)) : {};
  const action = b.action || "save";
  const back = "/admin/" + key + "/";
  if (action === "delete") {
    ensure(id && ["movies", "reviews", "offers", "tariffs"].includes(key), "Видалення недоступне.");
    if (key === "movies")
      ensure(
        !(await q.one("SELECT o.id FROM orders o JOIN shows s ON o.show_id=s.id WHERE s.movie_id=?", id)),
        "Є замовлення. Перемістіть фільм в архів.",
      );
    await q.all("DELETE FROM " + key + " WHERE id=?", id);
    await q.log(user, "Видалено · " + sections[key] + " № " + id);
    return go(back, "Запис видалено.");
  }
  if (key === "shows" && id && action === "stop") {
    mails.push(...(await stopShow(q, user, id)));
    return go(back, "Сеанс скасовано. Замовлення закрито.");
  }
  if (key === "shows" && id && action === "copy") {
    const d = date(b.date),
      orig = time(old.starts);
    ensure(!old.canceled && d !== day(old.starts), "Перевірте дату копіювання.");
    const sources = b.all
      ? await q.all(
          "SELECT * FROM shows WHERE canceled=0 AND starts>=? AND starts<? ORDER BY starts",
          orig.startOf("day").toSeconds(),
          orig.plus({ days: 1 }).startOf("day").toSeconds(),
        )
      : [old];
    for (const s of sources) {
      const t = time(s.starts);
      await saveShow(q, {
        movie_id: s.movie_id,
        hall_id: s.hall_id,
        fmt: s.fmt,
        base: s.base,
        premium: s.premium,
        cleanup: s.cleanup,
        starts: time(d).set({ hour: t.hour, minute: t.minute }).toSeconds(),
      });
    }
    await q.log(user, "Скопійовано покази на " + d + " · " + sources.length);
    return go(back, "Скопійовано сеансів — " + sources.length);
  }
  ensure(action === "save" && !readOnly.has(key) && (id || create.has(key)), "Дія недоступна.", 403);
  const photo = () => upload(req.file, old.picture || "");
  const name = () => text(b.name, 90);
  const check = (k) => (b[k] ? 1 : 0);
  let result;
  switch (key) {
    case "movies": {
      const duration = integer(b.duration, 1, 480),
        statusValue = pick(b.status, Object.keys(status)),
        premiere = date(b.premiere);
      if (id && (old.duration !== duration || old.premiere !== premiere || old.status !== statusValue))
        ensure(
          !(await q.one("SELECT 1 FROM shows WHERE movie_id=? AND canceled=0 AND starts>?", id, now())),
          "Спочатку скасуйте майбутні сеанси.",
        );
      const rating = Number(b.rating),
        trailer = text(b.trailer, 500, true);
      ensure(
        rating >= 0 && rating <= 10 && (!trailer || /^https?:\/\/[^\s]+$/i.test(trailer)),
        "Перевірте рейтинг і посилання.",
      );
      result = await q.save(
        "movies",
        {
          title: text(b.title),
          original: text(b.original, 150, true),
          description: text(b.description, 3000),
          duration,
          year: integer(b.year, 1888, 2200),
          country: text(b.country),
          director: text(b.director),
          actors: text(b.actors, 500),
          audio: text(b.audio),
          age: pick(integer(b.age), [0, 6, 12, 16, 18]),
          rating,
          cost: integer(b.cost, 0, 100000000),
          trailer,
          premiere,
          status: statusValue,
          poster: upload(req.file, old.poster || ""),
        },
        id,
      );
      await setGenres(
        q,
        result.id,
        text(b.genres, 500)
          .split(",")
          .map((x) => x.trim()),
      );
      break;
    }
    case "halls": {
      const list = text(b.formats)
        .split(",")
        .map((x) => pick(x.trim().toUpperCase(), formats));
      result = await saveHall(
        q,
        {
          name: name(),
          row_count: integer(b.row_count, 1, 30),
          cols: integer(b.cols, 2, 32),
          formats: [...new Set(list)].join(","),
          closed: check("closed"),
          picture: photo() || "/static/img/hall1.jpg",
        },
        id,
      );
      break;
    }
    case "seats": {
      if (b.blocked)
        ensure(
          !(await q.one(
            "SELECT 1 FROM lines l JOIN shows s ON s.id=l.show_id WHERE l.seat_id=? AND l.active=1 AND s.ends>?",
            id,
            now(),
          )),
          "Є активні замовлення на місце.",
        );
      result = await q.save(
        "seats",
        { kind: pick(b.kind, Object.keys(kinds)), blocked: check("blocked") },
        id,
      );
      break;
    }
    case "shows": {
      const starts = time(text(b.starts, 25));
      ensure(starts.isValid, "Перевірте дату і час.");
      result = await saveShow(
        q,
        {
          movie_id: integer(b.movie_id, 1),
          hall_id: integer(b.hall_id, 1),
          starts: Math.floor(starts.toSeconds()),
          fmt: pick(b.fmt, formats),
          base: integer(b.base, 1, 100000),
          premium: integer(b.premium, 1, 100000),
          cleanup: integer(b.cleanup, 0, 120),
        },
        id,
      );
      break;
    }
    case "users": {
      const next = {
        ...profileData(b, old, req),
        role: pick(b.role, Object.keys(roles)),
        student: check("student"),
        blocked: check("blocked"),
        verified: check("verified"),
      };
      ensure(
        user.id !== id || (!next.blocked && next.verified && next.role === "admin"),
        "Не можна заблокувати власний доступ.",
      );
      result = await q.save("users", next, id);
      await bonus(q, id, integer(b.adjustment, -100000, 100000), "Коригування адміністратором");
      if (next.blocked || old.role !== next.role || old.email !== next.email) {
        await q.all("DELETE FROM sessions WHERE user_id=?", id);
        await q.all("DELETE FROM tokens WHERE user_id=?", id);
      }
      break;
    }
    case "tariffs": {
      const hour_from = integer(b.hour_from, 0, 23),
        hour_to = integer(b.hour_to, 1, 24),
        weekdays = text(b.weekdays, 7);
      ensure(hour_from < hour_to && /^[1-7]+$/.test(weekdays), "Перевірте дні та час.");
      result = await q.save(
        "tariffs",
        {
          name: name(),
          weekdays,
          hour_from,
          hour_to,
          extra: integer(b.extra, -1000, 1000),
          three_d: integer(b.three_d, 0, 1000),
        },
        id,
      );
      break;
    }
    case "offers": {
      const kind = pick(b.kind, Object.keys(offerTypes)),
        starts = date(b.starts),
        ends = date(b.ends);
      ensure(ends >= starts, "Перевірте дати акції.");
      result = await q.save(
        "offers",
        {
          name: name(),
          kind,
          detail: text(b.detail, 500),
          starts,
          ends,
          percent: integer(b.percent, 1, 90),
          code: kind === "code" ? text(b.code, 25).toUpperCase() : null,
        },
        id,
      );
      break;
    }
    case "products":
      result = await q.save(
        "products",
        {
          name: name(),
          price: integer(b.price, 1, 100000),
          stock: integer(b.stock),
          picture: photo() || "/static/img/snack1.jpg",
        },
        id,
      );
      break;
    case "feedback":
      result = await q.save("feedback", { answer: text(b.answer, 4000) }, id);
      mails.push({ to: old.email, subject: "КАДР · Відповідь на звернення", body: result.answer });
      break;
  }
  const fields = Object.keys(result)
    .filter((k) => k !== "hash" && old[k] !== result[k])
    .join(", ");
  await q.log(
    user,
    (id ? "Змінено" : "Додано") +
      " · " +
      sections[key] +
      " № " +
      result.id +
      " · " +
      fields +
      (b.adjustment ? " · Бонуси " + b.adjustment : ""),
  );
  return go(back, "Зміни збережено.");
});
