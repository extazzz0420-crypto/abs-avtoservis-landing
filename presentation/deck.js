/* АБС · презентация «Контур»: навигация, заметки, калькулятор.
   Без зависимостей. Десктоп — один слайд на экран; мобильный — лента. */

(function () {
  "use strict";

  var slides = Array.prototype.slice.call(document.querySelectorAll(".slide"));
  var total = slides.length;
  var deck = document.getElementById("deck");
  var rail = document.getElementById("railList");
  var curNum = document.getElementById("curNum");
  var bar = document.getElementById("progressBar");
  var notesBtn = document.getElementById("notesBtn");
  var dialog = document.getElementById("notesDialog");
  var notesBody = document.getElementById("notesBody");
  var notesTitle = document.getElementById("notesTitle");
  var notesClose = document.getElementById("notesClose");
  var flowQuery = window.matchMedia("(max-width: 900px)");
  var index = 0;
  var isFlow = flowQuery.matches;

  function pad(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function titleOf(i) {
    var t = slides[i].querySelector(".slide__title");
    return t ? (t.innerText || t.textContent).replace(/\s+/g, " ").trim() : "Слайд " + (i + 1);
  }

  /* ── рейл ─────────────────────────────────────────────────────── */

  slides.forEach(function (slide, i) {
    var li = document.createElement("li");
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rail__tick";
    btn.setAttribute("aria-label", pad(i + 1) + " · " + titleOf(i));
    btn.addEventListener("click", function () {
      if (isFlow) {
        slide.scrollIntoView({ block: "start", behavior: "smooth" });
      } else {
        go(i);
      }
    });
    li.appendChild(btn);
    rail.appendChild(li);
  });

  var ticks = Array.prototype.slice.call(rail.querySelectorAll(".rail__tick"));

  /* ── состояние ────────────────────────────────────────────────── */

  function paint(i) {
    index = i;
    curNum.textContent = pad(i + 1);
    bar.style.width = ((i + 1) / total) * 100 + "%";
    ticks.forEach(function (t, n) {
      if (n === i) t.setAttribute("aria-current", "true");
      else t.removeAttribute("aria-current");
    });
  }

  function activate(i) {
    if (isFlow) {
      paint(i);
      return;
    }
    slides.forEach(function (s, n) {
      var on = n === i;
      s.classList.toggle("is-active", on);
      s.setAttribute("aria-hidden", on ? "false" : "true");
      if (on) s.removeAttribute("inert");
      else s.setAttribute("inert", "");
    });
    paint(i);
  }

  function go(i, opts) {
    var next = Math.max(0, Math.min(total - 1, i));
    if (isFlow) {
      slides[next].scrollIntoView({ block: "start", behavior: "smooth" });
      paint(next);
      return;
    }
    activate(next);
    try {
      slides[next].focus({ preventScroll: true });
    } catch (err) {
      /* старый браузер — не критично */
    }
    if (!(opts && opts.silent) && location.hash !== "#s" + (next + 1)) {
      history.pushState({ slide: next + 1 }, "", "#s" + (next + 1));
    }
  }

  function indexFromHash() {
    var m = /^#s(\d{1,2})$/.exec(location.hash);
    if (!m) return 0;
    var n = parseInt(m[1], 10);
    return n >= 1 && n <= total ? n - 1 : 0;
  }

  /* ── режим: десктоп-слайды / мобильная лента ──────────────────── */

  function syncMode() {
    isFlow = flowQuery.matches;
    document.body.classList.toggle("is-flow", isFlow);
    if (isFlow) {
      slides.forEach(function (s) {
        s.removeAttribute("inert");
        s.removeAttribute("aria-hidden");
        s.classList.remove("is-active");
      });
      paint(index);
    } else {
      activate(indexFromHash());
    }
  }

  if (flowQuery.addEventListener) flowQuery.addEventListener("change", syncMode);
  else if (flowQuery.addListener) flowQuery.addListener(syncMode);

  /* ── клавиатура ───────────────────────────────────────────────── */

  document.addEventListener("keydown", function (e) {
    var t = e.target;
    if (t && t.closest && t.closest("input, textarea, select")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (dialog.open) {
      if (e.key === "Escape") {
        e.preventDefault();
        dialog.close();
      }
      return;
    }

    var k = e.key;
    if (k === "n" || k === "N" || k === "з" || k === "З") {
      e.preventDefault();
      openNotes();
      return;
    }
    if (isFlow) return;

    if (k === "ArrowRight" || k === "ArrowDown" || k === "PageDown" || k === " " || k === "Spacebar") {
      e.preventDefault();
      go(index + 1);
    } else if (k === "ArrowLeft" || k === "ArrowUp" || k === "PageUp") {
      e.preventDefault();
      go(index - 1);
    } else if (k === "Home") {
      e.preventDefault();
      go(0);
    } else if (k === "End") {
      e.preventDefault();
      go(total - 1);
    }
  });

  /* ── hash-ссылки и история ────────────────────────────────────── */

  window.addEventListener("hashchange", function () {
    if (isFlow) return;
    var i = indexFromHash();
    if (i !== index) activate(i);
  });

  window.addEventListener("popstate", function () {
    if (isFlow) return;
    var i = indexFromHash();
    if (i !== index) activate(i);
  });

  /* ── заметки ──────────────────────────────────────────────────── */

  function openNotes() {
    var slide = slides[index];
    var notes = slide ? slide.querySelector(".notes") : null;
    notesBody.innerHTML = notes ? notes.innerHTML : "<p>Для этого слайда заметок нет.</p>";
    notesTitle.textContent = "Слайд " + (index + 1) + " · " + titleOf(index);
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  notesBtn.addEventListener("click", openNotes);
  notesClose.addEventListener("click", function () {
    dialog.close();
  });
  dialog.addEventListener("click", function (e) {
    if (e.target === dialog) dialog.close();
  });

  /* ── печать ───────────────────────────────────────────────────── */

  document.getElementById("printBtn").addEventListener("click", function () {
    if (dialog.open) dialog.close();
    window.print();
  });

  /* ── мобильная лента: какой слайд в кадре ─────────────────────── */

  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(
      function (entries) {
        if (!isFlow) return;
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          var i = slides.indexOf(entry.target);
          if (i >= 0 && i !== index) paint(i);
        });
      },
      { rootMargin: "-45% 0px -45% 0px", threshold: 0 }
    );
    slides.forEach(function (s) {
      io.observe(s);
    });
  }

  /* ── калькулятор ──────────────────────────────────────────────── */

  var form = document.getElementById("calcForm");
  if (form) {
    var totalEl = document.getElementById("calcTotal");
    var partA = document.getElementById("calcPartA");
    var partB = document.getElementById("calcPartB");
    var unitEl = document.getElementById("calcUnit");
    var hintEl = document.getElementById("calcHint");
    var nf = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });

    var specs = {
      leads: { max: 100000, integer: true, msg: "Введите число заявок" },
      leadsPct: { max: 100, maxMsg: "Процент — от 0 до 100", msg: "Введите процент от 0 до 100" },
      leadsCheck: { max: 10000000, msg: "Введите средний чек" },
      books: { max: 100000, integer: true, msg: "Введите число записей" },
      booksPct: { max: 100, maxMsg: "Процент — от 0 до 100", msg: "Введите процент от 0 до 100" },
      booksCheck: { max: 10000000, msg: "Введите чек слота" }
    };

    function readField(id) {
      var input = document.getElementById(id);
      var spec = specs[id];
      var raw = input.value.replace(/[\s\u00A0]/g, "").replace(",", ".");
      var errEl = document.getElementById("err-" + id);
      if (raw === "") {
        input.setAttribute("aria-invalid", "false");
        errEl.textContent = "";
        return null;
      }
      if (!/^\d+(\.\d+)?$/.test(raw)) {
        input.setAttribute("aria-invalid", "true");
        errEl.textContent = spec.msg;
        return null;
      }
      var val = Number(raw);
      if (!isFinite(val) || val < 0) {
        input.setAttribute("aria-invalid", "true");
        errEl.textContent = spec.msg;
        return null;
      }
      if (val > spec.max) {
        input.setAttribute("aria-invalid", "true");
        errEl.textContent = spec.maxMsg || "Слишком большое число";
        return null;
      }
      if (spec.integer && val !== Math.round(val)) {
        input.setAttribute("aria-invalid", "true");
        errEl.textContent = "Нужно целое число";
        return null;
      }
      input.setAttribute("aria-invalid", "false");
      errEl.textContent = "";
      return val;
    }

    function money(v) {
      return nf.format(Math.round(v)) + "\u00A0₽";
    }

    function compute() {
      var leads = readField("leads");
      var leadsPct = readField("leadsPct");
      var leadsCheck = readField("leadsCheck");
      var books = readField("books");
      var booksPct = readField("booksPct");
      var booksCheck = readField("booksCheck");

      var groupA = leads !== null && leadsPct !== null && leadsCheck !== null;
      var groupB = books !== null && booksPct !== null && booksCheck !== null;
      var filled = [leads, leadsPct, leadsCheck, books, booksPct, booksCheck].filter(function (v) {
        return v !== null;
      }).length;

      var a = groupA ? leads * (leadsPct / 100) * leadsCheck : null;
      var b = groupB ? books * (booksPct / 100) * booksCheck : null;

      partA.textContent = a === null ? "—" : money(a);
      partB.textContent = b === null ? "—" : money(b);

      totalEl.classList.toggle("is-empty", !(groupA && groupB));
      var resetBtn = document.getElementById("calcReset");
      if (resetBtn) resetBtn.disabled = filled === 0;

      if (groupA && groupB) {
        var sum = a + b;
        totalEl.textContent = money(sum);
        unitEl.textContent = "в неделю, по вашим числам";
        if (sum === 0) {
          hintEl.textContent = "Все значения нулевые — в зоне риска ноль.";
        } else {
          hintEl.textContent =
            "Заявки: " + nf.format(leads) + " × " + nf.format(leadsPct) + "% × " + money(leadsCheck) +
            " · Записи: " + nf.format(books) + " × " + nf.format(booksPct) + "% × " + money(booksCheck);
        }
      } else {
        totalEl.textContent = "—";
        unitEl.textContent = "в неделю";
        if (filled === 0) {
          hintEl.textContent = "Заполните шесть полей — расчёт появится здесь.";
        } else {
          hintEl.textContent = "Расчёт появится, когда заполнены все шесть полей.";
        }
      }
    }

    form.addEventListener("input", compute);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
    });
    form.addEventListener("reset", function () {
      window.setTimeout(function () {
        Object.keys(specs).forEach(function (id) {
          document.getElementById(id).setAttribute("aria-invalid", "false");
          document.getElementById("err-" + id).textContent = "";
        });
        compute();
      }, 0);
    });
    compute();
  }

  /* ── старт ────────────────────────────────────────────────────── */

  if ("scrollRestoration" in history) history.scrollRestoration = "manual";

  isFlow = flowQuery.matches;
  document.body.classList.toggle("is-flow", isFlow);
  if (isFlow) {
    paint(indexFromHash());
  } else {
    var start = indexFromHash();
    activate(start);
    if (start > 0) slides[start].focus({ preventScroll: true });
  }

  window.addEventListener("beforeprint", function () {
    if (dialog.open) dialog.close();
  });
})();
