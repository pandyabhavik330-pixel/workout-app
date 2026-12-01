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
  function globalGrams(mealId, item) {
    var v = state.portions[portionKey(mealId, item.id)];
    return typeof v === "number" && !isNaN(v) ? v : item.grams;
  }
  function dayPortions(dateStr) {
    var dd = state.diet[dateStr];
    return dd && dd.portions ? dd.portions : {};
  }
  function itemGrams(dateStr, mealId, item) {
    var dv = dayPortions(dateStr)[portionKey(mealId, item.id)];
    if (typeof dv === "number" && !isNaN(dv)) return dv;
    return globalGrams(mealId, item);
  }
  function usualGrams(mealId, item) { return globalGrams(mealId, item); }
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
      var g = itemGrams(dateStr, mealId, item);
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
    if (!dd) return t;
    DIET.forEach(function (meal) {
      if (!dd.meals || !dd.meals[meal.id]) return;
      var mt = mealTotals(dateStr, meal.id);
      NUTRITION.nutrients.forEach(function (n) { t[n.key] += mt[n.key]; });
    });
    extrasOf(dateStr).forEach(function (ex) {
      var et = extraTotals(ex);
      NUTRITION.nutrients.forEach(function (n) { t[n.key] += et[n.key]; });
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

  /* ---------- snap a meal (Google Gemini) ---------- */
  var GEMINI_STORE = "gemini:v1";
  var GEMINI_MODELS = ["gemini-3.8-flash", "gemini-4-hydrogen", "gemini-3.6-flash", "gemini-3.5-flash-lite"];
  var GEMINI_PROMPT = `You are a nutrition estimator for an Indian vegetarian user. Analyse the meal in the photo (and/or the description) and estimate what was eaten.
Rules:
- Identify each distinct food/dish. Use common Indian names where applicable (e.g. "aloo paratha", "dal tadka", "jeera rice").
- Estimate the portion in grams (or ml for drinks) from visual cues: plate/katori/glass size, spoon, hand. Assume a standard Indian dinner plate is ~27 cm, a katori ~150 ml.
- Assume typical Indian home-style preparation, and include the oil/ghee/butter/sugar normally used in that dish in its numbers, even if not visible.
- If the user's description gives quantities or ingredients, trust it over the photo.
- Values are for the estimated portion (not per 100 g). Use realistic values based on IFCT 2017 / USDA data.
- Units: kcal; protein, carbs, fat, fibre in g; vitA, vitD, B12, folate in µg; vitC, calcium, iron, magnesium, zinc, potassium, sodium in mg. Use 0 when negligible. Numbers only, no ranges or strings.
- If the image is not food, return an empty items array and explain in "notes".
Return ONLY JSON in exactly this shape:
{"items":[{"name":"","portion":"e.g. 2 medium pieces","grams":0,"kcal":0,"protein":0,"carbs":0,"fat":0,"fibre":0,"vitA":0,"vitC":0,"vitD":0,"B12":0,"folate":0,"calcium":0,"iron":0,"magnesium":0,"zinc":0,"potassium":0,"sodium":0}],"confidence":"low|medium|high","notes":"short assumptions, e.g. hidden ghee estimated"}
User's description (may be empty): `;

  function geminiCfg() {
    try {
      var s = JSON.parse(localStorage.getItem(GEMINI_STORE) || "{}");
      return { apiKey: s.apiKey || "", model: s.model || GEMINI_MODELS[0] };
    } catch (e) {
      return { apiKey: "", model: GEMINI_MODELS[0] };
    }
  }
  function saveGeminiCfg(apiKey, model) {
    localStorage.setItem(GEMINI_STORE, JSON.stringify({ apiKey: apiKey, model: model }));
  }
  function geminiFriendly(status, raw) {
    if ((status === 400 || status === 403) && /api.?key/i.test(raw || "")) return "Key invalid — check it in Settings";
    if (status === 429) return "Free limit reached for now; try later or pick another model in Settings";
    if (status === 404) return "Model not available, pick another in Settings";
    if (status === 500 || status === 503) return "Gemini is busy right now; try again in a few minutes";
    return "Request failed (HTTP " + status + ")";
  }
  function callGemini(parts) {
    var cfg = geminiCfg();
    var models = [cfg.model].concat(GEMINI_MODELS.filter(function (m) { return m !== cfg.model; }));
    var attempts = [models[0], models[0]].concat(models.slice(1));
    var i = 0;
    function next(lastErr) {
      if (i >= attempts.length) return Promise.reject(lastErr);
      var model = attempts[i], delay = i === 1 ? 1500 : 0;
      i++;
      return new Promise(function (r) { setTimeout(r, delay); })
        .then(function () { return callGeminiOnce(parts, cfg.apiKey, model); })
        .catch(function (e) {
          if (e && [404, 429, 500, 503].indexOf(e.status) >= 0) return next(e);
          throw e;
        });
    }
    return next();
  }
  function callGeminiOnce(parts, apiKey, model) {
    var cfg = { apiKey: apiKey, model: model };
    var ctrl = new AbortController();
    var to = setTimeout(function () { ctrl.abort(); }, 60000);
    return fetch("https://generativelanguage.googleapis.com/v1beta/models/" + cfg.model + ":generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: parts }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.2 }
      }),
      signal: ctrl.signal
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) {
          throw { friendly: geminiFriendly(res.status, t), raw: t, status: res.status };
        });
      }
      return res.json();
    }).then(function (j) {
      clearTimeout(to);
      var text = ((j.candidates || [])[0] && j.candidates[0].content && j.candidates[0].content.parts || [])
        .map(function (p) { return p.text || ""; }).join("");
      var clean = text.replace(/```/g, "");
      var a = clean.indexOf("{"), b = clean.lastIndexOf("}");
      if (a < 0 || b < a) throw { friendly: "Could not read the response", raw: text };
      try { return JSON.parse(clean.slice(a, b + 1)); } catch (pe) { throw { friendly: "Could not read the response", raw: text }; }
    }).catch(function (e) {
      clearTimeout(to);
      if (e && e.friendly) throw e;
      if (e && e.name === "AbortError") throw { friendly: "Timed out — try again", raw: "timeout" };
      throw { friendly: "Needs internet", raw: String(e && e.message || e) };
    });
  }
  function validateAnalysis(j) {
    var out = { items: [], confidence: "low", notes: "", unusual: false };
    if (!j || typeof j !== "object") return out;
    if (["low", "medium", "high"].indexOf(j.confidence) >= 0) out.confidence = j.confidence;
    if (typeof j.notes === "string") out.notes = j.notes;
    (Array.isArray(j.items) ? j.items : []).forEach(function (it) {
      if (!it || typeof it !== "object") return;
      var name = String(it.name || "").trim().slice(0, 80);
      if (!name) return;
      var item = { name: name, portion: String(it.portion || "") };
      var v = parseFloat(it.grams);
      item.grams = isFinite(v) && v >= 0 ? v : 0;
      NUTRITION.nutrients.forEach(function (n) {
        var x = parseFloat(it[n.key]);
        item[n.key] = isFinite(x) && x >= 0 ? x : 0;
      });
      if (item.kcal > 3000) { item.kcal = 3000; out.unusual = true; }
      out.items.push(item);
    });
    return out;
  }
  function fileToJpegBase64(file) {
    var bmpP;
    if (window.createImageBitmap) {
      try {
        bmpP = createImageBitmap(file, { imageOrientation: "from-image" });
      } catch (e) {
        bmpP = createImageBitmap(file);
      }
    } else {
      bmpP = new Promise(function (res, rej) {
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () { URL.revokeObjectURL(url); res(img); };
        img.onerror = rej;
        img.src = url;
      });
    }
    return bmpP.then(function (bmp) {
      var w = bmp.width, h = bmp.height;
      var sc = Math.min(1, 1024 / Math.max(w, h));
      var cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(w * sc));
      cv.height = Math.max(1, Math.round(h * sc));
      cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
      if (bmp.close) bmp.close();
      return cv.toDataURL("image/jpeg", 0.8).split(",")[1];
    });
  }
  function extrasOf(dateStr) {
    var dd = state.diet[dateStr];
    return dd && Array.isArray(dd.extras) ? dd.extras : [];
  }
  function extraTotals(ex) {
    var t = blankTotals();
    ex.items.forEach(function (it) {
      NUTRITION.nutrients.forEach(function (n) { t[n.key] += it[n.key] || 0; });
    });
    return t;
  }
  function nowHM() {
    var d = new Date();
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function itemText(dateStr, mealId, item) {
    var g = itemGrams(dateStr, mealId, item);
    var unit = itemUnit(item);
    var mark = typeof dayPortions(dateStr)[portionKey(mealId, item.id)] === "number" ? " (today)" : "";
    if (item.choice) {
      var c = NUTRITION.choices[item.choice];
      var sel = choiceFor(dateStr, item.choice);
      var opt = c.options.filter(function (o) { return o.food === sel; })[0];
      return c.label + ": " + (opt ? opt.label : sel) + " — " + g + " " + unit + mark;
    }
    return item.label + " — " + g + " " + unit + mark;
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
      var workoutOnly = currentView === "workout";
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
  var openPortionMeals = new Set();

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

    var extraN = extrasOf(dietDate).length;
    view.appendChild(el("p", "diet-summary",
      mealsDone(dietDate) + " / " + DIET.length + " meals" + (extraN ? " + " + extraN + " extra" : "")));

    /* today's nutrition panel */
    var totals = dayTotals(dietDate);
    var panel = el("div", "card diet-card nutr-panel");
    panel.appendChild(el("h2", null, "Today's nutrition"));
    var grid = el("div", "nutr-grid");
    var nutrRefs = {};
    NUTRITION.nutrients.forEach(function (n) {
      var v = totals[n.key];
      var pct = n.goal ? v / n.goal : 0;
      var cell = el("div", "nutr-cell");
      cell.appendChild(el("div", "nutr-label", n.label));
      var valEl = el("div", "nutr-val", n.limit
        ? fmtNutrient(n, v) + " / under " + fmtNutrient(n, n.goal) + " " + n.unit
        : fmtNutrient(n, v) + " / " + fmtNutrient(n, n.goal) + " " + n.unit);
      cell.appendChild(valEl);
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
      nutrRefs[n.key] = { val: valEl, fill: fill, n: n };
    });
    panel.appendChild(grid);
    view.appendChild(panel);
    function updateNutrPanel() {
      var t = dayTotals(dietDate);
      NUTRITION.nutrients.forEach(function (n) {
        var r = nutrRefs[n.key];
        var v = t[n.key];
        var pct = n.goal ? v / n.goal : 0;
        r.val.textContent = n.limit
          ? fmtNutrient(n, v) + " / under " + fmtNutrient(n, n.goal) + " " + n.unit
          : fmtNutrient(n, v) + " / " + fmtNutrient(n, n.goal) + " " + n.unit;
        r.fill.style.width = Math.min(pct, 1) * 100 + "%";
        var cls = n.limit ? (pct <= 1 ? "ok" : "over")
          : (pct >= 0.9 ? "ok" : pct >= 0.7 ? "warn" : "low");
        r.fill.className = "nutr-fill fill-" + cls;
      });
    }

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
      var liRefs = {};
      items.forEach(function (item) {
        var li = el("li");
        liRefs[item.id] = li;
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
      var macroBox = el("div", "meal-macros" + (done ? "" : " unticked"));
      var macroLine = el("div", "macro-line");
      var detBox = el("div", "nutr-details hidden");
      function refreshMealNums() {
        var mt = mealTotals(dietDate, meal.id);
        macroLine.textContent = "≈ " + Math.round(mt.kcal) + " kcal · P " +
          Math.round(mt.protein * 10) / 10 + " g · C " + Math.round(mt.carbs) +
          " g · F " + Math.round(mt.fat * 10) / 10 + " g";
        detBox.innerHTML = "";
        NUTRITION.nutrients.forEach(function (n) {
          detBox.appendChild(el("div", "nutr-detail-row",
            n.label + ": " + fmtNutrient(n, mt[n.key]) + " " + n.unit));
        });
      }
      refreshMealNums();
      macroBox.appendChild(macroLine);
      var detBtn = el("button", "btn details-btn", "Details");
      detBtn.addEventListener("click", function () {
        detBox.classList.toggle("hidden");
        detBtn.textContent = detBox.classList.contains("hidden") ? "Details" : "Hide";
      });
      macroBox.appendChild(detBtn);
      macroBox.appendChild(detBox);

      /* per-day portions editor */
      var editBtn = el("button", "btn details-btn", "Edit portions");
      var editBox = el("div", "portion-edit hidden");
      var resetL = el("button", "portion-reset", "Reset to usual");
      function mealHasOverrides() {
        var dp = dayPortions(dietDate);
        return items.some(function (it) { return typeof dp[portionKey(meal.id, it.id)] === "number"; });
      }
      function refreshResetLink() {
        resetL.classList.toggle("hidden", !mealHasOverrides());
      }
      items.forEach(function (item) {
        var rowP = el("div", "portion-row");
        rowP.appendChild(el("span", "portion-label", item.choice ? NUTRITION.choices[item.choice].label : item.label));
        if (item.choice) {
          var c2 = NUTRITION.choices[item.choice];
          var sel2 = document.createElement("select");
          sel2.className = "diet-choice";
          c2.options.forEach(function (o) {
            var opt = document.createElement("option");
            opt.value = o.food; opt.textContent = o.label;
            sel2.appendChild(opt);
          });
          sel2.value = choiceFor(dietDate, item.choice);
          sel2.addEventListener("change", function () {
            if (!dd.choices) dd.choices = {};
            dd.choices[item.choice] = sel2.value;
            save();
            renderDiet();
          });
          rowP.appendChild(sel2);
        }
        var key = portionKey(meal.id, item.id);
        var inp = document.createElement("input");
        inp.type = "text";
        inp.inputMode = "decimal";
        inp.className = "portion-input";
        inp.value = String(itemGrams(dietDate, meal.id, item));
        var status = el("span", "portion-status", "");
        function refreshRow(saved) {
          var hasOv = typeof dayPortions(dietDate)[key] === "number";
          rowP.classList.toggle("portion-changed", hasOv);
          status.textContent = hasOv
            ? (saved ? "Saved ✓ · " : "") + "usual " + usualGrams(meal.id, item) + " " + itemUnit(item)
            : (saved ? "Saved ✓" : "");
        }
        refreshRow(false);
        inp.addEventListener("input", function () {
          var v = parseFloat(inp.value.replace(",", "."));
          var usual = usualGrams(meal.id, item);
          if (!dd.portions) dd.portions = {};
          if (inp.value.trim() === "" || isNaN(v) || v < 0 || v === usual) delete dd.portions[key];
          else dd.portions[key] = v;
          save();
          refreshRow(true);
          liRefs[item.id].firstChild.textContent = itemText(dietDate, meal.id, item);
          refreshMealNums();
          updateNutrPanel();
          refreshResetLink();
        });
        inp.addEventListener("blur", function () {
          inp.value = String(itemGrams(dietDate, meal.id, item));
          refreshRow(false);
        });
        rowP.appendChild(inp);
        rowP.appendChild(el("span", "portion-unit", itemUnit(item)));
        rowP.appendChild(status);
        editBox.appendChild(rowP);
      });
      resetL.addEventListener("click", function () {
        if (!dd.portions) return;
        items.forEach(function (it) { delete dd.portions[portionKey(meal.id, it.id)]; });
        save();
        renderDiet();
      });
      refreshResetLink();
      editBox.appendChild(resetL);
      if (openPortionMeals.has(meal.id)) {
        editBox.classList.remove("hidden");
        editBtn.textContent = "Done editing";
      }
      editBtn.addEventListener("click", function () {
        var open = editBox.classList.toggle("hidden");
        editBtn.textContent = open ? "Edit portions" : "Done editing";
        if (open) openPortionMeals.delete(meal.id); else openPortionMeals.add(meal.id);
      });
      macroBox.appendChild(editBtn);
      macroBox.appendChild(editBox);
      card.appendChild(macroBox);
      view.appendChild(card);
    });

    renderExtras(view, dd);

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

  /* ---------- off-plan / snap a meal ---------- */
  function renderExtras(view, dd) {
    var exCard = el("div", "card diet-card");
    exCard.appendChild(el("h2", null, "Off-plan / extra meals"));

    if (!geminiCfg().apiKey) {
      var noKey = el("div", "snap-nokey");
      noKey.appendChild(el("p", "chart-note", "Add your free Gemini API key in Settings"));
      var go = el("button", "btn primary", "Open Settings");
      go.addEventListener("click", function () {
        document.querySelector('[data-view="settings"]').click();
      });
      noKey.appendChild(go);
      exCard.appendChild(noKey);
    } else {
      var btnRow = el("div", "snap-btns");
      var snapLab = el("label", "btn primary", "📷 Snap a meal");
      var fileIn = document.createElement("input");
      fileIn.type = "file";
      fileIn.accept = "image/*";
      fileIn.setAttribute("capture", "environment");
      fileIn.className = "hidden";
      snapLab.appendChild(fileIn);
      var descBtn = el("button", "btn primary", "✏️ Describe a meal");
      btnRow.appendChild(snapLab);
      btnRow.appendChild(descBtn);
      exCard.appendChild(btnRow);

      var panel = el("div", "snap-panel hidden");
      exCard.appendChild(panel);
      var photoFile = null;
      var mode = "text";

      function openPanel(m, file) {
        mode = m;
        photoFile = file || null;
        panel.innerHTML = "";
        panel.classList.remove("hidden");
        if (mode === "photo" && photoFile) {
          var img = document.createElement("img");
          img.className = "snap-thumb";
          img.src = URL.createObjectURL(photoFile);
          panel.appendChild(img);
        }
        var ta = document.createElement("textarea");
        ta.className = "diet-textarea snap-ta";
        ta.placeholder = "Add details, e.g. 2 rotis with ghee, 1 katori paneer sabzi";
        panel.appendChild(ta);
        var go = el("button", "btn teal snap-analyse", "Analyse");
        var status = el("div", "snap-status");
        var errBox = el("div", "snap-error hidden");
        panel.appendChild(go);
        panel.appendChild(status);
        panel.appendChild(errBox);
        go.addEventListener("click", function () {
          if (mode === "photo" && !photoFile) return;
          go.disabled = true;
          status.textContent = "Analysing…";
          errBox.classList.add("hidden");
          var userText = ta.value.trim() || "(none)";
          var partsP;
          if (mode === "photo") {
            partsP = fileToJpegBase64(photoFile).then(function (b64) {
              return [{ text: GEMINI_PROMPT + userText },
                      { inline_data: { mime_type: "image/jpeg", data: b64 } }];
            });
          } else {
            partsP = Promise.resolve([{ text: GEMINI_PROMPT + userText }]);
          }
          partsP.then(callGemini).then(function (j) {
            var a = validateAnalysis(j);
            showReview(panel, a, mode, ta.value.trim());
          }).catch(function (e) {
            go.disabled = false;
            status.textContent = "";
            errBox.classList.remove("hidden");
            errBox.innerHTML = "";
            errBox.appendChild(el("p", "snap-friendly", (e && e.friendly) || "Something went wrong"));
            if (e && e.raw) errBox.appendChild(el("p", "snap-raw", String(e.raw).slice(0, 300)));
          });
        });
      }

      fileIn.addEventListener("change", function () {
        if (fileIn.files[0]) openPanel("photo", fileIn.files[0]);
        fileIn.value = "";
      });
      descBtn.addEventListener("click", function () { openPanel("text", null); });

      function showReview(container, a, source, userText) {
        container.innerHTML = "";
        if (a.unusual) container.appendChild(el("p", "snap-flag", "⚠ Unusual value capped (kcal > 3000 in an item)"));
        var nameIn = document.createElement("input");
        nameIn.type = "text";
        nameIn.className = "snap-name";
        nameIn.value = "Off-plan meal " + nowHM();
        container.appendChild(nameIn);
        container.appendChild(el("p", "snap-conf", "Confidence: " + a.confidence + (a.notes ? " — " + a.notes : "")));

        var itemsBox = el("div");
        container.appendChild(itemsBox);
        var totalsLine = el("p", "macro-line snap-totals");
        container.appendChild(totalsLine);

        function renderItems() {
          itemsBox.innerHTML = "";
          a.items.forEach(function (it, idx) {
            var r = el("div", "snap-item");
            r.appendChild(el("span", "snap-item-name", it.name + (it.portion ? " (" + it.portion + ")" : "")));
            var g = document.createElement("input");
            g.type = "number";
            g.step = "0.5";
            g.min = "0";
            g.className = "portion-input";
            g.value = it.grams;
            if (!it._orig) {
              it._orig = { grams: it.grams };
              NUTRITION.nutrients.forEach(function (n) { it._orig[n.key] = it[n.key]; });
            }
            if (!it._orig.grams) g.disabled = true;
            g.addEventListener("input", function () {
              var v = parseFloat(g.value);
              if (!isFinite(v) || v < 0 || !it._orig.grams) return;
              var f = v / it._orig.grams;
              it.grams = v;
              NUTRITION.nutrients.forEach(function (n) { it[n.key] = it._orig[n.key] * f; });
              renderTotals();
            });
            r.appendChild(g);
            var rm = el("button", "snap-rm", "✕");
            rm.setAttribute("aria-label", "Remove item");
            rm.addEventListener("click", function () {
              a.items.splice(idx, 1);
              renderItems();
              renderTotals();
            });
            r.appendChild(rm);
            itemsBox.appendChild(r);
          });
        }
        function renderTotals() {
          var k = 0, p = 0, c = 0, f = 0;
          a.items.forEach(function (it) { k += it.kcal; p += it.protein; c += it.carbs; f += it.fat; });
          totalsLine.textContent = "≈ " + Math.round(k) + " kcal · P " + Math.round(p * 10) / 10 +
            " g · C " + Math.round(c) + " g · F " + Math.round(f * 10) / 10 + " g";
        }
        renderItems();
        renderTotals();

        container.appendChild(el("p", "chart-note", "If this replaced a planned meal, untick that meal above."));
        var row = el("div", "snap-btns");
        var saveB = el("button", "btn teal", "Save to " + dietDateLabel(dietDate));
        saveB.addEventListener("click", function () {
          if (!dd.extras) dd.extras = [];
          var items = a.items.map(function (it) {
            var o = { name: it.name, portion: it.portion, grams: it.grams };
            NUTRITION.nutrients.forEach(function (n) { o[n.key] = it[n.key]; });
            return o;
          });
          dd.extras.push({
            id: Date.now().toString(36),
            name: nameIn.value.trim() || "Off-plan meal",
            time: nowHM(),
            source: source,
            confidence: a.confidence,
            notes: a.notes,
            items: items
          });
          save();
          renderDiet();
        });
        var cancel = el("button", "btn", "Cancel");
        cancel.addEventListener("click", function () { panel.classList.add("hidden"); panel.innerHTML = ""; });
        row.appendChild(saveB);
        row.appendChild(cancel);
        container.appendChild(row);
      }
    }

    view.appendChild(exCard);

    /* saved extras */
    extrasOf(dietDate).forEach(function (ex) {
      var card2 = el("div", "card diet-card extra-card");
      var h = el("h2", null, ex.name + " · " + ex.time);
      card2.appendChild(h);
      var et = extraTotals(ex);
      card2.appendChild(el("div", "macro-line extra-macro",
        "≈ " + Math.round(et.kcal) + " kcal · P " + Math.round(et.protein * 10) / 10 +
        " g · C " + Math.round(et.carbs) + " g · F " + Math.round(et.fat * 10) / 10 + " g"));
      var detBtn = el("button", "btn details-btn", "Details");
      var detBox = el("div", "nutr-details hidden");
      ex.items.forEach(function (it) {
        detBox.appendChild(el("div", "nutr-detail-row extra-item-head",
          it.name + (it.portion ? " (" + it.portion + ")" : "") + " — " + it.grams + " g"));
        NUTRITION.nutrients.forEach(function (n) {
          detBox.appendChild(el("div", "nutr-detail-row",
            n.label + ": " + fmtNutrient(n, it[n.key] || 0) + " " + n.unit));
        });
      });
      detBtn.addEventListener("click", function () {
        detBox.classList.toggle("hidden");
        detBtn.textContent = detBox.classList.contains("hidden") ? "Details" : "Hide";
      });
      card2.appendChild(detBtn);
      card2.appendChild(detBox);
      var del = el("button", "btn danger extra-del", "Delete");
      del.addEventListener("click", function () {
        if (!confirm("Delete \"" + ex.name + "\"?")) return;
        dd.extras = extrasOf(dietDate).filter(function (x) { return x.id !== ex.id; });
        save();
        renderDiet();
      });
      card2.appendChild(del);
      view.appendChild(card2);
    });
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
      return dd && ((dd.meals && Object.keys(dd.meals).length) || (dd.extras && dd.extras.length));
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
    var head = ["Date"].concat(DIET.map(function (m) { return m.name; })).concat(["Meals done", "Notes", "Extras"])
      .concat(NUTRITION.nutrients.map(function (n) { return n.label + " (" + n.unit + ")"; }));
    var lines = [head.map(csvCell).join(",")];
    Object.keys(state.diet).sort().forEach(function (dStr) {
      var dd = state.diet[dStr];
      var row = [dStr];
      DIET.forEach(function (m) {
        row.push(dd.meals && dd.meals[m.id] ? "Yes" : "");
      });
      row.push(mealsDone(dStr), dd.note || "",
        extrasOf(dStr).map(function (x) { return x.name; }).join("; "));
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
      "Tap an amount to change it; it saves automatically. Changes apply to all days, past and future. Clear a box to go back to the default. To change just one day, use Edit portions on the Diet tab."));
    DIET.forEach(function (meal) {
      var items = NUTRITION.meals[meal.id] || [];
      if (!items.length) return;
      pblock.appendChild(el("h4", "portion-meal", meal.name));
      items.forEach(function (item) {
        var row = el("div", "portion-row");
        row.appendChild(el("span", "portion-label", item.choice ? NUTRITION.choices[item.choice].label + " (" + item.label + ")" : item.label));
        var inp = document.createElement("input");
        inp.type = "text";
        inp.inputMode = "decimal";
        inp.className = "portion-input";
        inp.value = String(globalGrams(meal.id, item));
        var key = portionKey(meal.id, item.id);
        var status = el("span", "portion-status", "");
        function mark() {
          var changed = typeof state.portions[key] === "number";
          row.classList.toggle("portion-changed", changed);
          status.textContent = changed ? "default " + item.grams : "";
        }
        mark();
        inp.addEventListener("input", function () {
          var v = parseFloat(inp.value.replace(",", "."));
          if (inp.value.trim() === "" || isNaN(v) || v < 0 || v === item.grams) delete state.portions[key];
          else state.portions[key] = v;
          save();
          mark();
          status.textContent = "Saved ✓";
          clearTimeout(inp._t);
          inp._t = setTimeout(mark, 1200);
        });
        inp.addEventListener("blur", function () { inp.value = String(globalGrams(meal.id, item)); });
        row.appendChild(inp);
        row.appendChild(el("span", "portion-unit", itemUnit(item)));
        row.appendChild(status);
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

    /* snap a meal / Gemini */
    var gblock = el("div", "settings-block");
    gblock.appendChild(el("h3", null, "Snap a meal (Google Gemini)"));
    var cfg = geminiCfg();
    var keyRow = el("div", "portion-row");
    keyRow.appendChild(el("span", "portion-label", "API key"));
    var keyIn = document.createElement("input");
    keyIn.type = "password";
    keyIn.className = "portion-input gemini-key";
    keyIn.value = cfg.apiKey;
    keyIn.autocomplete = "off";
    var showB = el("button", "btn gemini-show", "Show");
    showB.addEventListener("click", function () {
      var isPw = keyIn.type === "password";
      keyIn.type = isPw ? "text" : "password";
      showB.textContent = isPw ? "Hide" : "Show";
    });
    keyRow.appendChild(keyIn);
    keyRow.appendChild(showB);
    gblock.appendChild(keyRow);

    var mRow = el("div", "portion-row");
    mRow.appendChild(el("span", "portion-label", "Model"));
    var mSel = document.createElement("select");
    mSel.className = "diet-choice gemini-model";
    GEMINI_MODELS.forEach(function (m) {
      var o = document.createElement("option");
      o.value = m; o.textContent = m;
      mSel.appendChild(o);
    });
    mSel.value = cfg.model;
    mRow.appendChild(mSel);
    gblock.appendChild(mRow);

    var gStatus = el("p", "chart-note gemini-status");
    var gBtns = el("div");
    var saveK = el("button", "btn primary", "Save");
    saveK.addEventListener("click", function () {
      saveGeminiCfg(keyIn.value.trim(), mSel.value);
      gStatus.textContent = "Saved.";
    });
    var testK = el("button", "btn", "Test key");
    testK.addEventListener("click", function () {
      saveGeminiCfg(keyIn.value.trim(), mSel.value);
      testK.disabled = true;
      gStatus.textContent = "Testing…";
      callGemini([{ text: 'Reply with {"ok":true}' }]).then(function () {
        gStatus.textContent = "Key works ✓";
        testK.disabled = false;
      }).catch(function (e) {
        gStatus.textContent = (e && e.friendly) || "Test failed";
        if (e && e.raw) gStatus.textContent += " — " + String(e.raw).slice(0, 200);
        testK.disabled = false;
      });
    });
    var remK = el("button", "btn danger", "Remove key");
    remK.addEventListener("click", function () {
      localStorage.removeItem(GEMINI_STORE);
      keyIn.value = "";
      gStatus.textContent = "Key removed.";
    });
    gBtns.appendChild(saveK);
    gBtns.appendChild(testK);
    gBtns.appendChild(remK);
    gblock.appendChild(gBtns);
    gblock.appendChild(gStatus);
    var keyLink = document.createElement("a");
    keyLink.href = "https://aistudio.google.com/api-keys";
    keyLink.target = "_blank";
    keyLink.rel = "noopener";
    keyLink.textContent = "Get a free key";
    keyLink.className = "btn";
    gblock.appendChild(keyLink);
    gblock.appendChild(el("p", "chart-note portion-meta",
      "Free tier: Google may use what you send to improve its products. Estimates are approximate (±20–30%). " +
      "Needs internet. Your key is stored only on this device and is not included in backups."));
    view.appendChild(gblock);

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
