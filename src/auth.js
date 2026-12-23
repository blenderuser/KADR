import { route, view, go, field, upload, url } from "./web.js";
import {
  text,
  email,
  hashPassword,
  matches,
  digest,
  random,
  day,
  date,
  now,
  ensure,
  found,
} from "./common.js";
import { orderList, getOrder, program } from "./cinema.js";

const password = field("password", "Пароль", "password"),
  addr = field("email", "Електронна адреса", "email");
const pair = [
  field("password1", "Новий пароль · 8–128 символів", "password"),
  field("password2", "Повторіть пароль", "password"),
];
function newPassword(b) {
  ensure(b.password1 === b.password2, "Паролі не збігаються.");
  return hashPassword(b.password1);
}
export function profileFields(u) {
  return [
    field("first_name", "Ім’я", "text", u.first_name),
    field("last_name", "Прізвище", "text", u.last_name, false),
    field("email", "Електронна адреса", "email", u.email),
    field("phone", "Телефон", "tel", u.phone, false),
    field("birth", "Дата народження", "date", u.birth, false),
    field("image", "Фото до 5 МБ", "file", "", false),
  ];
}
export function profileData(b, u, req) {
  const phone = text(b.phone, 18, true);
  ensure(!phone || /^\+?\d{9,15}$/.test(phone), "Перевірте номер телефону.");
  const birth = b.birth ? date(b.birth) : "";
  ensure(!birth || birth < day(), "Перевірте дату народження.");
  return {
    email: email(b.email),
    first_name: text(b.first_name, 60),
    last_name: text(b.last_name, 80, true),
    phone,
    birth,
    avatar: upload(req.file, u.avatar),
  };
}
async function token(q, u, purpose, mails) {
  const secret = random();
  await q.all("DELETE FROM tokens WHERE user_id=? AND purpose=?", u.id, purpose);
  await q.save("tokens", { digest: digest(secret), user_id: u.id, purpose, expires: now() + 3600 });
  const link = "/" + purpose + "/" + secret + "/";
  mails.push({
    to: u.email,
    subject: purpose === "verify" ? "Підтвердження адреси" : "Відновлення пароля",
    body: "Відкрийте посилання протягом години\n" + url + link,
  });
  return link;
}
function safeNext(s) {
  return typeof s === "string" && /^\/(?!\/)[a-zA-Z0-9_/?&=.%+-]*$/.test(s) ? s : "/";
}
route("get", "/login", null, ({ query }) =>
  view("login", {
    next: safeNext(query.next),
    fields: [field("username", "Електронна адреса", "email"), password],
  }),
);
route("post", "/login", null, async ({ q, b, rotate }) => {
  const u = await q.one("SELECT * FROM users WHERE email=?", email(b.username));
  ensure(
    u && matches(b.password, u.hash) && u.verified && !u.blocked,
    "Перевірте адресу, пароль і підтвердження пошти.",
    401,
  );
  await rotate(u.id);
  await q.log(u, "Вхід до системи");
  return go(safeNext(b.next));
});
route("post", "/logout", true, async ({ rotate }) => {
  await rotate();
  return go("/");
});
route("get", "/register", null, () =>
  view("form", {
    title: "Реєстрація",
    button: "Створити профіль",
    fields: [field("first_name", "Ім’я"), addr, ...pair],
  }),
);
route("post", "/register", null, async ({ q, b, mails }) => {
  const u = await q.save("users", {
    email: email(b.email),
    first_name: text(b.first_name, 60),
    hash: newPassword(b),
  });
  return view("verify", { email: u.email, url: await token(q, u, "verify", mails) });
});
async function getToken(q, s, purpose) {
  return found(
    await q.one("SELECT * FROM tokens WHERE digest=? AND purpose=? AND expires>?", digest(s), purpose, now()),
  );
}
route("get", "/verify/:key", null, async ({ q, params }) => {
  const t = await getToken(q, params.key, "verify");
  await q.all("UPDATE users SET verified=1 WHERE id=?", t.user_id);
  await q.all("DELETE FROM tokens WHERE user_id=?", t.user_id);
  return go("/login/", "Адресу підтверджено.");
});
route("get", "/reset", null, () =>
  view("form", { title: "Відновлення пароля", button: "Надіслати посилання", fields: [addr] }),
);
route("post", "/reset", null, async ({ q, b, mails }) => {
  const u = await q.one("SELECT * FROM users WHERE email=? AND verified=1 AND blocked=0", email(b.email));
  if (u) await token(q, u, "reset", mails);
  return view("verify");
});
route("get", "/reset/:key", null, async ({ q, params }) => {
  await getToken(q, params.key, "reset");
  return view("form", { title: "Новий пароль", fields: pair });
});
route("get", "/password", true, () => view("form", { title: "Зміна пароля", fields: [password, ...pair] }));
async function change(q, b, id) {
  await q.all("UPDATE users SET hash=? WHERE id=?", newPassword(b), id);
  await q.all("DELETE FROM sessions WHERE user_id=?", id);
  await q.all("DELETE FROM tokens WHERE user_id=?", id);
}
route("post", "/reset/:key", null, async ({ q, b, params, rotate }) => {
  const t = await getToken(q, params.key, "reset");
  await change(q, b, t.user_id);
  await rotate();
  return go("/login/", "Пароль змінено.");
});
route("post", "/password", true, async ({ q, user, b, rotate }) => {
  ensure(
    matches(b.password, (await q.one("SELECT hash FROM users WHERE id=?", user.id)).hash),
    "Неправильний поточний пароль.",
  );
  await change(q, b, user.id);
  await rotate(user.id);
  return go("/account/", "Пароль змінено.");
});
route("get", "/account", true, async ({ q, user, query }) => {
  const tab = query.tab || "tickets",
    orders = await orderList(q, user.id),
    active = [];
  for (const row of orders.filter((o) => o.status === "paid")) {
    const o = await getOrder(q, row.code, user);
    if (o.show.ends > now() && o.lines.some((l) => !l.used)) active.push(o);
  }
  const fav = tab === "favorites" ? (await program(q, user)).films.filter((f) => f.liked) : [];
  user.reviews = await q.all(
    "SELECT m.title AS movie,r.movie_id,r.score,r.body AS text FROM reviews r JOIN movies m ON m.id=r.movie_id WHERE user_id=? ORDER BY r.created DESC",
    user.id,
  );
  user.bonuses = await q.all("SELECT * FROM bonuses WHERE user_id=? ORDER BY id DESC", user.id);
  user.notices = await q.all(
    "SELECT body AS text,created FROM notices WHERE user_id=? ORDER BY id DESC",
    user.id,
  );
  return view("account", { tab, active, orders, user, fav, fields: profileFields(user) });
});
route("post", "/account", true, async ({ q, user, b, req, rotate, mails }) => {
  const values = profileData(b, user, req);
  if (values.email !== user.email) {
    const u = await q.save("users", { ...values, verified: 0 }, user.id);
    await q.all("DELETE FROM sessions WHERE user_id=?", u.id);
    await q.all("DELETE FROM tokens WHERE user_id=?", u.id);
    await rotate();
    return view("verify", { url: await token(q, u, "verify", mails), email: u.email });
  }
  await q.save("users", values, user.id);
  return go("/account/?tab=profile", "Зміни збережено.");
});
