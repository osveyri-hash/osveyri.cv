// Ночное небо и огни в долине. Для анимации достаточно CSS:
// отдельный цикл отрисовки поверх снега не нужен.
(() => {
  "use strict";

  const night = document.getElementById("night");
  const image = document.querySelector(".scene");
  const moon = document.getElementById("moon");
  const stars = night.querySelector(".sky-stars");
  const village = night.querySelector(".village");
  const meteor = night.querySelector(".meteor");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");

  // Координаты в пикселях исходных WebP. Для окон указаны центр и диаметр ореола.
  const valley = {
    moon: [1306, 135], chimney: [285, 522],
    windows: [
      [217, 608, 85], [194, 721, 120], [256, 724, 108], [334, 750, 79],
      [1324, 715, 43], [1357, 733, 64], [1414, 684, 68]
    ]
  };
  const phone = {
    moon: [720, 293], chimney: [163, 1334],
    windows: [[126, 1388, 49], [114, 1457, 67], [149, 1458, 64], [193, 1473, 51]]
  };

  function put(parent, kind, x, y, size, delay) {
    const node = document.createElement("i");
    node.className = kind;
    node.style.left = x;
    node.style.top = y;
    node.style.width = size + "px";
    node.style.animationDelay = -delay + "s";
    parent.append(node);
  }

  // Разные фазы мерцания; после поворота телефона звёзды остаются на месте.
  const glints = [[14, 53], [29, 19], [34, 67], [55, 33], [68, 61], [83, 14], [90, 75]];
  glints.forEach(([x, y], i) => {
    put(stars, "spark", x + "%", y + "%", 9 + i * 3 % 5, i * 1.73);
  });
  for (let i = 0; i < 30; i++) {
    const x = 4 + (i * 37 + 19) % 93;
    const y = 8 + (i * i * 7 + i * 13 + 19) % 86;
    put(stars, "pin", x + "%", y + "%", 1 + i % 3 * .55, i * 1.73);
  }

  let scene;
  function align() {
    if (!image.naturalWidth) return;
    const w = image.clientWidth;
    const h = image.clientHeight;
    // Как у .scene: object-fit: cover; object-position: center 55%.
    const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
    const dx = (w - image.naturalWidth * scale) / 2;
    const dy = (h - image.naturalHeight * scale) * .55;
    const next = image.naturalWidth > image.naturalHeight ? valley : phone;
    if (scene !== next) {
      scene = next;
      village.replaceChildren();
      scene.windows.forEach(([x, y, d], i) => {
        put(village, "light", x - d / 2 + "px", y - d / 2 + "px", d, i * 1.45);
      });
      const [x, y] = scene.chimney;
      for (let i = 0; i < 5; i++) {
        put(village, "smoke", x - 11 + "px", y - 17 + "px", 22, i * 1.2);
      }
    }
    village.style.transform = "translate(" + dx + "px," + dy + "px) scale(" + scale + ")";

    const x = dx + scene.moon[0] * scale;
    const y = dy + scene.moon[1] * scale;
    const radius = Math.max(23, 41 * scale);
    // Не оставляем невидимую кнопку, если луну обрезало или закрыла шапка.
    const actions = document.querySelector(".actions").getBoundingClientRect();
    moon.hidden = x < 12 || x > w - 12 || y < 12 ||
      y > h - 12 || (x > actions.left - 10 && y < actions.bottom + 10);
    moon.style.width = radius * 2 + "px";
    moon.style.left = x - radius + "px";
    moon.style.top = y - radius + "px";
  }
  image.addEventListener("load", align);
  window.addEventListener("resize", align);
  align();

  function moving() {
    return !motion.matches && !document.hidden && document.body.classList.contains("snowing");
  }
  document.addEventListener("pointermove", e => {
    if (e.pointerType !== "mouse" || !moving()) return;
    const x = (e.clientX / innerWidth - .5) * 12;
    const y = (e.clientY / innerHeight - .5) * 8;
    stars.style.transform = "translate(" + x + "px," + y + "px)";
  }, { passive: true });

  // Метеор иногда появляется сам. При нажатии на луну загорается ещё и сияние.
  function shoot() {
    if (!motion.matches) meteor.classList.add("flying");
  }
  meteor.addEventListener("animationend", () => meteor.classList.remove("flying"));
  meteor.addEventListener("animationcancel", () => meteor.classList.remove("flying"));
  let fade;
  moon.addEventListener("click", () => {
    shoot();
    night.classList.add("wish");
    clearTimeout(fade);
    fade = setTimeout(() => night.classList.remove("wish"), 8000);
  });

  let timer;
  function schedule(delay) {
    clearTimeout(timer);
    if (!moving()) return;
    timer = setTimeout(() => {
      if (moving()) shoot();
      schedule(75000 + Math.random() * 45000);
    }, delay);
  }
  function sync() {
    night.hidden = document.hidden;
    if (!moving()) {
      night.classList.remove("wish");
      meteor.classList.remove("flying");
      stars.style.transform = "";
    }
    schedule(6500);
  }
  document.addEventListener("visibilitychange", sync);
  motion.addEventListener("change", sync);
  document.getElementById("snow-toggle").addEventListener("click", sync);
  sync();
})();
