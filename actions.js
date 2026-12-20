(() => {
  "use strict";

  const share = document.querySelector("#share");
  const dialog = document.querySelector("dialog");
  const link = dialog?.querySelector("input");
  const handle = document.querySelector(".handle");
  const notice = document.querySelector("#notice");
  const result = dialog?.querySelector('[role="status"]');
  const closeButton = dialog?.querySelector("#close");
  const copyButton = dialog?.querySelector("#copy-url");
  const year = document.querySelector("#year");

  const pageUrl = link?.value || "https://osveyri.cv/";

  let noticeTimer;
  let copyingHandle = false;
  let copyingUrl = false;

  // Автоматическое обновление года в подвале сайта.
  if (year) {
    year.textContent = new Date().getFullYear();
  }

  // Временное уведомление под ником.
  function showNotice(message, duration = 2000) {
    if (!notice) return;

    clearTimeout(noticeTimer);

    notice.textContent = message;

    noticeTimer = setTimeout(() => {
      notice.textContent = "";
    }, duration);
  }

  // Копирование текста в буфер обмена.
  async function copy(text) {
    if (!text) return false;

    // Основной способ для современных браузеров.
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Если браузер запретил доступ,
      // пробуем запасной способ.
    }

    // Запасной способ копирования.
    const field = document.createElement("textarea");
    const previous = document.activeElement;

    field.value = text;
    field.readOnly = true;
    field.tabIndex = -1;

    field.style.cssText = `
      position: fixed;
      top: 0;
      left: -9999px;
      width: 1px;
      height: 1px;
      padding: 0;
      border: 0;
      opacity: 0;
      font-size: 16px;
      pointer-events: none;
    `;

    try {
      const parent = dialog?.open
        ? dialog
        : document.body;

      parent.appendChild(field);

      field.focus();
      field.select();
      field.setSelectionRange(0, text.length);

      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      field.remove();

      try {
        previous?.focus?.({ preventScroll: true });
      } catch {
        // Восстановление фокуса необязательно.
      }
    }
  }

  // Копирование ника.
  if (handle) {
    handle.disabled = false;

    handle.addEventListener("click", async () => {
      if (copyingHandle) return;

      copyingHandle = true;

      try {
        const nick = handle.textContent.trim();
        const copied = await copy(nick);

        if (copied) {
          showNotice("Ник скопирован");
        } else {
          showNotice("Скопируйте ник: " + nick, 6000);
        }
      } finally {
        copyingHandle = false;
      }
    });
  }

  // Копирование ссылки на страницу.
  async function copyPageUrl() {
    if (copyingUrl) return;

    copyingUrl = true;

    try {
      const copied = await copy(pageUrl);

      if (dialog?.open && result) {
        if (copied) {
          result.textContent = "Ссылка скопирована";
        } else {
          link?.focus();
          link?.select();

          result.textContent =
            "Скопируйте выделенную ссылку вручную";
        }
      } else {
        if (copied) {
          showNotice("Ссылка скопирована");
        } else {
          showNotice("Скопируйте ссылку: " + pageUrl, 6000);
        }
      }
    } finally {
      copyingUrl = false;
    }
  }

  // Кнопка «Поделиться».
  if (share) {
    const supportsDialog =
      dialog &&
      typeof dialog.showModal === "function" &&
      typeof dialog.close === "function";

    share.hidden = false;

    // Если браузер не поддерживает dialog,
    // кнопка будет копировать ссылку напрямую.
    if (!supportsDialog) {
      share.removeAttribute("aria-haspopup");
      share.setAttribute("aria-label", "Скопировать ссылку");
      share.title = "Скопировать ссылку";

      if (dialog) {
        dialog.hidden = true;
      }
    }

    share.addEventListener("click", async () => {
      if (!supportsDialog) {
        await copyPageUrl();
        return;
      }

      if (dialog.open) return;

      if (result) {
        result.textContent = "";
      }

      try {
        dialog.showModal();
      } catch {
        await copyPageUrl();
      }
    });
  }

  // Закрытие окна по кнопке.
  closeButton?.addEventListener("click", () => {
    if (dialog?.open) {
      dialog.close();
    }
  });

  // Закрытие при нажатии за пределами окна.
  dialog?.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    if (!dialog.open) return;

    const rect = dialog.getBoundingClientRect();

    const outside =
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom;

    if (outside) {
      dialog.close();
    }
  });

  // Очистка уведомлений после закрытия окна.
  dialog?.addEventListener("close", () => {
    if (result) {
      result.textContent = "";
    }
  });

  // Выделение ссылки при нажатии.
  link?.addEventListener("click", () => {
    link.select();
  });

  // Копирование ссылки клавишей Enter.
  link?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;

    event.preventDefault();
    copyPageUrl();
  });

  // Копирование ссылки по кнопке.
  copyButton?.addEventListener("click", copyPageUrl);
})();
