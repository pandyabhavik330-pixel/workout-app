/* Workout Tracker — vanilla JS, localStorage backed */
(function () {
  "use strict";

  var STORE_KEY = "workoutLog:v1";
  var WEEKS = 6;

  /* ---------- state ---------- */
  function blankState() {
    return { currentWeek: 1, log: {}, completed: {}, diet: {}, portions: {} };
  }
  function loadState() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return blankState();
      var s = JSON.parse(raw);
      if (!s || typeof s !== "object") return blankState();
      if (typeof s.currentWeek !== "number") s.currentWeek = 1;
      if (!s.log || typeof s.log !== "object") s.log = {};
      if (!s.completed || typeof s.completed !== "object") s.completed = {};
      if (!s.diet || typeof s.diet !== "object") s.diet = {};
      if (!s.portions || typeof s.portions !== "object") s.portions = {};
      return s;
    } catch (e) {
      return blankState();
    }
  }
  var state = loadState();
  var currentDayId = PLAN[0].id;
  var currentView = "workout";

  function save() {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  }
  function weekLog(week) {
    var k = String(week);
    if (!state.log[k]) state.log[k] = {};
    return state.log[k];
  }
  function entry(week, exId) {
    var wl = weekLog(week);
    if (!wl[exId]) wl[exId] = { sets: "", reps: "", load: "", done: false };
    return wl[exId];
  }
  function peekEntry(week, exId) {
    var wl = state.log[String(week)];
    return wl ? wl[exId] : null;
  }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function shiftDate(dateStr, delta) {
    var p = dateStr.split("-").map(Number);
    var d = new Date(p[0], p[1] - 1, p[2]);
    d.setDate(d.getDate() + delta);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function dietDay(dateStr) {
    if (!state.diet[dateStr]) state.diet[dateStr] = { meals: {}, note: "" };
    return state.diet[dateStr];
  }
  function mealsDone(dateStr) {
    var d = state.diet[dateStr];
    if (!d || !d.meals) return 0;
    return DIET.filter(function (m) { return d.meals[m.id]; }).length;
  }

  /* ---------- nutrition ---------- */
  function choiceFor(dateStr, choiceKey) {
    var dd = state.diet[dateStr];
    if (dd && dd.choices && dd.choices[choiceKey]) return dd.choices[choiceKey];
    var dates = Object.keys(state.diet).filter(function (d) { return d < dateStr; }).sort().reverse();
    for (var i = 0; i < dates.length; i++) {
      var c = state.diet[dates[i]].choices;
      if (c && c[choiceKey]) return c[choiceKey];
    }
    return NUTRITION.choices[choiceKey].default;
  }
  function portionKey(mealId, itemId) { return mealId + "." + itemId; }
  function itemGrams(mealId, item) {
    var v = state.portions[portionKey(mealId, item.id)];
    return typeof v === "number" && !isNaN(v) ? v : item.grams;
  }
  function itemFoodKey(dateStr, item) {
    if (item.choice) return choiceFor(dateStr, item.choice);
    return item.food;
  }
  function blankTotals() {
    var t = {};
    NUTRITION.nutrients.forEach(function (n) { t[n.key] = 0; });
    return t;
  }
  function mealTotals(dateStr, mealId) {
    var t = blankTotals();
    (NUTRITION.meals[mealId] || []).forEach(function (item) {
      var food = NUTRITION.foods[itemFoodKey(dateStr, item)];
      var g = itemGrams(mealId, item);
      if (!food) return;
      NUTRITION.nutrients.forEach(function (n) {
        t[n.key] += (food[n.key] || 0) * g / 100;
      });
    });
    return t;
  }
  function dayTotals(dateStr) {
    var t = blankTotals();
    var dd = state.diet[dateStr];
    if (!dd || !dd.meals) return t;
    DIET.forEach(function (meal) {
      if (!dd.meals[meal.id]) return;
      var mt = mealTotals(dateStr, meal.id);
      NUTRITION.nutrients.forEach(function (n) { t[n.key] += mt[n.key]; });
    });
    return t;
  }
  function fmtNutrient(n, v) {
    if (n.unit === "g") return v < 10 ? v.toFixed(1) : String(Math.round(v));
    return Math.abs(v) >= 10 ? String(Math.round(v)) : v.toFixed(1);
  }
  function itemUnit(item) {
    return item.food === "cd_milk" ? "ml" : "g";
  }
  function itemText(dateStr, mealId, item) {
    var g = itemGrams(mealId, item);
    var unit = itemUnit(item);
    if (item.choice) {
      var c = NUTRITION.choices[item.choice];
      var sel = choiceFor(dateStr, item.choice);
      var opt = c.options.filter(function (o) { return o.food === sel; })[0];
      return c.label + ": " + (opt ? opt.label : sel) + " — " + g + " " + unit;
    }
    return item.label + " — " + g + " " + unit;
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /* ---------- header ---------- */
  var weekSelect = document.getElementById("weekSelect");
  for (var w = 1; w <= WEEKS; w++) {
    var o = document.createElement("option");
    o.value = w; o.textContent = w;
    weekSelect.appendChild(o);
  }
  weekSelect.value = state.currentWeek;
  weekSelect.addEventListener("change", function () {
    state.currentWeek = parseInt(weekSelect.value, 10);
    save();
    renderWorkout();
    if (currentView === "progress") renderProgress();
  });

  var dayTabs = document.getElementById("dayTabs");
  PLAN.forEach(function (day, i) {
    var b = el("button", "day-tab" + (i === 0 ? " active" : ""), (i + 1) + ". " + day.name.replace(/^Day \d+ - /, ""));
    b.addEventListener("click", function () {
      currentDayId = day.id;
      dayTabs.querySelectorAll(".day-tab").forEach(function (t) { t.classList.remove("active"); });
      b.classList.add("active");
      renderWorkout();
    });
    dayTabs.appendChild(b);
  });

  /* ---------- bottom nav ---------- */
  document.querySelectorAll(".nav-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      currentView = btn.dataset.view;
      document.querySelectorAll(".nav-btn").forEach(function (b) { b.classList.toggle("active", b === btn); });
      document.querySelectorAll(".view").forEach(function (v) { v.classList.add("hidden"); });
      document.getElementById("view-" + currentView).classList.remove("hidden");
      var workoutOnly = currentView !== "diet";
      document.querySelector(".week-picker").classList.toggle("hidden", !workoutOnly);
      dayTabs.classList.toggle("hidden", !workoutOnly);
      if (currentView === "progress") renderProgress();
      if (currentView === "settings") renderSettings();
      if (currentView === "workout") renderWorkout();
      if (currentView === "diet") renderDiet();
    });
  });

  /* ---------- workout view ---------- */
  function targetText(ex) {
    var parts = [];
    if (ex.sets) parts.push(ex.sets);
    if (ex.reps) parts.push(ex.reps);
    if (!parts.length) return "";
    return "Target: " + parts.join(" × ");
  }

  function lastWeekText(exId) {
    var wk = state.currentWeek - 1;
    if (wk < 1) return "";
    var p = peekEntry(wk, exId);
    if (!p) return "";
    var bits = [];
    var sr = [];
    if (p.sets) sr.push(p.sets);
    if (p.reps) sr.push(p.reps);
    if (sr.length) bits.push(sr.join(" × "));
    if (p.load) bits.push("@ " + p.load);
    if (!bits.length) return "";
    return "Last week: " + bits.join(" ");
  }

  function renderWorkout() {
    var view = document.getElementById("view-workout");
    view.innerHTML = "";
    var day = PLAN.find(function (d) { return d.id === currentDayId; });
    var wk = state.currentWeek;

    day.sections.forEach(function (sec) {
      var card = el("div", "card");
      card.appendChild(el("h2", null, sec.name));
      sec.exercises.forEach(function (ex) {
        var e = entry(wk, ex.id);
        var row = el("div", "exercise" + (e.done ? " done" : ""));
        row.appendChild(el("div", "ex-name", ex.name));
        var t = targetText(ex);
        if (t) row.appendChild(el("div", "ex-target", t));
        if (ex.notes) row.appendChild(el("div", "ex-notes", ex.notes));

        var lw = lastWeekText(ex.id);
        if (lw) row.appendChild(el("div", "ex-last", lw));

        var inputs = el("div", "ex-inputs");
        [["Sets", "sets"], ["Reps", "reps"], ["Load", "load"]].forEach(function (pair) {
          var lab = el("label", null, pair[0]);
          var inp = document.createElement("input");
          inp.type = "text";
          inp.inputMode = "decimal";
          inp.value = e[pair[1]];
          inp.dataset.field = pair[1];
          inp.addEventListener("input", function () {
            e[pair[1]] = inp.value;
            save();
          });
          lab.appendChild(inp);
          inputs.appendChild(lab);
        });
        var doneLab = el("label", "ex-done");
        var cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = !!e.done;
        cb.addEventListener("change", function () {
          e.done = cb.checked;
          save();
          row.classList.toggle("done", cb.checked);
        });
        doneLab.appendChild(cb);
        doneLab.appendChild(document.createTextNode("Done"));
        inputs.appendChild(doneLab);
        row.appendChild(inputs);

        var actions = el("div", "ex-actions");
        var how = document.createElement("a");
        how.href = "https://www.youtube.com/results?search_query=" + encodeURIComponent(ex.name + " exercise form");
        how.target = "_blank";
        how.rel = "noopener";
        how.textContent = "How to";
        actions.appendChild(how);
        if (ex.guide) {
          var g = document.createElement("a");
          g.href = ex.guide;
          g.target = "_blank";
          g.rel = "noopener";
          g.textContent = "Open guide";
          actions.appendChild(g);
        }
        row.appendChild(actions);
        card.appendChild(row);
      });
      view.appendChild(card);
    });

    /* mark day complete */
    var bar = el("div", "complete-bar");
    var doneDate = state.completed[String(wk)] && state.completed[String(wk)][day.id];
    if (doneDate) {
      bar.appendChild(el("p", "done-note", "Completed on " + doneDate));
      var undo = el("button", "btn", "Undo completion");
      undo.addEventListener("click", function () {
        delete state.completed[String(wk)][day.id];
        save();
        renderWorkout();
      });
      bar.appendChild(undo);
    } else {
      var btn = el("button", "btn teal", "Mark day complete");
      btn.addEventListener("click", function () {
        if (!state.completed[String(wk)]) state.completed[String(wk)] = {};
        state.completed[String(wk)][day.id] = todayStr();
        save();
        renderWorkout();
      });
      bar.appendChild(btn);
    }
    view.appendChild(bar);
  }

  /* ---------- diet view ---------- */
  var dietDate = todayStr();

  function dietDateLabel(dateStr) {
    if (dateStr === todayStr()) return "Today";
    var p = dateStr.split("-").map(Number);
    return new Date(p[0], p[1] - 1, p[2])
      .toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  }

  function renderDiet() {
    var view = document.getElementById("view-diet");
    view.innerHTML = "";
    var dd = dietDay(dietDate);
    var today = todayStr();

    var row = el("div", "diet-date-row");
    var prev = el("button", "btn diet-nav-btn", "‹");
    prev.setAttribute("aria-label", "Previous day");
    prev.addEventListener("click", function () {
      dietDate = shiftDate(dietDate, -1);
      renderDiet();
    });
    var next = el("button", "btn diet-nav-btn", "›");
    next.setAttribute("aria-label", "Next day");
    next.disabled = dietDate >= today;
    next.addEventListener("click", function () {
      if (dietDate < today) {
        dietDate = shiftDate(dietDate, 1);
        renderDiet();
      }
    });
    row.appendChild(prev);
    row.appendChild(el("span", "diet-date-label", dietDateLabel(dietDate)));
    row.appendChild(next);
    view.appendChild(row);

    view.appendChild(el("p", "diet-summary", mealsDone(dietDate) + " / " + DIET.length + " meals"));

    /* today's nutrition panel */
    var totals = dayTotals(dietDate);
    var panel = el("div", "card diet-card nutr-panel");
    panel.appendChild(el("h2", null, "Today's nutrition"));
    var grid = el("div", "nutr-grid");
    NUTRITION.nutrients.forEach(function (n) {
      var v = totals[n.key];
      var pct = n.goal ? v / n.goal : 0;
      var cell = el("div", "nutr-cell");
      cell.appendChild(el("div", "nutr-label", n.label));
      var val = n.limit
        ? fmtNutrient(n, v) + " / under " + fmtNutrient(n, n.goal) + " " + n.unit
        : fmtNutrient(n, v) + " / " + fmtNutrient(n, n.goal) + " " + n.unit;
      cell.appendChild(el("div", "nutr-val", val));
      var barWrap = el("div", "nutr-bar");
      var fill = el("div", "nutr-fill");
      fill.style.width = Math.min(pct, 1) * 100 + "%";
      var cls;
      if (n.limit) cls = pct <= 1 ? "ok" : "over";
      else cls = pct >= 0.9 ? "ok" : pct >= 0.7 ? "warn" : "low";
      fill.classList.add("fill-" + cls);
      barWrap.appendChild(fill);
      cell.appendChild(barWrap);
      grid.appendChild(cell);
    });
    panel.appendChild(grid);
    view.appendChild(panel);

    DIET.forEach(function (meal) {
      var done = !!dd.meals[meal.id];
      var card = el("div", "card diet-card" + (done ? " done" : ""));
      var h = el("h2");
      var lab = el("label", "diet-meal-label");
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = done;
      cb.addEventListener("change", function () {
        dd.meals[meal.id] = cb.checked;
        if (!cb.checked) delete dd.meals[meal.id];
        save();
        renderDiet();
      });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(meal.name));
      h.appendChild(lab);
      card.appendChild(h);
      if (meal.note) card.appendChild(el("p", "ex-notes diet-note", meal.note));
      var items = NUTRITION.meals[meal.id] || [];
      var ul = document.createElement("ul");
      ul.className = "diet-items";
      items.forEach(function (item) {
        var li = el("li");
        li.appendChild(document.createTextNode(itemText(dietDate, meal.id, item)));
        if (item.choice) {
          var c = NUTRITION.choices[item.choice];
          var selEl = document.createElement("select");
          selEl.className = "diet-choice";
          c.options.forEach(function (o) {
            var opt = document.createElement("option");
            opt.value = o.food;
            opt.textContent = o.label;
            selEl.appendChild(opt);
          });
          selEl.value = choiceFor(dietDate, item.choice);
          selEl.addEventListener("change", function () {
            if (!dd.choices) dd.choices = {};
            dd.choices[item.choice] = selEl.value;
            save();
            renderDiet();
          });
          li.appendChild(selEl);
        }
        ul.appendChild(li);
      });
      card.appendChild(ul);

      /* macro summary + details */
      var mt = mealTotals(dietDate, meal.id);
      var macroBox = el("div", "meal-macros" + (done ? "" : " unticked"));
      macroBox.appendChild(el("div", "macro-line",
        "≈ " + Math.round(mt.kcal) + " kcal · P " + Math.round(mt.protein * 10) / 10 + " g · C " +
        Math.round(mt.carbs) + " g · F " + Math.round(mt.fat * 10) / 10 + " g"));
      var detBtn = el("button", "btn details-btn", "Details");
      var detBox = el("div", "nutr-details hidden");
      NUTRITION.nutrients.forEach(function (n) {
        detBox.appendChild(el("div", "nutr-detail-row",
          n.label + ": " + fmtNutrient(n, mt[n.key]) + " " + n.unit));
      });
      detBtn.addEventListener("click", function () {
        detBox.classList.toggle("hidden");
        detBtn.textContent = detBox.classList.contains("hidden") ? "Details" : "Hide";
      });
      macroBox.appendChild(detBtn);
      macroBox.appendChild(detBox);
      card.appendChild(macroBox);
      view.appendChild(card);
    });

    var noteBlock = el("div", "card diet-card");
    noteBlock.appendChild(el("h2", null, "Notes for the day"));
    var ta = document.createElement("textarea");
    ta.className = "diet-textarea";
    ta.placeholder = "e.g. skipped smoothie, had extra roti";
    ta.value = dd.note || "";
    ta.addEventListener("input", function () {
      dd.note = ta.value;
      save();
    });
    noteBlock.appendChild(ta);
    view.appendChild(noteBlock);
  }

  /* ---------- progress view ---------- */
  function renderProgress() {
    var view = document.getElementById("view-progress");
    view.innerHTML = "";

    /* completion grid */
    var block1 = el("div", "progress-block");
    block1.appendChild(el("h3", null, "Completion"));
    var wrap = el("div", "grid-wrap");
    var tbl = document.createElement("table");
    var thead = document.createElement("tr");
    thead.appendChild(el("th", null, "Week"));
    PLAN.forEach(function (d, i) { thead.appendChild(el("th", null, "Day " + (i + 1))); });
    tbl.appendChild(thead);
    for (var wk = 1; wk <= WEEKS; wk++) {
      var tr = document.createElement("tr");
      tr.appendChild(el("td", null, "W" + wk));
      PLAN.forEach(function (d) {
        var date = state.completed[String(wk)] && state.completed[String(wk)][d.id];
        var td = el("td", date ? "tick" : "", date ? "✓ " + date : "—");
        tr.appendChild(td);
      });
      tbl.appendChild(tr);
    }
    wrap.appendChild(tbl);
    block1.appendChild(wrap);
    view.appendChild(block1);

    /* diet last 14 days */
    var blockD = el("div", "progress-block");
    blockD.appendChild(el("h3", null, "Diet – last 14 days"));
    var today = todayStr();
    var dates = [];
    for (var i = 0; i < 14; i++) dates.push(shiftDate(today, -i));
    var total7 = 0, days7 = 0;
    dates.forEach(function (dStr, idx) {
      var done = mealsDone(dStr);
      if (idx < 7 && state.diet[dStr]) { total7 += done; days7++; }
      var r = el("div", "diet-prog-row");
      r.appendChild(el("span", "diet-prog-date", dietDateLabel(dStr)));
      r.appendChild(el("span", "diet-prog-count", done + "/" + DIET.length));
      var barWrap = el("div", "diet-prog-bar");
      var fill = el("div", "diet-prog-fill");
      fill.style.width = (done / DIET.length * 100) + "%";
      barWrap.appendChild(fill);
      r.appendChild(barWrap);
      blockD.appendChild(r);
    });
    blockD.appendChild(el("p", "chart-note",
      "Average last 7 days: " + (days7 ? (total7 / days7).toFixed(1) : "0") + " / " + DIET.length + " meals"));

    /* average daily intake, last 7 days with data */
    var dataDates = Object.keys(state.diet).filter(function (d) {
      var dd = state.diet[d];
      return dd && dd.meals && Object.keys(dd.meals).length;
    }).sort().reverse().slice(0, 7);
    blockD.appendChild(el("h4", null, "Average daily intake (last 7 days with data)"));
    if (!dataDates.length) {
      blockD.appendChild(el("p", "chart-note", "No meals ticked yet."));
    } else {
      var avgs = blankTotals();
      dataDates.forEach(function (d) {
        var dt = dayTotals(d);
        NUTRITION.nutrients.forEach(function (n) { avgs[n.key] += dt[n.key] / dataDates.length; });
      });
      var at = document.createElement("table");
      var ahr = document.createElement("tr");
      ["Nutrient", "Avg", "Goal", "%"].forEach(function (h) { ahr.appendChild(el("th", null, h)); });
      at.appendChild(ahr);
      NUTRITION.nutrients.forEach(function (n) {
        var tr = document.createElement("tr");
        tr.appendChild(el("td", null, n.label));
        tr.appendChild(el("td", null, fmtNutrient(n, avgs[n.key]) + " " + n.unit));
        tr.appendChild(el("td", null, (n.limit ? "under " : "") + fmtNutrient(n, n.goal) + " " + n.unit));
        tr.appendChild(el("td", null, Math.round(avgs[n.key] / n.goal * 100) + "%"));
        at.appendChild(tr);
      });
      var aw = el("div", "grid-wrap");
      aw.appendChild(at);
      blockD.appendChild(aw);
    }
    view.appendChild(blockD);

    /* exercise chart */
    var block2 = el("div", "progress-block");
    block2.appendChild(el("h3", null, "Load by week"));
    var sel = el("select");
    sel.id = "exerciseSelect";
    PLAN.forEach(function (d) {
      var og = document.createElement("optgroup");
      og.label = d.name;
      d.sections.forEach(function (sec) {
        sec.exercises.forEach(function (ex) {
          var opt = document.createElement("option");
          opt.value = ex.id;
          opt.textContent = ex.name;
          og.appendChild(opt);
        });
      });
      sel.appendChild(og);
    });
    block2.appendChild(sel);
    var chartBox = el("div");
    block2.appendChild(chartBox);
    var tblBox = el("div");
    block2.appendChild(tblBox);
    view.appendChild(block2);

    function drawExercise() {
      var exId = sel.value;
      chartBox.innerHTML = "";
      tblBox.innerHTML = "";
      var pts = [];
      var table = document.createElement("table");
      var hr = document.createElement("tr");
      ["Week", "Sets", "Reps", "Load"].forEach(function (h) { hr.appendChild(el("th", null, h)); });
      table.appendChild(hr);
      for (var wk = 1; wk <= WEEKS; wk++) {
        var e = peekEntry(wk, exId) || { sets: "", reps: "", load: "" };
        var tr = document.createElement("tr");
        tr.appendChild(el("td", null, "W" + wk));
        tr.appendChild(el("td", null, e.sets || "—"));
        tr.appendChild(el("td", null, e.reps || "—"));
        tr.appendChild(el("td", null, e.load || "—"));
        table.appendChild(tr);
        var v = parseFloat(e.load);
        if (!isNaN(v)) pts.push({ week: wk, val: v });
      }
      tblBox.appendChild(table);

      if (!pts.length) {
        chartBox.appendChild(el("p", "chart-note", "No numeric load logged yet"));
        return;
      }
      var W = 320, H = 160, padL = 36, padR = 12, padT = 14, padB = 24;
      var min = Math.min.apply(null, pts.map(function (p) { return p.val; }));
      var max = Math.max.apply(null, pts.map(function (p) { return p.val; }));
      if (min === max) { min -= 1; max += 1; }
      function x(wk) { return padL + (wk - 1) / (WEEKS - 1) * (W - padL - padR); }
      function y(v) { return padT + (1 - (v - min) / (max - min)) * (H - padT - padB); }
      var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" xmlns="http://www.w3.org/2000/svg">';
      svg += '<line x1="' + padL + '" y1="' + padT + '" x2="' + padL + '" y2="' + (H - padB) + '" stroke="#ccc"/>';
      svg += '<line x1="' + padL + '" y1="' + (H - padB) + '" x2="' + (W - padR) + '" y2="' + (H - padB) + '" stroke="#ccc"/>';
      svg += '<text x="4" y="' + (y(max) + 4) + '" font-size="9" fill="#666">' + max + "</text>";
      svg += '<text x="4" y="' + (y(min) + 4) + '" font-size="9" fill="#666">' + min + "</text>";
      for (var wk2 = 1; wk2 <= WEEKS; wk2++) {
        svg += '<text x="' + (x(wk2) - 4) + '" y="' + (H - 8) + '" font-size="9" fill="#666">W' + wk2 + "</text>";
      }
      var path = pts.map(function (p, i) {
        return (i === 0 ? "M" : "L") + x(p.week).toFixed(1) + "," + y(p.val).toFixed(1);
      }).join(" ");
      if (pts.length > 1) svg += '<path d="' + path + '" fill="none" stroke="#00D4A0" stroke-width="2"/>';
      pts.forEach(function (p) {
        svg += '<circle cx="' + x(p.week) + '" cy="' + y(p.val) + '" r="3.5" fill="#1F1B4D"/>';
        svg += '<text x="' + (x(p.week) - 8) + '" y="' + (y(p.val) - 6) + '" font-size="9" fill="#1F1B4D">' + p.val + "</text>";
      });
      svg += "</svg>";
      chartBox.innerHTML = svg;
    }
    sel.addEventListener("change", drawExercise);
    drawExercise();
  }

  /* ---------- settings view ---------- */
  function csvCell(v) {
    v = v == null ? "" : String(v);
    if (/[",\n\r]/.test(v)) return '"' + v.replace(/"/g, '""') + '"';
    return v;
  }
  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || "text/plain" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 100);
  }
  function exportCSV() {
    var head = ["Day", "Section", "Exercise", "Notes", "Target Sets", "Target Reps"];
    for (var w = 1; w <= WEEKS; w++) head.push("W" + w + " Sets", "W" + w + " Reps", "W" + w + " Load");
    var lines = [head.map(csvCell).join(",")];
    PLAN.forEach(function (d) {
      d.sections.forEach(function (sec) {
        sec.exercises.forEach(function (ex) {
          var row = [d.name, sec.name, ex.name, ex.notes, ex.sets, ex.reps];
          for (var wk = 1; wk <= WEEKS; wk++) {
            var e = peekEntry(wk, ex.id) || {};
            row.push(e.sets || "", e.reps || "", e.load || "");
          }
          lines.push(row.map(csvCell).join(","));
        });
      });
    });
    download("workout-log.csv", "﻿" + lines.join("\r\n"), "text/csv;charset=utf-8");
  }
  function exportDietCSV() {
    var head = ["Date"].concat(DIET.map(function (m) { return m.name; })).concat(["Meals done", "Notes"])
      .concat(NUTRITION.nutrients.map(function (n) { return n.label + " (" + n.unit + ")"; }));
    var lines = [head.map(csvCell).join(",")];
    Object.keys(state.diet).sort().forEach(function (dStr) {
      var dd = state.diet[dStr];
      var row = [dStr];
      DIET.forEach(function (m) {
        row.push(dd.meals && dd.meals[m.id] ? "Yes" : "");
      });
      row.push(mealsDone(dStr), dd.note || "");
      var dt = dayTotals(dStr);
      NUTRITION.nutrients.forEach(function (n) { row.push(Math.round(dt[n.key] * 10) / 10); });
      lines.push(row.map(csvCell).join(","));
    });
    download("diet-log.csv", "﻿" + lines.join("\r\n"), "text/csv;charset=utf-8");
  }

  function renderSettings() {
    var view = document.getElementById("view-settings");
    view.innerHTML = "";
    var block = el("div", "settings-block");
    block.appendChild(el("h3", null, "Data"));

    var csv = el("button", "btn primary", "Export to Excel (CSV)");
    csv.addEventListener("click", exportCSV);
    block.appendChild(csv);

    var dietCsv = el("button", "btn primary", "Export diet log (CSV)");
    dietCsv.addEventListener("click", exportDietCSV);
    block.appendChild(dietCsv);

    var bak = el("button", "btn", "Backup (JSON)");
    bak.addEventListener("click", function () {
      download("workout-backup.json", JSON.stringify(state, null, 2), "application/json");
    });
    block.appendChild(bak);

    var resLab = el("label", "btn", "Restore from backup");
    var file = document.createElement("input");
    file.type = "file";
    file.accept = ".json,application/json";
    file.className = "hidden";
    file.addEventListener("change", function () {
      var f = file.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var s = JSON.parse(reader.result);
          if (!s || typeof s !== "object" || typeof s.currentWeek !== "number" ||
              !s.log || typeof s.log !== "object" ||
              !s.completed || typeof s.completed !== "object") {
            alert("Invalid backup file.");
            return;
          }
          if (!confirm("Restore this backup? Current data will be overwritten.")) return;
          if (!s.diet || typeof s.diet !== "object") s.diet = {};
          if (!s.portions || typeof s.portions !== "object") s.portions = {};
          state = s;
          save();
          weekSelect.value = state.currentWeek;
          renderWorkout();
          alert("Backup restored.");
        } catch (e) {
          alert("Could not read backup file.");
        }
      };
      reader.readAsText(f);
      file.value = "";
    });
    resLab.appendChild(file);
    block.appendChild(resLab);

    /* diet portions */
    var pblock = el("div", "settings-block");
    pblock.appendChild(el("h3", null, "Diet portions"));
    pblock.appendChild(el("p", "chart-note",
      "Overrides apply to all days, past and future. Leave empty to use the default amount."));
    DIET.forEach(function (meal) {
      var items = NUTRITION.meals[meal.id] || [];
      if (!items.length) return;
      pblock.appendChild(el("h4", "portion-meal", meal.name));
      items.forEach(function (item) {
        var row = el("div", "portion-row");
        row.appendChild(el("span", "portion-label", item.choice ? NUTRITION.choices[item.choice].label + " (" + item.label + ")" : item.label));
        var inp = document.createElement("input");
        inp.type = "number";
        inp.step = "0.5";
        inp.min = "0";
        inp.className = "portion-input";
        inp.placeholder = String(item.grams) + " " + itemUnit(item);
        var cur = state.portions[portionKey(meal.id, item.id)];
        if (typeof cur === "number") inp.value = cur;
        inp.addEventListener("input", function () {
          var v = parseFloat(inp.value);
          if (inp.value === "" || isNaN(v)) delete state.portions[portionKey(meal.id, item.id)];
          else state.portions[portionKey(meal.id, item.id)] = v;
          save();
        });
        row.appendChild(inp);
        pblock.appendChild(row);
      });
    });
    var resetP = el("button", "btn", "Reset portions");
    resetP.addEventListener("click", function () {
      state.portions = {};
      save();
      renderSettings();
    });
    pblock.appendChild(resetP);
    pblock.appendChild(el("p", "chart-note portion-meta", NUTRITION.profile));
    pblock.appendChild(el("p", "chart-note portion-meta", NUTRITION.sources));
    pblock.appendChild(el("p", "chart-note portion-meta", "Values are estimates (±10–15% for home-cooked food)."));
    view.appendChild(pblock);

    var reset = el("button", "btn danger", "Reset all data");
    reset.addEventListener("click", function () {
      if (!confirm("Delete ALL logged data? This cannot be undone.")) return;
      state = blankState();
      save();
      weekSelect.value = 1;
      renderWorkout();
      alert("All data cleared.");
    });
    block.appendChild(reset);
    view.appendChild(block);
  }

  /* ---------- rest timer ---------- */
  var timerPanel = document.getElementById("timerPanel");
  var timerDisplay = document.getElementById("timerDisplay");
  var timerToggle = document.getElementById("timerToggle");
  var timerRemain = 0, timerId = null, audioCtx = null;

  function fmt(sec) {
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + ":" + String(s).padStart(2, "0");
  }
  function beep() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var t = audioCtx.currentTime;
      for (var i = 0; i < 3; i++) {
        var osc = audioCtx.createOscillator();
        var gn = audioCtx.createGain();
        osc.connect(gn); gn.connect(audioCtx.destination);
        osc.frequency.value = 880;
        gn.gain.setValueAtTime(0.4, t + i * 0.25);
        gn.gain.exponentialRampToValueAtTime(0.001, t + i * 0.25 + 0.2);
        osc.start(t + i * 0.25);
        osc.stop(t + i * 0.25 + 0.2);
      }
    } catch (e) { /* audio unavailable */ }
    if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
  }
  function stopTimer() {
    if (timerId) clearInterval(timerId);
    timerId = null;
    timerToggle.textContent = "Start";
  }
  function startTimer() {
    if (timerRemain <= 0) return;
    stopTimer();
    timerToggle.textContent = "Stop";
    var endAt = Date.now() + timerRemain * 1000;
    timerId = setInterval(function () {
      timerRemain = Math.max(0, Math.round((endAt - Date.now()) / 1000));
      timerDisplay.textContent = fmt(timerRemain);
      if (timerRemain <= 0) {
        stopTimer();
        beep();
      }
    }, 1000);
  }
  document.getElementById("timerFab").addEventListener("click", function () {
    timerPanel.classList.toggle("hidden");
  });
  document.getElementById("timerClose").addEventListener("click", function () {
    timerPanel.classList.add("hidden");
  });
  timerPanel.querySelectorAll(".timer-presets button").forEach(function (b) {
    b.addEventListener("click", function () {
      stopTimer();
      timerRemain = parseInt(b.dataset.sec, 10);
      timerDisplay.textContent = fmt(timerRemain);
      timerPanel.querySelectorAll(".timer-presets button").forEach(function (x) { x.classList.toggle("sel", x === b); });
    });
  });
  timerToggle.addEventListener("click", function () {
    if (timerId) stopTimer(); else startTimer();
  });

  /* ---------- init ---------- */
  renderWorkout();

  if (location.protocol.indexOf("http") === 0 && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(function () { /* SW registration failed */ });
  }
})();
