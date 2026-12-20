(() => {
  "use strict";

  const $ = q => document.querySelector(q);

  const avatar = $(".avatar-wrap");
  const brand = $(".brand");
  const tracks = $("#tracks");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const nick = $(".handle");
  const share = $("#share");
  const dialog = $("dialog");
  const link = $("dialog input");
  const copyUrl = $("#copy-url");
  const status = $("dialog [role=status]");
  const native = $("#native");

  $("#year").textContent = new Date().getFullYear();

  avatar.disabled = false;
  brand.disabled = false;
  nick.disabled = false;

  // Таймер один: движение мыши обновляет срок, не создавая новых таймеров.
  const IDLE = 30000;
  let deadline;
  let napTimer;
  function checkNap() {
    napTimer = null;
    const left = deadline - performance.now();
    if (left > 0) {
      napTimer = setTimeout(checkNap, left);
    } else if (!dialog.open && !motion.matches && document.body.classList.contains("snowing")) {
      avatar.classList.add("asleep");
    }
  }
  function wake() {
    avatar.classList.remove("asleep");
    deadline = performance.now() + IDLE;
    if (!napTimer && !document.hidden) napTimer = setTimeout(checkNap, IDLE);
  }
  for (const type of ["pointermove", "pointerdown", "keydown", "scroll"]) {
    window.addEventListener(type, wake, { passive: true });
  }
  dialog.addEventListener("close", wake);
  motion.addEventListener("change", wake);
  wake();

  let heart, reply;
  let pets = 0;
  let lastPet = -Infinity;

  avatar.addEventListener("click", () => {
    wake();
    const now = performance.now();
    pets = now - lastPet > 4000 ? 1 : pets + 1;
    lastPet = now;
    if (pets === 5) {
      pets = 0;
      clearTimeout(reply);
      avatar.classList.add("happy");
      reply = setTimeout(() => avatar.classList.remove("happy"), 1900);
    }
    clearTimeout(heart);
    avatar.classList.add("petted");
    for (const a of avatar.getAnimations?.({subtree: true}) || []) {
      if (a.animationName === "heart" || a.animationName === "hearts") a.currentTime = 0;
    }

    heart = setTimeout(() => {
      avatar.classList.remove("petted");
    }, 850);
  });

  // Следы идут от логотипа к аватарке по дуге, чередуя левую и правую лапы.
  let arrival, cleanup;
  function clearTracks() {
    clearTimeout(arrival);
    clearTimeout(cleanup);
    tracks.replaceChildren();
  }
  brand.addEventListener("click", () => {
    if (motion.matches) return avatar.click();
    if (tracks.childElementCount) return;
    const from = brand.querySelector("img").getBoundingClientRect();
    const to = avatar.getBoundingClientRect();
    const x0 = from.left + from.width / 2;
    const y0 = from.bottom + 16;
    const dx = to.left - 19 - x0;
    const dy = to.top + to.height * .32 - y0;
    const steps = Math.max(4, Math.min(15, Math.round(Math.hypot(dx, dy) / 30)));
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      const angle = Math.atan2(dy * (1.9 - 1.8*t), dx * (.25 + 1.5*t));
      const side = i % 2 ? 7 : -7;
      const x = x0 + dx * t * (.25 + .75*t) - side * Math.sin(angle);
      const y = y0 + dy * t * (1.9 - .9*t) + side * Math.cos(angle);
      const paw = document.createElementNS(tracks.namespaceURI, "use");
      paw.setAttribute("href", "#paw");
      paw.setAttribute("transform", "translate(" + x + " " + y + ") rotate(" +
        (90 + angle * 180 / Math.PI) + ") scale(.85)");
      paw.style.animationDelay = i * 95 + "ms";
      tracks.append(paw);
    }
    arrival = setTimeout(() => avatar.click(), steps * 95);
    cleanup = setTimeout(clearTracks, steps * 95 + 900);
  });
  window.addEventListener("resize", clearTracks);
  motion.addEventListener("change", clearTracks);
  document.addEventListener("visibilitychange", () => {
    clearTracks();
    clearTimeout(napTimer);
    napTimer = null;
    if (!document.hidden) wake();
  });

  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      const field = document.createElement("textarea");
      const prev = document.activeElement;

      field.readOnly = true;
      field.value = value;
      field.style.cssText =
        "position:fixed;left:-200vw;top:0;font-size:16px";

      try {
        (dialog.open ? dialog : document.body).append(field);

        field.focus({ preventScroll: true });
        field.select();

        return document.execCommand("copy");
      } catch {
        return false;
      } finally {
        field.remove();
        prev?.focus?.({ preventScroll: true });
      }
    }
  }

  const busy = new Set();
  const timers = new Map();

  let session = 0;

  function reset(btn) {
    clearTimeout(timers.get(btn));

    btn.querySelector("use")?.setAttribute(
      "href", "#copy"
    );

    btn.classList.remove("copied");
  }

  async function send(btn) {

    if (busy.has(btn)) return;

    busy.add(btn);

    const current = session;

    const value = btn === nick
      ? nick.textContent.trim()
      : link.value;

    const box = dialog.open
      ? status
      : $("#notice");

    let ok;

    try {
      ok = await copy(value);
    } finally {
      busy.delete(btn);
    }

    if (box === status && current !== session) return;

    reset(btn);

    if (ok) {

      btn.querySelector("use")?.setAttribute(
        "href", "#check"
      );

      btn.classList.add("copied");

      box.textContent = btn === nick
        ? "Ник скопирован"
        : "Ссылка скопирована";

    } else if (dialog.open && btn === copyUrl) {

      link.focus();
      link.select();

      box.textContent =
        "Скопируйте выделенную ссылку вручную";

    } else {

      box.textContent = "Скопируйте: " + value;
    }

    timers.set(
      btn,
      setTimeout(() => reset(btn), 1800)
    );

    clearTimeout(timers.get(box));

    timers.set(
      box,
      setTimeout(() => {
        box.textContent = "";
      }, ok ? 2000 : 6000)
    );
  }

  nick.addEventListener("click", () => send(nick));

  copyUrl.addEventListener(
    "click", () => send(copyUrl)
  );

  link.addEventListener("click", () => link.select());

  link.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      e.preventDefault();
      send(copyUrl);
    }
  });

  share.hidden = false;

  if (typeof dialog.showModal === "function") {

    share.addEventListener(
      "click", () => dialog.showModal()
    );

  } else {

    dialog.hidden = true;

    share.removeAttribute("aria-haspopup");
    share.title = "Скопировать ссылку";
    share.setAttribute("aria-label", share.title);

    share.addEventListener(
      "click", () => send(copyUrl)
    );
  }

  $("#close").addEventListener(
    "click", () => dialog.close()
  );

  dialog.addEventListener("close", () => {
    session++;
    reset(copyUrl);
    status.textContent = "";
  });

  dialog.addEventListener("click", e => {

    if (e.target !== dialog) return;

    const r = dialog.getBoundingClientRect();

    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    ) {
      dialog.close();
    }
  });

  if (native && typeof navigator.share === "function") {

    native.hidden = false;

    native.addEventListener("click", async () => {

      try {

        await navigator.share({
          title: document.title,
          url: link.value
        });

      } catch (e) {

        if (e.name !== "AbortError") {

          clearTimeout(timers.get(status));

          status.textContent =
            "Скопируйте ссылку вручную";
        }
      }
    });
  }
})();
