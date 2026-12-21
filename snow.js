/*
  Снег — это набор «поверхностей», каждая разбита на столбики по STEP пикселей.
  Снежинка падает, ложится в ближайший столбик, дальше столбики живут по двум правилам:
    — перепад между соседними столбиками больше SLOPE → снег сползает вниз;
    — столбик выше своего предела → излишек уходит к краю поверхности и срывается комком.
  Курсор сметает снег рядом с собой.
  Типы поверхностей: circle (аватар), text (имя — снимает профиль верхушек букв),
  pill (кнопки), ear (ушки на аватарке — наклонная грань, data-high="left|right" говорит, где кончик).
*/
(() => {
  "use strict";

  const canvas = document.getElementById("snow-canvas");
  const ctx = canvas && canvas.getContext("2d");
  const card = document.querySelector(".container");
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const control = document.querySelector("#snow-toggle");
  let reducedMotion = motion.matches;
  let running = false;
  let frameId;

  const mobile = window.matchMedia("(pointer: coarse)");

  let nextFrame = 0;
  let resized = false;
  let previous = null;
  let windX = 0;
  let windY = 0;
  let point = null;
  if (!ctx) return;

  const STEP = 4;       // ширина одного столбика снега, px
  const SLOPE = 2.4;    // перепад высот между соседними столбиками, при котором снег начинает сползать, px
  const DROP = 2.6;     // сколько снега должно сойти с края, чтобы сорвался комок (столбик·px)
  const GROW = 2.0;     // на сколько вырастает столбик от упавшей снежинки, на каждый px её радиуса
  const BRUSH = 16;     // радиус, на котором курсор сметает снег, px
  const OVERLAP = 1.5;  // насколько шапка заходит на элемент, на котором лежит, px
  const MAX_CLUMPS = 320;
  const KERNEL = [1, 2, 3, 2, 1];
  const TAU = Math.PI * 2;

  let dpr = 1;
  let width = 0;
  let height = 0;
  let flakes = [];
  let clumps = [];
  let surfaces = [];
  let floor = null;
  let cardBottom = 0;
  let driftRoom = -1;
  let checkedAt = 0;
  let intro = 0;
  let settling = false;
  const startedAt = performance.now();
  let lastTime = startedAt;

  /* ---------- спрайт снежинки ---------- */

  // Ядро с мягким ореолом. Рисуется один раз, дальше только drawImage.
  const CORE = 0.34;
  const dot = document.createElement("canvas");
  dot.width = dot.height = 64;
  {
    const g = dot.getContext("2d");
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255, 255, 255, 1)");
    grad.addColorStop(CORE, "rgba(255, 255, 255, 1)");
    grad.addColorStop(0.6, "rgba(255, 255, 255, 0.28)");
    grad.addColorStop(1, "rgba(255, 255, 255, 0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }

  function drawDot(x, y, r, alpha) {
    const d = r / CORE;
    ctx.globalAlpha = alpha * intro;
    ctx.drawImage(dot, x - d, y - d, d * 2, d * 2);
  }

  /* ---------- вспомогательное ---------- */

  function smooth(a, passes) {
    for (let p = 0; p < passes; p++) {
      let prev = a[0];
      for (let i = 1; i < a.length - 1; i++) {
        const cur = a[i];
        a[i] = (prev + cur + a[i + 1]) / 3;
        prev = cur;
      }
    }
  }

  // 0 на открытом крае, 1 дальше внутрь: поэтому у шапок скруглённые края, а не обрезанные
  function ramp(x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return x * x * (3 - 2 * x);
  }

  // Страница открывается уже припорошенной, дальше снег только добавляется
  function seed(s, fill) {
    const noise = new Float32Array(s.n);
    for (let i = 0; i < s.n; i++) noise[i] = Math.random();
    smooth(noise, 3);
    for (let i = 0; i < s.n; i++) {
      s.top[i] = s.base[i] - s.cap[i] * fill * (0.55 + 0.45 * noise[i]);
    }
  }

  /* ---------- геометрия поверхностей ---------- */

  const probe = document.createElement("canvas");
  const probeCtx = probe.getContext("2d", { willReadFrequently: true });

  // Профиль верхушек букв: снимается с растра текста, чтобы снег лёг на сами буквы,
  // а не на верхнюю границу блока. В просветах между буквами держится на уровне x-height.
  function textProfile(el, rect) {
    const flat = { inset: 0, span: rect.width, sample: () => 0 };
    const text = (el.textContent || "").trim();
    if (!text || !probeCtx) return flat;

    const cs = getComputedStyle(el);
    const scale = 2; // рендерим в двойном разрешении, чтобы края букв не прыгали на целый пиксель
    const setFont = () => {
      probeCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${parseFloat(cs.fontSize) * scale}px ${cs.fontFamily}`;
      if ("letterSpacing" in probeCtx) probeCtx.letterSpacing = (parseFloat(cs.letterSpacing) || 0) * scale + "px";
    };

    setFont();
    const m = probeCtx.measureText(text);
    const ascent = m.fontBoundingBoxAscent || parseFloat(cs.fontSize) * scale * 0.95;
    const descent = m.fontBoundingBoxDescent || parseFloat(cs.fontSize) * scale * 0.25;
    const xHeight = probeCtx.measureText("x").actualBoundingBoxAscent || ascent * 0.55;

    // Для многострочного элемента профиль не имеет смысла — берём плоскую крышку
    if (rect.height > ((ascent + descent) / scale) * 1.7) return flat;

    const pad = 2;
    const w = Math.ceil(m.width) + pad * 2;
    const h = Math.ceil(ascent + descent) + pad * 2;
    if (!(w > 0 && w < 6000 && h > 0 && h < 1000)) return flat;

    probe.width = w;
    probe.height = h; // смена размера сбрасывает контекст, поэтому шрифт выставляется заново
    setFont();
    probeCtx.fillStyle = "#fff";
    probeCtx.fillText(text, pad, pad + ascent);

    const data = probeCtx.getImageData(0, 0, w, h).data;
    const baseline = pad + ascent;
    const tops = new Float32Array(w).fill(-1);
    let first = -1;
    let last = -1;
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        if (data[(y * w + x) * 4 + 3] > 110) {
          tops[x] = baseline - y;
          if (first < 0) first = x;
          last = x;
          break;
        }
      }
    }
    if (first < 0) return flat;

    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const padT = parseFloat(cs.paddingTop) || 0;
    const padB = parseFloat(cs.paddingBottom) || 0;
    const textW = m.width / scale;
    let x0 = padL;
    if (cs.textAlign === "center") x0 += (rect.width - padL - padR - textW) / 2;
    else if (cs.textAlign === "right" || cs.textAlign === "end") x0 += rect.width - padL - padR - textW;

    const baselineTop = padT + (rect.height - padT - padB - (ascent + descent) / scale) / 2 + ascent / scale;
    const gapLevel = baselineTop - xHeight / scale;

    return {
      inset: x0 + first / scale,
      span: (last - first + 1) / scale,
      sample(t) {
        const ink = tops[first + Math.round(t * (last - first))];
        return ink < 0 ? gapLevel : baselineTop - ink / scale;
      }
    };
  }

  function circleProfile(rect) {
    const r = Math.min(rect.width, rect.height) / 2;
    const span = r * 1.3; // только макушка: с боков купола снег всё равно не удержится
    return {
      inset: rect.width / 2 - span / 2,
      span,
      sample: (t) => {
        const dx = (t - 0.5) * span;
        return r - Math.sqrt(Math.max(0, r * r - dx * dx));
      }
    };
  }

  function pillProfile(rect) {
    const inset = Math.min(12, rect.width * 0.12);
    return { inset, span: rect.width - inset * 2, sample: () => 0 };
  }

  // Верхний край #kitten-ear: M6 3 C26 7 46 15 66 34. По X шаг равномерный.
  function earProfile(rect, high) {
    return {
      inset: rect.width * 6 / 72,
      span: rect.width * 60 / 72,
      sample(t) {
        const u = high === "left" ? t : 1 - t;
        return (3 + u * (12 + u * (12 + 7 * u))) * rect.height / 76;
      }
    };
  }

  function createSurface(el, type, max, rect, old) {
    const profile = type === "circle" ? circleProfile(rect)
      : type === "text" ? textProfile(el, rect)
      : type === "ear" ? earProfile(rect, el.dataset.high)
      : pillProfile(rect);
    if (profile.span < STEP * 2) return null;

    const n = Math.max(3, Math.round(profile.span / STEP) + 1);
    const ear = type === "ear";
    const s = {
      el,
      n,
      ear,
      high: ear ? el.dataset.high : null,
      // Поворот (ушко им дёргается) и точка, вокруг которой он идёт, — центр основания ушка
      angle: 0,
      cosine: 1,
      sine: 0,
      pivotOX: ear ? rect.width * 0.5 : 0,
      pivotOY: ear ? rect.height * 0.74 : 0,
      layX: 0,
      layY: 0,
      pivotX: 0,
      pivotY: 0,
      inset: profile.inset,
      span: profile.span,
      left: 0,
      origin: 0,
      spills: true,
      rectW: rect.width,
      rectH: rect.height,
      pendL: 0,
      pendR: 0,
      base: new Float32Array(n),
      top: new Float32Array(n),
      cap: new Float32Array(n)
    };
    for (let i = 0; i < n; i++) s.base[i] = profile.sample(i / (n - 1));

    // Предел толщины задают не ровной линии, а пологим бугром с лёгкой рябью:
    // тогда выросшая шапка выглядит как надув, а не как белый брусок.
    // Форма хранится на поверхности, чтобы пересборка (resize) не перерисовывала её заново.
    s.phase = old ? old.phase : Math.random();
    s.waves = old ? old.waves : 1 + Math.random() * 1.5;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const mound = 0.55 + 0.45 * Math.pow(Math.sin(Math.PI * t), 0.6);
      const ripple = 0.86 + 0.14 * Math.sin(TAU * (s.waves * t + s.phase));
      s.cap[i] = max * mound * ripple * ramp(Math.min(t, 1 - t) / 0.16);
    }

    if (old) {
      // Пересборка (resize, догрузился шрифт) — сохраняем уже выпавший снег
      for (let i = 0; i < n; i++) {
        const j = Math.round((i / (n - 1)) * (old.n - 1));
        s.top[i] = s.base[i] - Math.min(s.cap[i], old.base[j] - old.top[j]);
      }
    } else {
      seed(s, 0.45);
    }
    return s;
  }

  // У SVG-элементов нет offsetWidth/offsetHeight — для них берём рамку на экране
  function layoutSize(el) {
    if (el instanceof HTMLElement) return { width: el.offsetWidth, height: el.offsetHeight };
    const r = el.getBoundingClientRect();
    return { width: r.width, height: r.height };
  }

  function buildSurfaces() {
    const old = surfaces;
    const list = [];
    document.querySelectorAll("[data-snow]").forEach((el) => {
      // Размеры берутся из раскладки (offset*), а не из getBoundingClientRect:
      // они не зависят от transform, поэтому анимация появления и нажатие кнопки поверхность не пересобирают
      const box = layoutSize(el);
      if (!(box.width >= 8 && box.height >= 8)) return;
      const prev = old.find((o) => o.el === el);
      let cap = parseFloat(el.dataset.max) || 9;
      if (el.tagName === "H1" && width <= 560) cap = Math.min(cap, 2);
      const s = createSurface(el, el.dataset.snow, cap, box, prev);
      if (s) list.push(s);
    });
    surfaces = list;
    collectEars();
    syncPositions();
  }

  /* ---------- ушки: то правое прижмётся, то левое, то оба ---------- */

  const ears = [];
  const FLICK = (19 * Math.PI) / 180; // на сколько градусов ушко прижимается
  const FLICK_MS = 640;                // длительность одного подёргивания
  let nextFlick = Infinity;
  let lastPoke = -Infinity;
  const avatarEl = document.querySelector(".avatar");
  const avatarButton = document.querySelector(".avatar-wrap");

  function collectEars() {
    // Пересборка могла попасть на середину подёргивания — не оставляем ушко повёрнутым
    for (const ear of ears) ear.el.style.transform = "";
    ears.length = 0;
    for (const s of surfaces) {
      if (s.ear) ears.push({ el: s.el, s, dir: s.high === "left" ? -1 : 1, flick: null, lean: 0 });
    }
    nextFlick = performance.now() + 2600 + Math.random() * 2000;
  }

  function easeOutCubic(x) {
    return 1 - Math.pow(1 - x, 3);
  }

  function easeOutBack(x) {
    const c = 1.70158;
    return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2);
  }

  // Форма одного подёргивания: резко наружу, короткая пауза, возврат с лёгким перелётом
  function flickCurve(u) {
    if (u < 0.22) return easeOutCubic(u / 0.22);
    if (u < 0.34) return 1;
    return 1 - easeOutBack((u - 0.34) / 0.66);
  }

  function startFlick(ear, at, count) {
    ear.flick = { start: at, left: count };
  }

  // Какое ушко дёрнется следующим: одно из двух, оба (чуть не одновременно) или двойное подёргивание
  function planFlicks(now) {
    nextFlick = now + 2800 + Math.random() * 4500;
    const roll = Math.random();
    const first = ears[Math.random() < 0.5 ? 0 : 1];
    if (!first) return;
    startFlick(first, now, roll > 0.85 ? 2 : 1);
    if (roll < 0.3 && ears.length > 1) {
      startFlick(ears[ears[0] === first ? 1 : 0], now + 60 + Math.random() * 120, 1);
    }
  }

  // Ушко дёрнулось — снег слетает с него комками
  function shake(s, amount, burst = false) {
    for (let i = 0; i < s.n; i++) {
      const take = (s.base[i] - s.top[i]) * amount;
      if (take <= 0.03) continue;
      s.top[i] += take;
      const x = s.left + (i / (s.n - 1)) * s.span;
      const y = s.origin + s.top[i];
      const vx = (Math.random() - .5) * 70 + (burst ? (i / (s.n - 1) - .5) * 380 : 0);
      spawnClump(turnedX(s, x, y), turnedY(s, x, y), take, vx, s, burst);
    }
  }

  function updateEars(now, dt) {
    if (!ears.length || reducedMotion) return;
    const sleeping = avatarButton.classList.contains("asleep");
    if (!sleeping && now >= nextFlick) planFlicks(now);

    // Угол общий для картинки и для лежащего на ней снега.
    let aim = 0;
    if (!sleeping && point?.mouse && now - point.t < 1600) {
      const head = surfaces.find(s => s.el === avatarEl);
      if (head) {
        const dx = point.x - head.left - head.span / 2;
        const dy = point.y - head.origin - head.rectH / 2;
        aim = .16 * dx / Math.hypot(90, dx, dy);
      }
    }

    for (const ear of ears) {
      const s = ear.s;
      const target = sleeping ? ear.dir * (.34 + .025 * Math.sin(now / 750)) : aim;
      ear.lean += (target - ear.lean) * Math.min(1, dt * 9);
      if (Math.abs(target - ear.lean) < .0005) ear.lean = target;
      let angle = ear.lean;
      if (ear.flick) {
        const u = (now - ear.flick.start) / FLICK_MS;
        if (u >= 1) {
          if (ear.flick.left > 1) {
            ear.flick.left--;
            ear.flick.start = now;
          } else {
            ear.flick = null;
          }
        } else if (u > 0) {
          angle += ear.dir * FLICK * flickCurve(u);
        }
      }
      if (angle === s.angle) continue;

      const before = s.angle;
      s.angle = angle;
      s.cosine = Math.cos(angle);
      s.sine = Math.sin(angle);
      ear.el.style.transform = angle ? `rotate(${(angle * 180) / Math.PI}deg)` : "";
      if (ear.flick) shake(s, Math.min(.5, Math.abs(angle - before) * 7));
    }
  }

  // Провели курсором по аватарке — ушко с той же стороны дёргается в ответ
  function poke(x, y, now) {
    if (reducedMotion || !ears.length || now - lastPoke < 1100 || !avatarEl) return;
    const r = avatarEl.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const ear = ears.find((e) => (e.dir > 0) === (x > cx)) || ears[0];
    const box = ear.el.getBoundingClientRect();
    const onEar = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    if (!onEar && Math.hypot(x - cx, y - cy) > r.width / 2) return;
    lastPoke = now;
    if (!ear.flick) startFlick(ear, now, 1);
  }

  /* ---------- сугроб у нижней кромки ---------- */

  function buildFloor() {
    const n = Math.max(3, Math.floor(width / STEP) + 1);
    const old = floor;
    floor = {
      n,
      inset: 0,
      span: width,
      left: 0,
      origin: 0,
      spills: false,
      base: new Float32Array(n).fill(height),
      top: new Float32Array(n),
      cap: new Float32Array(n)
    };
    updateFloorCaps(true);
    if (old) {
      for (let i = 0; i < n; i++) {
        const j = Math.round((i / (n - 1)) * (old.n - 1));
        floor.top[i] = height - Math.min(floor.cap[i], old.base[j] - old.top[j]);
      }
    } else {
      seed(floor, 0.85);
    }
  }

  // Выше своего профиля сугроб не растёт. Если карточка подходит близко к низу окна —
  // профиль уменьшается, чтобы снег не залез на неё.
  // force — пересчитать даже при прежнем месте (нужно при пересборке сугроба).
  function updateFloorCaps(force) {
    const room = Math.min(8, Math.max(0, height - cardBottom - 14));
    if (!force && room === driftRoom) return;
    driftRoom = room;
    for (let i = 0; i < floor.n; i++) {
      const t = i / (floor.n - 1);
      const d = 16 + Math.sin(t * 4.6 + 0.7) * 7 + Math.sin(t * 11.3 + 2.4) * 3.5 + Math.sin(t * 23 + 5.1) * 1.5;
      floor.cap[i] = Math.min(Math.max(d, 3), room) * ramp(Math.min(t * width, (1 - t) * width) / 60);
    }
  }

  /* ---------- позиции элементов ---------- */

  function syncPositions() {
    for (const s of surfaces) {
      const rect = s.el.getBoundingClientRect();
      // У повёрнутого ушка рамка другая, поэтому его «прямая» позиция запоминается, пока оно спокойно
      if (!s.angle) {
        s.layX = rect.left;
        s.layY = rect.top;
      }
      s.left = s.layX + s.inset;
      s.origin = s.layY;
      s.pivotX = s.layX + s.pivotOX;
      s.pivotY = s.layY + s.pivotOY;
    }
    cardBottom = card ? card.getBoundingClientRect().bottom : height + 999;
  }

  // Раскладка меняется редко (догрузился шрифт, перевернулся телефон) — проверяем изредка
  function checkSizes(now) {
    if (now - checkedAt < 400) return;
    checkedAt = now;
    for (const s of surfaces) {
      const box = layoutSize(s.el);
      if (Math.abs(box.width - s.rectW) > 0.5 || Math.abs(box.height - s.rectH) > 0.5) {
        buildSurfaces();
        return;
      }
    }
  }

  /* ---------- снежинки ---------- */

  function targetFlakeCount() {
    return Math.min(190, Math.max(42, Math.round((width * height) / 7200)));
  }

  function resetFlake(f) {
    const z = Math.pow(Math.random(), 1.6); // глубина: 0 — далеко, 1 — близко
    f.x = Math.random() * width;
    f.y = f.py = -20 - Math.random() * 80;
    f.px = f.x;
    f.z = z;
    f.vx = f.vy = 0;
    f.r = 0.65 + z * 1.65;
    f.fall = 12 + z * 31;
    f.drift = (Math.random() - 0.5) * 8;
    f.sway = Math.random() * TAU;
    f.swayAmp = 4 + z * 10;
    f.alpha = 0.28 + z * 0.52;
    f.amount = f.r * GROW;
  }

  // Упавшая снежинка распределяется по своему столбику и соседним, иначе каждый «плюх» был бы заметен
  function deposit(s, i, amount) {
    for (let d = -2; d <= 2; d++) {
      const j = i + d;
      if (j >= 0 && j < s.n) s.top[j] -= (amount * KERNEL[d + 2]) / 9;
    }
  }

  // Пересекла ли частица за этот кадр верх снега в своём столбике.
  // slack — на сколько px частица может промахнуться мимо края и всё равно быть пойманной (нужно комьям).
  function landOn(s, p, slack = 0) {
    let x = p.x;
    let y = p.y;
    let prevY = p.py;
    if (s.angle) {
      // Ушко повернуто в момент подёргивания — попадание проверяется в его «прямой» рамке
      const dx = p.x - s.pivotX;
      const dy = p.y - s.pivotY;
      const ex = p.px - s.pivotX;
      const ey = p.py - s.pivotY;
      x = s.pivotX + dx * s.cosine + dy * s.sine;
      y = s.pivotY - dx * s.sine + dy * s.cosine;
      prevY = s.pivotY - ex * s.sine + ey * s.cosine;
    }
    const off = x - s.left;
    if (!(off >= -slack && off <= s.span + slack)) return false;
    const i = Math.max(0, Math.min(s.n - 1, Math.round((off / s.span) * (s.n - 1))));
    const surface = s.origin + s.top[i];
    if (y < surface || prevY > surface + 3) return false; // ещё не долетела либо уже пролетела мимо
    // Ушко мало — чтобы снег на нём успевал нарасти между подёргиваниями, снежинка даёт больше
    deposit(s, i, s.ear ? p.amount * 3 : p.amount);
    return true;
  }

  function stepFlakes(dt, time) {
    // Ветер медленно меняется — позёмка идёт то в одну, то в другую сторону
    const decay = Math.exp(-4.5 * dt);
    const wind = Math.sin(time * 0.37) * 14 + Math.sin(time * 0.13 + 2) * 10;
    for (const f of flakes) {
      f.px = f.x;
      f.py = f.y;
      f.sway += dt * (1.4 + f.z * 1.6);
      if (point && (windX || windY)) {

        const dx = f.x - point.x;
        const dy = f.y - point.y;

        const w = 1 - (dx*dx + dy*dy) / (115*115);

        if (w > 0) {

          const push = w * (0.25 + 0.45 * f.z);

          f.vx = Math.max(
            -180,
            Math.min(180, f.vx + windX * push)
          );

          f.vy = Math.max(
            -110,
            Math.min(110, f.vy + windY * push)
          );
        }
      }

      f.vx *= decay;
      f.vy *= decay;

      f.x += f.vx * dt;
      f.y += (f.fall + f.vy) * dt;
      f.x += (f.drift + wind * (0.25 + f.z * 0.75) + Math.cos(f.sway) * f.swayAmp) * dt;
      if (f.x < -12) f.x = width + 12;
      else if (f.x > width + 12) f.x = -12;

      let landed = false;
      for (const s of surfaces) {
        if (landOn(s, f)) {
          landed = true;
          break;
        }
      }
      if (!landed) landed = landOn(floor, f);

      if (landed || f.y > height + 12) {
        resetFlake(f);
        continue;
      }
      drawDot(f.x, f.y, f.r, f.alpha);
    }
  }

  /* ---------- комья: снег, сорвавшийся с края или сметённый курсором ---------- */

  function spawnClump(x, y, amount, vx, src, burst = false) {
    if (clumps.length >= MAX_CLUMPS || settling) return;
    clumps.push({
      x,
      y,
      px: x,
      py: y,
      vx,
      amount,
      src,
      vy: burst ? -80 - Math.random() * 125 : 20 + Math.random() * 40,
      r: Math.min(3.2, 1.2 + Math.sqrt(amount) * 0.6)
    });
  }

  function stepClumps(dt) {
    for (let i = clumps.length - 1; i >= 0; i--) {
      const c = clumps[i];
      c.px = c.x;
      c.py = c.y;
      c.vy = Math.min(c.vy + 520 * dt, 440);
      c.y += c.vy * dt;
      c.x += c.vx * dt;
      c.vx *= 1 - Math.min(1, 2.5 * dt);

      // Комок не может прилипнуть обратно к поверхности, с которой упал
      let landed = false;
      for (const s of surfaces) {
        if (s !== c.src && landOn(s, c, 3)) {
          landed = true;
          break;
        }
      }
      if (!landed) landed = landOn(floor, c);

      if (landed || c.y > height + 12) {
        clumps.splice(i, 1);
        continue;
      }
      drawDot(c.x, c.y, c.r, 0.92);
    }
  }

  /* ---------- перераспределение снега ---------- */

  // Координаты из «прямой» рамки поверхности в экран: учитывают поворот ушка
  function turnedX(s, x, y) {
    return s.angle ? s.pivotX + (x - s.pivotX) * s.cosine - (y - s.pivotY) * s.sine : x;
  }

  function turnedY(s, x, y) {
    return s.angle ? s.pivotY + (x - s.pivotX) * s.sine + (y - s.pivotY) * s.cosine : y;
  }

  // Ведёт излишек от столбика i в сторону dir до первого столбика со свободным местом.
  // Возвращает то, что так и не поместилось.
  function carry(s, i, dir, excess) {
    for (let j = i + dir; excess > 0 && j >= 0 && j < s.n; j += dir) {
      const room = s.cap[j] - (s.base[j] - s.top[j]);
      if (room > 0) {
        const t = Math.min(room, excess);
        s.top[j] -= t;
        excess -= t;
      }
    }
    return excess;
  }

  function relax(s, k) {
    const n = s.n;
    const base = s.base;
    const top = s.top;
    const cap = s.cap;

    // 1. Снег сползает из высокого столбика в низкий соседний, пока уклон не станет пологим
    const flow = 0.22 * k;
    for (let i = 0; i < n - 1; i++) {
      const hi = top[i] < top[i + 1] ? i : i + 1; // столбик, чья поверхность выше
      const lo = hi === i ? i + 1 : i;
      const excess = top[lo] - top[hi] - SLOPE;
      if (excess <= 0) continue;
      const t = Math.min(excess * flow, base[hi] - top[hi]); // меньше нуля снега в столбике нет
      top[hi] += t;
      top[lo] -= t;
    }

    // 2. Всё, что выше предела столбика, уходит наружу — до первого столбика со свободным местом.
    //    Дошли до края, а место так и не нашлось (например, ком упал на самый кончик) — идём внутрь.
    //    Не поместилось и там — падает с края вниз.
    for (let i = 0; i < n; i++) {
      let excess = base[i] - top[i] - cap[i];
      if (excess <= 0) continue;
      top[i] += excess;
      // Куда идти: на наклонной грани ушка — всегда вниз от кончика, на ровном — к ближнему краю
      const out = s.high ? (s.high === "left" ? 1 : -1) : i < n / 2 ? -1 : 1;
      excess = carry(s, i, out, excess);
      if (excess > 0) excess = carry(s, i, -out, excess);
      if (excess > 0) {
        if (out < 0) s.pendL += excess;
        else s.pendR += excess;
      }
    }

    if (!s.spills) {
      s.pendL = s.pendR = 0; // сугробу падать некуда
      return;
    }

    if (s.pendL >= DROP) {
      const x = s.left + (Math.random() - 0.5) * 3;
      const y = s.origin + top[0];
      spawnClump(turnedX(s, x, y), turnedY(s, x, y), s.pendL, (Math.random() - 0.5) * 14, s);
      s.pendL = 0;
    }
    if (s.pendR >= DROP) {
      const x = s.left + s.span + (Math.random() - 0.5) * 3;
      const y = s.origin + top[n - 1];
      spawnClump(turnedX(s, x, y), turnedY(s, x, y), s.pendR, (Math.random() - 0.5) * 14, s);
      s.pendR = 0;
    }
  }

  // Перед первым кадром даём посадочному снегу осесть, иначе первые секунды он сползал бы на глазах
  function settle(iterations) {
    settling = true;
    for (let i = 0; i < iterations; i++) {
      for (const s of surfaces) relax(s, 1);
      relax(floor, 1);
    }
    settling = false;
    for (const s of [...surfaces, floor]) s.pendL = s.pendR = 0;
  }

  /* ---------- отрисовка шапок ---------- */

  function traceCap(s) {
    const n = s.n;
    const base = s.base;
    const top = s.top;
    const origin = s.origin;
    const stepX = s.span / (n - 1);
    const x = (i) => s.left + i * stepX;

    ctx.beginPath();
    ctx.moveTo(x(0), origin + top[0]);
    for (let i = 0; i < n - 1; i++) {
      ctx.quadraticCurveTo(x(i), origin + top[i], x(i) + stepX / 2, origin + (top[i] + top[i + 1]) / 2);
    }
    ctx.lineTo(x(n - 1), origin + top[n - 1]);
    ctx.lineTo(x(n - 1), origin + base[n - 1] + OVERLAP);
    for (let i = n - 1; i > 0; i--) {
      ctx.quadraticCurveTo(
        x(i),
        origin + base[i] + OVERLAP,
        x(i) - stepX / 2,
        origin + (base[i] + base[i - 1]) / 2 + OVERLAP
      );
    }
    ctx.lineTo(x(0), origin + base[0] + OVERLAP);
    ctx.closePath();
  }

  function drawCap(s) {
    let deepest = 0;
    let highest = Infinity;
    let lowest = -Infinity;
    for (let i = 0; i < s.n; i++) {
      const depth = s.base[i] - s.top[i];
      if (depth > deepest) deepest = depth;
      if (s.top[i] < highest) highest = s.top[i];
      if (s.base[i] > lowest) lowest = s.base[i];
    }
    if (deepest < 0.35) return;

    if (s.angle) {
      // Дёрнувшееся ушко повернуто: шапка рисуется в его «прямой» рамке и поворачивается вместе с ним
      ctx.save();
      ctx.translate(s.pivotX, s.pivotY);
      ctx.rotate(s.angle);
      ctx.translate(-s.pivotX, -s.pivotY);
    }

    if (s.spills) {
      // Мягкая тень под шапкой — отделяет снег от светлых букв и фото.
      // Тонкому слою — слабая тень, иначе от едва заметного снега остаётся тёмная полоса.
      // На ушке тень и вовсе полегче: рядом уже есть тёмная линия обводки
      ctx.save();
      ctx.globalAlpha *= Math.min(1, deepest / 2.5) * (s.el.dataset.snow === "text" ? 0.18 : 0.48);
      ctx.translate(0, 2);
      ctx.fillStyle = "rgba(6, 9, 20, 0.5)";
      ctx.shadowColor = "rgba(6, 9, 20, 0.5)";
      ctx.shadowBlur = 4 * dpr;
      traceCap(s);
      ctx.fill();
      ctx.restore();
    }

    const y0 = s.origin + highest;
    const y1 = s.origin + lowest + OVERLAP;
    const grad = ctx.createLinearGradient(0, y0, 0, Math.max(y1, y0 + 1));
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(1, "#cfdbef");
    ctx.fillStyle = grad;
    traceCap(s);
    ctx.fill();
    if (s.angle) ctx.restore();
  }

  /* ---------- курсор сметает снег ---------- */

  function brushSurface(s, x, y) {
    if (s.angle) {
      // Ушко повернуто — курсор переводится в его «прямую» рамку
      const dx = x - s.pivotX;
      const dy = y - s.pivotY;
      const localX = s.pivotX + dx * s.cosine + dy * s.sine;
      const localY = s.pivotY - dx * s.sine + dy * s.cosine;
      x = localX;
      y = localY;
    }
    const t = (x - s.left) / s.span;
    if (!(t >= -0.05 && t <= 1.05)) return;
    const ci = Math.round(t * (s.n - 1));
    const reach = Math.ceil(BRUSH / STEP) + 1;
    let removed = 0;
    let sx = 0;
    let sy = 0;
    for (let i = Math.max(0, ci - reach); i <= Math.min(s.n - 1, ci + reach); i++) {
      const bx = s.left + (i / (s.n - 1)) * s.span;
      const by = s.origin + s.top[i];
      const d = Math.hypot(bx - x, by - y);
      if (d >= BRUSH) continue;
      const take = (s.base[i] - s.top[i]) * (1 - d / BRUSH) * 0.55;
      if (take <= 0.1) continue;
      s.top[i] += take;
      removed += take;
      sx += bx * take;
      sy += by * take;
    }
    if (removed > 1 && s.spills) {
      const cx = sx / removed;
      const cy = sy / removed;
      spawnClump(turnedX(s, cx, cy), turnedY(s, cx, cy), removed, (Math.random() - 0.5) * 30, s);
    }
  }

  function pointerMove(x, y) {
    brush(x, y);
    poke(x, y, performance.now());
  }

  function brush(x, y) {
    for (const s of surfaces) brushSurface(s, x, y);
    if (y > height - 70) brushSurface(floor, x, y);
  }

  /* ---------- размер и главный цикл ---------- */

  function resize() {
    const oldWidth = width;
    const oldHeight = height;
    dpr = Math.min(window.devicePixelRatio || 1, mobile.matches ? 1.5 : 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingQuality = "high";

    // При повороте сохраняем положение снежинок относительно краёв окна.
    if (oldWidth && oldHeight) {
      for (const f of flakes) {
        f.px = f.x = f.x * width / oldWidth;
        f.py = f.y = f.y * height / oldHeight;
      }
    }

    // Метель в разгаре с первой секунды, поэтому новые снежинки появляются по всему экрану
    const target = targetFlakeCount();
    while (flakes.length < target) {
      const f = {};
      resetFlake(f);
      f.y = f.py = Math.random() * height;
      flakes.push(f);
    }
    flakes.length = Math.min(flakes.length, target);

    buildSurfaces();
    buildFloor();
    if (!oldWidth) settle(90);
    clumps.length = 0;
  }

  function frame(now) {

    if (!running || document.hidden) return;

    if (now + 0.6 < nextFrame) {
      frameId = requestAnimationFrame(frame);
      return;
    }

    const interval = 1000 / (mobile.matches ? 30 : 60);

    nextFrame = Math.max(
      nextFrame + interval,
      now + 0.5 * interval
    );

    if (resized) {
      resize();
      resized = false;
    }

    const dt = Math.max(
      0,
      Math.min((now - lastTime) / 1000, 0.05)
    ); // после свёрнутой вкладки не навёрстываем всё разом
    lastTime = now;
    const k = dt * 60; // все скорости заданы для 60 fps
    intro = Math.min(1, (now - startedAt) / 1100);

    updateEars(now, dt);
    syncPositions();
    checkSizes(now);
    updateFloorCaps();

    ctx.clearRect(0, 0, width, height);
    stepFlakes(dt, now / 1000);
    stepClumps(dt);
    windX = windY = 0;

    for (const s of surfaces) relax(s, k);
    relax(floor, k);

    ctx.globalAlpha = intro;
    for (const s of surfaces) drawCap(s);
    drawCap(floor);

    frameId = requestAnimationFrame(frame);
  }

  function setSnow(enabled) {
    cancelAnimationFrame(frameId);
    running = enabled;
    control.setAttribute("aria-pressed", String(enabled));
    document.body.classList.toggle("snowing", enabled);
    control.title = (enabled ? "Выключить " : "Включить ") + control.getAttribute("aria-label").toLowerCase();
    nextFrame = 0;

    previous = point = null;
    windX = windY = 0;

    canvas.style.opacity = enabled ? "1" : "0";

    if (enabled || reducedMotion) {
      canvas.hidden = !enabled;
    }
    if (enabled) {
      lastTime = performance.now();
      resize();
      frameId = requestAnimationFrame(frame);
    } else {
      for (const ear of ears) ear.el.style.transform = "";
      clumps.length = 0;
    }
  }

  // При выключенном снеге ушки по-прежнему реагируют на касание без цикла canvas.
  for (const el of document.querySelectorAll(".ear")) {
    const angle = el.dataset.high === "left" ? -19 : 19;
    el.addEventListener("pointerenter", () => {
      if (running || reducedMotion || !el.animate || el.getAnimations().length) return;
      el.animate([
        { transform: "rotate(0deg)" },
        { transform: "rotate(" + angle + "deg)", offset: 0.25 },
        { transform: "rotate(" + (-angle / 8) + "deg)", offset: 0.73 },
        { transform: "rotate(0deg)" }
      ], { duration: FLICK_MS, easing: "ease-out" });
    });
  }
  for (const type of ["pointermove", "pointerdown"]) {
    window.addEventListener(type, (event) => {
      if (!running || !event.isPrimary) return;

      const x = event.clientX;
      const y = event.clientY;
      const t = event.timeStamp;

      if (
        previous &&
        type === "pointermove" &&
        t - previous.t < 100 &&
        previous.id === event.pointerId
      ) {

        windX += (x - previous.x) * 3;
        windY += (y - previous.y) * 3;

      } else {
        windX = windY = 0;
      }

      point = previous = {
        x, y, t, id: event.pointerId, mouse: event.pointerType === "mouse"
      };

      pointerMove(x, y);
    }, { passive: true });
  }
  window.addEventListener("resize", () => { resized = true; });
  motion.addEventListener("change", () => {
    reducedMotion = motion.matches;
    setSnow(!reducedMotion && !optedOut());
  });
  function optedOut() {
    try { return localStorage.getItem("osveyri:snow") === "off"; }
    catch { return false; }
  }
  control.addEventListener("click", () => {
    setSnow(!running);
    try { localStorage.setItem("osveyri:snow", running ? "on" : "off"); }
    catch { /* Хранилище недоступно — настройка действует до перезагрузки. */ }
  });
  canvas.addEventListener("transitionend", () => {
    if (!running) canvas.hidden = true;
  });

  document.addEventListener("visibilitychange", () => {

    cancelAnimationFrame(frameId);

    previous = point = null;
    windX = windY = nextFrame = 0;

    if (running && !document.hidden) {
      lastTime = performance.now();
      frameId = requestAnimationFrame(frame);
    }
  });

  for (const link of document.querySelectorAll("nav [data-snow]")) {
    link.addEventListener("click", () => {
      if (!running || reducedMotion) return;
      const s = surfaces.find(item => item.el === link);
      if (s) shake(s, .75);
    });
  }

  // Реакция котика на нажатие.

  let lastPet = -Infinity;

  avatarButton.addEventListener("click", () => {

    if (reducedMotion) return;

    if (!running) {

      for (const el of document.querySelectorAll(".ear")) {

        const angle =
          el.dataset.high === "left" ? -19 : 19;

        if (!el.getAnimations?.().length) {

          el.animate?.([
            {
              transform: "rotate(0deg)"
            },
            {
              transform: "rotate(" + angle + "deg)",
              offset: 0.25
            },
            {
              transform: "rotate(0deg)"
            }
          ], {
            duration: FLICK_MS,
            easing: "ease-out"
          });
        }
      }

      return;
    }

    const now = performance.now();

    lastPoke = now;

    for (const ear of ears) {
      startFlick(ear, now, 1);
    }

    if (now - lastPet < 420) {

      const head = surfaces.find(
        s => s.el === avatarEl
      );

      if (head) shake(head, .9, true);

      lastPet = -Infinity;

    } else {
      lastPet = now;
    }
  });

  control.hidden = false;
  setSnow(!reducedMotion && !optedOut());
  document.fonts?.ready.then(() => { if (running) buildSurfaces(); });
})();
