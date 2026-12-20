(() => {
  "use strict";

  const $ = q => document.querySelector(q);

  const avatar = $(".avatar-wrap");
  const nick = $(".handle");
  const share = $("#share");
  const dialog = $("dialog");
  const link = $("dialog input");
  const copyUrl = $("#copy-url");
  const status = $("dialog [role=status]");
  const native = $("#native");

  $("#year").textContent = new Date().getFullYear();

  avatar.disabled = false;
  nick.disabled = false;

  let heart;

  avatar.addEventListener("click", () => {
    clearTimeout(heart);

    avatar.classList.add("petted");

    heart = setTimeout(() => {
      avatar.classList.remove("petted");
    }, 850);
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
