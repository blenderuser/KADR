"use strict";
const $ = (q, root = document) => root.querySelector(q);
const all = (q, root = document) => Array.from(root.querySelectorAll(q));
const on = (q, event, fn) => $(q)?.addEventListener(event, fn);
const params = new URLSearchParams(location.search);
all(".filters select").forEach((s) => {
  if (params.has(s.name)) s.value = params.get(s.name);
});
all("nav a").forEach((a) => a.classList.toggle("current", location.pathname.startsWith(a.pathname)));
all(".subnav a").forEach((a) =>
  a.classList.toggle("chosen", a.search === "?tab=" + (params.get("tab") || "tickets")),
);
on("#burger", "click", (e) =>
  e.currentTarget.setAttribute("aria-expanded", $("#nav").classList.toggle("open")),
);
all("[data-dialog]").forEach(
  (btn) => (btn.onclick = () => document.getElementById(btn.dataset.dialog).showModal()),
);
all(".close").forEach((btn) => (btn.onclick = () => btn.closest("dialog").close()));
all("form[data-confirm]").forEach((form) => {
  form.onsubmit = (e) => {
    e.preventDefault();
    $("#question").textContent = form.dataset.confirm;
    $("#confirm").showModal();
    $("#yes").onclick = () => {
      $("#confirm").close();
      form.submit();
    };
  };
});
all("[data-login]").forEach(
  (btn) =>
    (btn.onclick = () => {
      $("#id_username").value = btn.dataset.login + "@kadr.test";
      $("#id_password").value = "Kadr2026!";
      $("#login .btn").focus();
    }),
);
const slides = all(".slide"),
  dots = all(".dots button");
let current = 0;
function switchSlide(n) {
  current = (n + slides.length) % slides.length;
  slides.forEach((slide, i) => {
    slide.inert = i !== current;
    slide.classList.toggle("active", i === current);
    dots[i].classList.toggle("active", i === current);
  });
  $("#index").textContent = String(current + 1).padStart(2, "0");
}
dots.forEach((dot, i) => (dot.onclick = () => switchSlide(i)));
all("[data-shift]").forEach((b) => (b.onclick = () => switchSlide(current + Number(b.dataset.shift))));
function rails() {
  all(".rail:not([hidden])").forEach((rail) => {
    const strip = $(".strip", rail);
    const arrows = () => {
      $(".rail-left", rail).hidden = strip.scrollLeft < 3;
      $(".rail-right", rail).hidden = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 3;
    };
    strip.onscroll = arrows;
    all(".rail > button", rail).forEach(
      (b, i) =>
        (b.onclick = () =>
          strip.scrollBy({
            left: (i ? 1 : -1) * strip.clientWidth * 0.8,
            behavior: "smooth",
          })),
    );
    arrows();
  });
}
rails();
window.addEventListener("resize", rails);
all("[data-tab]").forEach(
  (b) =>
    (b.onclick = () => {
      all("[data-tab]").forEach((n) => n.classList.toggle("active", n === b));
      all("[data-section]").forEach((n) => (n.hidden = n.dataset.section !== b.dataset.tab));
      $(".front .more").href =
        "/movies/?" + { now: "status=now", soon: "status=soon", popular: "sort=popular" }[b.dataset.tab];
      rails();
    }),
);
all("form.favorite").forEach(
  (form) =>
    (form.onsubmit = async (event) => {
      event.preventDefault();
      try {
        const res = await fetch(form.action, {
          method: "POST",
          body: new FormData(form),
          headers: { "X-Requested-With": "fetch" },
        });
        if (res.redirected) {
          location.href = res.url;
          return;
        }
        if (!res.ok) throw Error();
        const { liked } = await res.json();
        all("form.favorite")
          .filter((f) => f.action === form.action)
          .forEach((f) => {
            const b = $("button", f);
            b.classList.toggle("liked", liked);
            b.setAttribute("aria-pressed", liked);
            if (!liked && params.get("tab") === "favorites") f.closest(".card")?.remove();
          });
      } catch {
        alert("Не вдалося зберегти вибір. Оновіть сторінку.");
      }
    }),
);
if ($("#places")) {
  const choose = () => {
    const checked = all(".chair input:checked");
    $("#count").textContent = checked.length;
    $("#sum").textContent = checked.reduce((s, b) => s + Number(b.dataset.price), 0) + " грн";
    $("#selected").textContent = checked.map((b) => b.dataset.label).join("\n") || "Виберіть місця на схемі";
    $("#reserve").disabled = !checked.length;
  };
  on("#places", "change", (event) => {
    if (all(".chair input:checked").length > 12) {
      event.target.checked = false;
      $("#live").textContent = "Максимум 12 місць.";
    }
    choose();
  });
  choose();
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const res = await fetch("?live=1", { cache: "no-store" });
      if (res.redirected) {
        location.href = res.url;
        return;
      }
      const states = await res.json();
      all(".chair input").forEach((box) => {
        const state = states[box.value] || "blocked";
        box.disabled = ["blocked", "paid", "hold"].includes(state);
        if (box.checked && box.disabled) {
          box.checked = false;
          $("#live").textContent = "Частину вибраних місць уже зайнято.";
        }
        box.nextElementSibling.className = state;
      });
      choose();
    } catch {
      $("#live").textContent = "Не вдалося оновити доступність.";
    }
  }, 5000);
}
if ($("#checkout")) {
  const timer = $("#timer"),
    form = $("#checkout"),
    pay = $("#pay");
  function tick() {
    const left = Math.max(0, Math.ceil(Number(timer.dataset.end) - Date.now() / 1000));
    timer.textContent = [Math.floor(left / 60), left % 60].map((n) => String(n).padStart(2, "0")).join(":");
    if (left === 0) {
      pay.disabled = true;
      location.replace(location.pathname.replace("/checkout/", "/order/"));
    }
  }
  tick();
  setInterval(tick, 1000);
  let version = 0;
  async function quote() {
    const n = ++version;
    pay.disabled = true;
    const body = new FormData(form);
    body.set("action", "quote");
    try {
      const resp = await fetch(location.href, { method: "POST", body });
      if (resp.redirected) {
        location.href = resp.url;
        return;
      }
      const result = await resp.json();
      if (version !== n) return;
      $("#quoteError").textContent = result.error;
      if (!result.error) {
        all("[data-total]").forEach((el) => (el.textContent = result[el.dataset.total]));
        form.elements.total.value = result.total;
        pay.disabled = false;
      }
    } catch {
      $("#quoteError").textContent = "Не вдалося оновити ціну. Перевірте з’єднання.";
    }
  }
  all("[data-qty]").forEach(
    (btn) =>
      (btn.onclick = () => {
        const field = $("input", btn.parentElement);
        field.value = Math.min(Number(field.max), Math.max(0, Number(field.value) + Number(btn.dataset.qty)));
        quote();
      }),
  );
  form.addEventListener("input", (e) => {
    if (e.target.name !== "method") quote();
  });
  on("#apply", "click", quote);
  form.onsubmit = (event) => {
    if (pay.disabled) event.preventDefault();
    else pay.disabled = true;
  };
}
if ($("#sales")) {
  const data = JSON.parse($("#numbers").textContent);
  new Chart($("#sales"), {
    type: "bar",
    data: {
      labels: Object.keys(data),
      datasets: [
        {
          data: Object.values(data),
          backgroundColor: "#fa324a",
          borderRadius: 6,
          maxBarThickness: 70,
        },
      ],
    },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { color: "#cfd1dc" } },
        y: {
          beginAtZero: true,
          ticks: { color: "#cfd1dc" },
          grid: { color: "#ffffff14" },
        },
      },
    },
  });
}
if ($("#scanform")) {
  const canvas = document.createElement("canvas"),
    ctx = canvas.getContext("2d", { willReadFrequently: true });
  const camera = $("#camera"),
    hint = $("#hint");
  function read(image, w, h) {
    const ratio = Math.min(1, 1400 / Math.max(w, h));
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const result = jsQR(
      ctx.getImageData(0, 0, canvas.width, canvas.height).data,
      canvas.width,
      canvas.height,
    );
    if (!result) return false;
    if (!/^[a-f0-9]{12}$/i.test(result.data)) {
      hint.textContent = "Цей код не є квитком КАДР.";
      return false;
    }
    stop();
    $("#scanform").elements.code.value = result.data;
    $("#scanform").requestSubmit();
    return true;
  }
  function stop() {
    camera.srcObject?.getTracks().forEach((track) => track.stop());
    camera.srcObject = null;
    camera.hidden = true;
    $("#scan").textContent = "Сканувати камерою";
  }
  function frame() {
    if (!camera.srcObject) return;
    if (camera.videoWidth && read(camera, camera.videoWidth, camera.videoHeight)) return;
    setTimeout(frame, 180);
  }
  on("#scan", "click", async () => {
    if (camera.srcObject) {
      stop();
      return;
    }
    try {
      camera.srcObject = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      camera.hidden = false;
      await camera.play();
      $("#scan").textContent = "Зупинити камеру";
      frame();
    } catch {
      stop();
      hint.textContent = "Камера недоступна. Завантажте фото або введіть номер.";
    }
  });
  on("#qrfile", "change", async (e) => {
    stop();
    try {
      const image = await createImageBitmap(e.target.files[0]);
      if (!read(image, image.width, image.height)) hint.textContent = "Не знайдено QR-код квитка.";
      image.close();
    } catch {
      hint.textContent = "Не вдалося прочитати зображення.";
    }
  });
  window.addEventListener("pagehide", stop);
}
on("#printTickets", "click", () => window.print());
on("#back", "click", () => history.back());
