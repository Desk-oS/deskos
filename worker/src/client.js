/* Browser code. Each app is a self-contained function serialised with Function.prototype.toString and
   served from /static/*.js (CSP script-src 'self'). They must not reference anything outside themselves.
   DOM is built with textContent only (no innerHTML with data). */

export function siteApp() {
  function msg(id, text, ok) {
    var b = document.getElementById(id);
    if (!b) return;
    b.className = ok ? "ok-box" : "err-box";
    b.textContent = text;
  }
  function post(url, body) {
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "deskos-site" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: "HTTP " + r.status }; }); });
  }
  var f = document.getElementById("start-form");
  if (f) {
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var btn = f.querySelector("button[type=submit]");
      btn.disabled = true;
      var body = {};
      new FormData(f).forEach(function (v, k) { body[k] = String(v); });
      post("/start", body).then(function (j) {
        btn.disabled = false;
        msg("start-msg", j.ok ? j.message : (j.error || "Something went wrong."), j.ok);
        if (j.ok) f.reset();
      }).catch(function () { btn.disabled = false; msg("start-msg", "Network error. Try again.", false); });
    });
  }
  // generic JSON forms: <form data-post="/url"> with a [data-msg] box inside
  Array.prototype.forEach.call(document.querySelectorAll("form[data-post]"), function (g) {
    g.addEventListener("submit", function (e) {
      e.preventDefault();
      var btn = g.querySelector("button[type=submit]");
      var box = g.querySelector("[data-msg]");
      var show = function (text, ok) { if (box) { box.className = ok ? "ok-box" : "err-box"; box.textContent = text; } };
      btn.disabled = true;
      var body = {};
      new FormData(g).forEach(function (v, k) { body[k] = String(v); });
      post(g.getAttribute("data-post"), body).then(function (j) {
        btn.disabled = false;
        show(j.ok ? j.message : (j.error || "Something went wrong."), j.ok);
        if (j.ok && g.id === "weekly") g.reset();
      }).catch(function () { btn.disabled = false; show("Network error. Try again.", false); });
    });
  });
  var l = document.getElementById("lost-form");
  if (l) {
    l.addEventListener("submit", function (e) {
      e.preventDefault();
      var email = document.getElementById("l-email").value;
      post("/lost", { email: email }).then(function (j) { msg("lost-msg", j.ok ? j.message : (j.error || "Something went wrong."), j.ok); });
    });
  }
}

export function deskApp(CALC) {
  var D = JSON.parse(document.getElementById("page-data").textContent);
  var base = location.pathname.replace(/\/$/, "");
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "on") Object.keys(attrs.on).forEach(function (ev) { n.addEventListener(ev, attrs.on[ev]); });
      else if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== false) n.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function toast(t) {
    var b = el("div", { class: "toast", text: t });
    document.body.appendChild(b);
    setTimeout(function () { b.remove(); }, 4500);
  }
  function api(action, body) {
    if (D.sample) { toast("This is a sample desk. Get your own free desk to use this."); return Promise.reject(new Error("sample")); }
    return fetch(base + "/api/" + action, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Requested-With": "deskos-desk" }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: "HTTP " + r.status }; }); })
      .then(function (j) { if (!j.ok) throw new Error(j.error || "Something went wrong."); return j; });
  }
  function fail(e) { if (e && e.message !== "sample") toast(e.message); }

  // Tabs and contextual links from the in-desk Help Centre.
  var tabs = document.getElementById("tabs");
  function showTab(name, focus) {
    var t = tabs.querySelector('button[data-tab="' + name + '"]');
    if (!t) return;
    tabs.querySelectorAll("button[data-tab]").forEach(function (b) {
      var on = b === t;
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    document.querySelectorAll("[data-pane]").forEach(function (p) { p.classList.toggle("hide", p.getAttribute("data-pane") !== name); });
    if (name === "awards" && !awardsLoaded) loadAwards();
    if (focus) t.focus();
    window.scrollTo(0, 0);
  }
  tabs.addEventListener("click", function (e) {
    var t = e.target.closest("button[data-tab]");
    if (t) showTab(t.getAttribute("data-tab"), false);
  });
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-help-goto]");
    if (!b) return;
    e.preventDefault();
    showTab(b.getAttribute("data-help-goto"), true);
  });

  // ---- award radar
  var awardsLoaded = false;
  function money(cur, amt) { return amt > 0 ? (cur ? cur + " " : "") + Math.round(amt).toLocaleString("en-US") : ""; }
  function loadAwards(cc, q) {
    var box = document.getElementById("awards");
    if (!box) return;
    if (D.sample) { clear(box).appendChild(el("p", { class: "muted", text: "Award Radar opens on your own desk. It lists who won public contracts in your country, the signed price and how many firms bid." })); awardsLoaded = true; return; }
    clear(box).appendChild(el("p", { class: "muted", text: "Loading awards…" }));
    api("awards", { cc: cc || "", q: q || "" }).then(function (j) {
      awardsLoaded = true;
      clear(box);
      if (j.pro) {
        var opts = Object.keys(j.countries).map(function (k) { return el("option", { value: k, selected: k === j.cc, text: j.countries[k] }); });
        var sel = el("select", { id: "aw-cc" }, opts);
        var qi = el("input", { id: "aw-q", placeholder: "Sector words, e.g. water, audit, roads", value: q || "" });
        box.appendChild(el("div", { class: "row", style: "margin-bottom:10px" }, [sel, qi, el("button", { class: "btn small", text: "Show", on: { click: function () { loadAwards(sel.value, qi.value); } } })]));
        if (j.summary) box.appendChild(el("p", { class: "small muted", text: j.summary.notices + " awards in 12 months · " + (j.summary.avg_bidders || "-") + " bidders on average · " + j.summary.rejected + " bids set aside, " + j.summary.admin + " of them on paperwork" }));
      }
      if (!j.cc) { box.appendChild(el("p", { class: "muted", text: j.note })); return; }
      if (!j.awards.length) box.appendChild(el("p", { class: "muted", text: "No award notices for this country in this window yet." }));
      else {
        var head = ["Date", "Contract", "Bidders", "Winner", "Signed price"].concat(j.pro ? ["Evaluated bids"] : []);
        var rows = j.awards.map(function (a) {
          return el("tr", {}, [el("td", { class: "small", text: a.day }),
            el("td", {}, [el("a", { href: a.url, target: "_blank", rel: "noopener", text: a.title }), el("div", { class: "small muted", text: a.method })]),
            el("td", { text: String(a.bidders || "") }), el("td", { text: a.winner + (a.winner_cc && a.winner_cc !== j.cc ? " (" + a.winner_cc + ")" : "") }),
            el("td", { class: "small", text: money(a.currency, a.amount) })].concat(j.pro ? [el("td", { class: "small", text: a.low ? money(a.currency, a.low) + (a.high > a.low ? " to " + money(a.currency, a.high) : "") : "" })] : []));
        });
        box.appendChild(el("div", { class: "card", style: "overflow-x:auto" }, [el("table", {}, [el("thead", {}, [el("tr", {}, head.map(function (h) { return el("th", { text: h }); }))]), el("tbody", {}, rows)])]));
      }
      if (j.pro && j.foreign && j.foreign.length) {
        box.appendChild(el("h3", { text: "Subcontract radar" }));
        box.appendChild(el("p", { class: "small muted", text: "Firms from outside the region that won here in the last year. Local partners and subcontractors usually do part of this work." }));
        box.appendChild(el("ul", { class: "small" }, j.foreign.map(function (f) { return el("li", {}, [el("b", { text: f.winner + " (" + f.winner_cc + ")" }), " " + f.day + ": ", el("a", { href: f.url, target: "_blank", rel: "noopener", text: f.title })]); })));
      }
      if (!j.pro) box.appendChild(el("p", { class: "small" }, ["Your country, last 30 days. Pro opens all 18 countries, a full year, sector search, the evaluated price range and the subcontract radar. ", D.whop_url ? el("a", { href: D.whop_url, target: "_blank", rel: "noopener", text: "Upgrade to Pro" }) : null]));
    }).catch(function (e) { awardsLoaded = false; clear(box).appendChild(el("p", { class: "muted", text: (e && e.message) || "Could not load awards." })); });
  }

  // ---- signals
  var STAT = ["new", "reviewing", "pursuing", "submitted", "won", "lost", "skipped"];
  function daysLeft(d) {
    if (!d) return "";
    var n = Math.round((Date.parse(d + "T00:00:00Z") - Date.parse(new Date().toISOString().slice(0, 10) + "T00:00:00Z")) / 864e5); // calendar days (UTC)
    if (isNaN(n)) return "";
    return n < 0 ? "closed" : n === 0 ? "today" : n === 1 ? "1 day" : n + " days";
  }
  // ---- regions and sources (tender desk)
  function sourceName(id) {
    if (id === "manual") return "Added by you";
    var f = (D.sources || []).filter(function (x) { return x[0] === id; })[0];
    return f ? f[1] : id;
  }
  function renderFeed() {
    var box = document.getElementById("feed-prefs");
    if (!box) return;
    clear(box);
    var pro = Boolean(D.unit.caps && D.unit.caps.awards_year);
    var picked = (D.unit.regions || []).slice();
    var srcs = (D.unit.sources || []).slice();
    box.appendChild(el("h3", { text: "Regions and sources" }));
    box.appendChild(el("p", { class: "small muted", text: pro
      ? "Tick every region you want. Leave all sources ticked to get everything, or untick the ones you do not need. Up to " + D.unit.per_day + " new notices a day."
      : "The free desk follows one region, with notices from your own country first, from every source. Up to " + D.unit.per_day + " new notices a day. Pro follows as many regions as you like and lets you choose sources." }));
    var rbox = el("div", { style: "display:flex;flex-wrap:wrap;gap:6px 22px;margin:4px 0" });
    var inputs = [];
    (D.regions || []).forEach(function (r) {
      var inp = el("input", { type: pro ? "checkbox" : "radio", name: "f-region", value: r[0], style: "width:auto" });
      inp.checked = picked.indexOf(r[0]) >= 0;
      if (D.sample) inp.disabled = true;
      inputs.push(inp);
      rbox.appendChild(el("label", { class: "small", style: "font-weight:normal;white-space:nowrap;margin:0" }, [inp, " " + r[1]]));
    });
    box.appendChild(el("div", { class: "small", style: "font-weight:600;margin-top:6px", text: pro ? "Regions" : "Region" }));
    box.appendChild(rbox);
    var sinputs = [];
    if (pro) {
      var sbox = el("div", { style: "display:flex;flex-wrap:wrap;gap:6px 22px;margin:4px 0" });
      (D.sources || []).forEach(function (x) {
        var inp = el("input", { type: "checkbox", value: x[0], style: "width:auto" });
        inp.checked = !srcs.length || srcs.indexOf(x[0]) >= 0;
        sinputs.push(inp);
        sbox.appendChild(el("label", { class: "small", style: "font-weight:normal;white-space:nowrap;margin:0", title: x[2] }, [inp, " " + x[1] + (x[3] ? " (soon)" : "")]));
      });
      box.appendChild(el("div", { class: "small", style: "font-weight:600;margin-top:10px", text: "Sources" }));
      box.appendChild(sbox);
    } else {
      box.appendChild(el("p", { class: "small muted", style: "margin-top:8px" }, ["Sources: " + (D.sources || []).filter(function (x) { return !x[3]; }).map(function (x) { return x[1]; }).join(", ") + ". ", el("a", { href: "/sources", target: "_blank", rel: "noopener", text: "What each covers" })]));
    }
    if (D.sample) return;
    box.appendChild(el("button", { class: "btn small", style: "margin-top:10px", text: "Save and fetch", on: { click: function (e) {
      var regions = inputs.filter(function (i) { return i.checked; }).map(function (i) { return i.value; });
      if (!regions.length) { toast("Choose at least one region"); return; }
      var body = { regions: regions };
      if (pro) body.sources = sinputs.filter(function (i) { return i.checked; }).map(function (i) { return i.value; });
      if (pro && !body.sources.length) { toast("Keep at least one source ticked"); return; }
      e.target.disabled = true;
      api("feed", body).then(function (j) {
        e.target.disabled = false;
        D.unit = j.unit; D.signals = j.signals; renderFeed(); renderSignals();
        toast(j.added ? "Saved. " + j.added + " new notice" + (j.added === 1 ? "" : "s") + " added" : "Saved. New notices arrive with the next daily read");
      }).catch(function (er) { e.target.disabled = false; fail(er); });
    } } }));
  }
  function renderSignals() {
    var box = clear(document.getElementById("signals"));
    var list = D.signals || [];
    if (!list.length) { box.appendChild(el("div", { class: "empty", text: D.unit.feed ? "No open notices yet for your regions. New ones are read once a day; you can add regions above." : "No signals yet. Add the first one with \"Add a signal\"." })); return; }
    var tb = el("tbody");
    list.forEach(function (s) {
      var sel = el("select", { class: "status-select status-" + s.status, "aria-label": "Status for " + s.title, on: { change: function () { api("signal_status", { id: s.id, status: sel.value }).then(function () { s.status = sel.value; sel.className = "status-select status-" + sel.value; toast("Saved"); }).catch(fail); } } },
        STAT.map(function (x) { var o = el("option", { value: x, text: x }); if (x === s.status) o.selected = true; return o; }));
      var title = s.url ? el("a", { href: s.url, target: "_blank", rel: "noopener", text: s.title }) : el("span", { text: s.title });
      var scoreCell = s.score === null || s.score === undefined
        ? el("span", { class: "muted small", text: "not scored" })
        : el("div", {}, [el("span", { class: "score " + (s.score >= 60 ? "hi" : "lo"), text: String(s.score) }), el("div", { class: "small", text: s.score_why }), s.next_step ? el("div", { class: "small muted", text: "Next: " + s.next_step }) : null]);
      var del = s.source === "manual" ? el("button", { class: "btn small danger", text: "Delete", on: { click: function () { if (!confirm("Delete this signal?")) return; api("signal_delete", { id: s.id }).then(function () { D.signals = D.signals.filter(function (x) { return x.id !== s.id; }); renderSignals(); }).catch(fail); } } }) : null;
      tb.appendChild(el("tr", {}, [
        el("td", { "data-label": "Signal" }, [title, el("div", { class: "small muted", text: [sourceName(s.source), s.org, s.kind].filter(Boolean).join(" · ") }), s.contact ? el("div", { class: "small", text: "Contact in notice: " + s.contact }) : null, s.notes ? el("div", { class: "small", text: s.notes }) : null]),
        el("td", { "data-label": "Country", text: s.country || "" }),
        el("td", { "data-label": "Deadline" }, [el("div", { text: s.deadline || "" }), el("div", { class: "small muted", text: daysLeft(s.deadline) })]),
        el("td", { "data-label": "AI score" }, [scoreCell]),
        el("td", { "data-label": "Status" }, [sel, del]),
      ]));
    });
    box.appendChild(el("table", {}, [el("thead", {}, [el("tr", {}, ["Signal", "Country", "Deadline", "AI score (your key)", "Status"].map(function (h) { return el("th", { text: h }); }))]), tb]));
  }
  function renderSignalTools() {
    var t = clear(document.getElementById("signals-tools"));
    var form = el("form", { class: "card hide", style: "flex-basis:100%" });
    var f = {};
    [["title", "Title"], ["org", "Organisation"], ["country", "Country"], ["deadline", "Deadline (YYYY-MM-DD)"], ["url", "Link"], ["notes", "Notes"]].forEach(function (x) {
      f[x[0]] = el(x[0] === "notes" ? "textarea" : "input", { id: "s-" + x[0], maxlength: x[0] === "notes" ? "1000" : "300", type: x[0] === "deadline" ? "date" : "text" });
      form.appendChild(el("label", { for: "s-" + x[0], text: x[1] }));
      form.appendChild(f[x[0]]);
    });
    form.appendChild(el("button", { class: "btn", type: "submit", style: "margin-top:10px", text: "Add signal" }));
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var body = {};
      Object.keys(f).forEach(function (k) { body[k] = f[k].value; });
      api("signal_add", body).then(function (j) { D.signals.unshift(j.signal); renderSignals(); form.reset(); form.classList.add("hide"); toast("Added"); }).catch(fail);
    });
    t.appendChild(el("button", { class: "btn small", text: "Add a signal", on: { click: function () { form.classList.toggle("hide"); } } }));
    t.appendChild(el("button", { class: "btn small alt", text: "Score unscored with my AI key", on: { click: function (e) {
      var b = e.target; b.disabled = true;
      api("score").then(function (j) { b.disabled = false; toast(j.scored ? "Scored " + j.scored + " signals with " + j.model : "Nothing to score"); if (j.signals) { D.signals = j.signals; renderSignals(); } })
        .catch(function (er) { b.disabled = false; fail(er); });
    } } }));
    if (D.unit.caps && D.unit.caps.csv_export && !D.sample) t.appendChild(el("a", { class: "btn small alt", href: base + "/export.csv", text: "Export CSV" }));
    t.appendChild(form);
  }

  // ---- calculators
  function renderCalcs() {
    var box = clear(document.getElementById("calcs"));
    (D.calculators || []).forEach(function (c) {
      var vals = {};
      var outs = el("div", { class: "outs" });
      function update() {
        clear(outs);
        CALC.run(c, vals).forEach(function (r) { outs.appendChild(el("div", {}, [el("span", { text: r.label }), el("b", { text: CALC.format(r) })])); });
      }
      var card = el("div", { class: "card calc" }, [el("h3", { text: c.id + " · " + c.title }), el("p", { class: "small muted", text: c.what })]);
      c.inputs.forEach(function (inp) {
        var id = c.id + "-" + inp[0];
        var input = el("input", { id: id, class: "calc-input", type: inp[2] === "date" ? "date" : "number", step: "any", value: inp[2] === "date" ? "" : String(inp[3]) });
        input.addEventListener("input", function () { vals[inp[0]] = input.value; update(); });
        card.appendChild(el("label", { for: id, text: inp[1] + (inp[2] === "pct" ? " (%)" : "") }));
        card.appendChild(input);
      });
      card.appendChild(outs);
      c.outs.forEach(function (o) { card.appendChild(el("div", { class: "f", text: o[0] + " = " + o[1] })); });
      update();
      box.appendChild(card);
    });
  }

  // ---- assets and keywords
  function renderProfile() {
    var box = clear(document.getElementById("profile"));
    var assets = el("textarea", { id: "p-assets", maxlength: "3000" }); assets.value = D.unit.assets || "";
    var kws = el("input", { id: "p-kw", maxlength: "500" }); kws.value = D.unit.keywords || "";
    var canDigest = Boolean(D.unit.caps && D.unit.caps.digest);
    var filterNotices = Boolean(D.unit.caps && D.unit.caps.keyword_sources);
    var dig = el("input", { id: "p-dig", type: "checkbox", style: "width:auto" }); dig.checked = canDigest && Boolean(D.unit.digest_on);
    box.appendChild(el("h3", { text: "Assets and keywords" }));
    box.appendChild(el("p", { class: "small muted", text: "Describe what your firm offers: services, routes, sectors, registrations. Your AI key uses this to score signals." }));
    box.appendChild(el("label", { for: "p-assets", text: "What we offer" })); box.appendChild(assets);
    box.appendChild(el("label", { for: "p-kw", text: "Keywords (comma separated)" })); box.appendChild(kws);
    box.appendChild(el("p", { class: "small muted", text: D.unit.feed ? (filterNotices ? "Only notices that mention one of these keywords are added (leave empty for all)." : "Keywords help AI scoring. Paid packages can also filter which notices are added.") : "Keywords help the AI scoring." }));
    if (canDigest) box.appendChild(el("label", {}, [dig, " Email me when new matching notices arrive"]));
    box.appendChild(el("button", { class: "btn", style: "margin-top:10px", text: "Save", on: { click: function () {
      api("profile", { assets: assets.value, keywords: kws.value, digest_on: dig.checked }).then(function () { D.unit.assets = assets.value; D.unit.keywords = kws.value; D.unit.digest_on = dig.checked; toast("Saved"); }).catch(fail);
    } } }));
  }

  // ---- AI key
  function renderAi() {
    var box = clear(document.getElementById("ai"));
    box.appendChild(el("h3", { text: "Your AI key" }));
    box.appendChild(el("p", { class: "small", text: D.unit.ai_configured ? "A " + (D.providers[D.unit.ai_provider] || {}).label + " key is saved (" + D.unit.ai_key_hint + "). It is stored encrypted and only used for your desk." : "No key saved. Without a key nothing is scored. Pick a provider, create a free key, and paste it here." }));
    var prov = el("select", { id: "a-prov" }, Object.keys(D.providers).map(function (k) { var o = el("option", { value: k, text: D.providers[k].label }); if (k === (D.unit.ai_provider || "gemini")) o.selected = true; return o; }));
    var key = el("input", { id: "a-key", type: "password", autocomplete: "off", maxlength: "200", placeholder: "Paste your API key" });
    var help = el("div", { class: "note small", style: "margin-top:10px" });
    function showHelp() {
      clear(help);
      var p = D.providers[prov.value];
      help.appendChild(el("div", { text: p.note }));
      help.appendChild(el("a", { class: "btn small", style: "margin-top:8px", href: p.signup, target: "_blank", rel: "noopener", text: "Sign up ↗" }));
    }
    prov.addEventListener("change", showHelp);
    box.appendChild(el("label", { for: "a-prov", text: "Provider" })); box.appendChild(prov);
    box.appendChild(help); showHelp();
    box.appendChild(el("label", { for: "a-key", text: "API key" })); box.appendChild(key);
    var row = el("div", { class: "btn-row", style: "margin-top:10px" });
    row.appendChild(el("button", { class: "btn", text: "Save", on: { click: function () { api("ai_save", { provider: prov.value, key: key.value }).then(function (j) { D.unit = j.unit; key.value = ""; renderAi(); toast("Key saved"); }).catch(fail); } } }));
    row.appendChild(el("button", { class: "btn alt", text: "Test", on: { click: function () { api("ai_test").then(function (j) { toast("The key works (" + j.model + ")"); }).catch(fail); } } }));
    if (D.unit.ai_configured) row.appendChild(el("button", { class: "btn danger", text: "Remove", on: { click: function () { api("ai_remove").then(function (j) { D.unit = j.unit; renderAi(); toast("Key removed"); }).catch(fail); } } }));
    box.appendChild(row);
  }

  // ---- Sources with your own keys (BYOK)
  function renderSources() {
    var box = clear(document.getElementById("sources"));
    box.appendChild(el("h3", { text: "Your own tender sources and API keys" }));
    box.appendChild(el("p", { class: "small muted", text: "Bidfold supplies the thirteen public sources. If you already have a key for a source the operator does not run, add it here: the key is sealed with your desk secret, never shown again, and only your desk uses it." }));
    if (!(D.unit.caps && D.unit.caps.byok_sources)) {
      box.appendChild(el("p", { class: "note small", text: "Your own source keys are included in Bidfold Pro and above. Everything else on this desk keeps working." }));
    }
    var saved = {};
    (D.byok || []).forEach(function (k) { saved[k.source] = k; });
    (D.byok_specs || []).forEach(function (spec) {
      var state = saved[spec.id];
      var keyIn = el("input", { type: "password", placeholder: state && state.saved ? "saved (paste a new one to replace)" : "paste your key", autocomplete: "off" });
      var urlIn = spec.id === "ocds" ? el("input", { placeholder: "https://portal.example.gov/api/ocds/releases", value: (state && state.extra) || "" }) : null;
      var out = el("div", { class: "small", style: "margin-top:6px" });
      var card = el("div", { class: "card", style: "margin-bottom:12px" }, [
        el("b", { text: spec.label }),
        el("div", { class: "small muted", text: spec.about }),
        el("ul", { class: "small muted" }, (spec.steps || []).map(function (x) { return el("li", { text: x }); })),
        el("label", { text: spec.needs }), keyIn,
      ]);
      if (urlIn) { card.appendChild(el("label", { text: "Feed URL" })); card.appendChild(urlIn); }
      var row = el("div", { class: "row", style: "margin-top:8px" });
      row.appendChild(el("button", { class: "btn small", text: state ? "Replace" : "Save", on: { click: function (e) {
        e.target.disabled = true;
        api("source_key_save", { source: spec.id, key: keyIn.value, extra: urlIn ? urlIn.value : "" }).then(function (j) {
          D.byok = j.byok || D.byok; D.signals = j.signals || D.signals; keyIn.value = ""; renderSources(); renderSignals();
          var result = j.added && j.added[spec.id];
          if (result && result.error) throw new Error("Saved, but the feed fetch failed: " + result.error);
          toast("Saved" + (result ? ": " + result.added + " new notices" : ""));
        })
          .catch(function (er) { e.target.disabled = false; fail(er); });
      } } }));
      if (state) {
        row.appendChild(el("button", { class: "btn small alt", text: "Test", on: { click: function (e) { e.target.disabled = true; api("source_key_test", { source: spec.id }).then(function (j) { e.target.disabled = false; out.textContent = "Works: " + j.test.found + " notices found just now."; }).catch(function (er) { e.target.disabled = false; out.textContent = er.message; }); } } }));
        row.appendChild(el("button", { class: "btn small alt", text: "Fetch now", on: { click: function (e) { e.target.disabled = true; api("source_key_fetch", {}).then(function (j) {
          D.signals = j.signals || D.signals; renderSignals();
          var result = j[spec.id];
          if (result && result.error) throw new Error(result.error);
          out.textContent = result ? "Fetched: " + result.added + " new notices." : "Fetched.";
          e.target.disabled = false;
        }).catch(function (er) { e.target.disabled = false; out.textContent = er.message; }); } } }));
        row.appendChild(el("button", { class: "btn small danger", text: "Remove", on: { click: function () { if (!confirm("Remove this feed and its saved key?")) return; api("source_key_remove", { source: spec.id }).then(function (j) { D.byok = j.byok; renderSources(); }).catch(fail); } } }));
      }
      card.appendChild(row); card.appendChild(out);
      box.appendChild(card);
    });
    box.appendChild(el("p", { class: "small muted", text: "No key of your own? The public sources keep running. Nothing on this desk needs your key to work." }));
  }

  // ---- plan
  function renderPlan() {
    var box = clear(document.getElementById("plan"));
    var paid = D.unit.plan && D.unit.plan !== "free";
    var mine = D.plans[D.unit.plan] || D.plans.free;
    box.appendChild(el("h3", { text: paid ? "You are on " + mine.name : "You are on the free desk" }));
    if (paid && D.unit.licence_expires) box.appendChild(el("p", { class: "small", text: "Paid until " + D.unit.licence_expires.slice(0, 10) + ". Each Whop renewal extends it." }));
    box.appendChild(el("p", { text: mine.name + " · " + mine.price }));
    box.appendChild(el("ul", {}, mine.features.map(function (x) { return el("li", { text: x }); })));
    (D.upgrade || []).filter(function (u) { return u.id !== "free" && u.url; }).forEach(function (u) {
      box.appendChild(el("div", { class: "card", style: "margin:8px 0" }, [
        el("b", { text: u.name + " · " + u.price }),
        el("div", {}, [el("a", { class: "btn small", style: "margin-top:6px", href: u.url, target: "_blank", rel: "noopener", text: "Upgrade on Whop ↗" }),
          el("div", { class: "small muted", text: "Use the same email as this desk (" + D.unit.email + ") so it switches on by itself." })]),
      ]));
    });
    if (!paid) {
      var packageLine = ["free", "pro", "bid_desk", "complete"].map(function (id) { var p = D.plans[id]; return p ? p.name.replace("Bidfold ", "") + " (" + p.price + ")" : ""; }).filter(Boolean).join(", ");
      box.appendChild(el("p", { class: "note small", text: "Four packages: " + packageLine + ". See them side by side at /plans." }));
    }
    if (D.services && D.services.length) {
      box.appendChild(el("h3", { text: "When you want a person on it", style: "margin-top:22px" }));
      D.services.forEach(function (s) {
        box.appendChild(el("div", { class: "card", style: "margin:8px 0" }, [
          el("b", { text: s.name + " · " + s.price }), el("div", { class: "small muted", text: s.feeling }),
          s.url ? el("a", { class: "btn small", style: "margin-top:6px", href: s.url, target: "_blank", rel: "noopener", text: "Buy on Whop ↗" }) : el("div", { class: "small muted", text: "Checkout opens soon." }),
        ]));
      });
      box.appendChild(el("p", { class: "small muted", text: "Buy with the same email as this desk (" + D.unit.email + ") and everything links up by itself." }));
    }
    var lic = el("input", { id: "lic", maxlength: "300", placeholder: "DK1.…" });
    box.appendChild(el("label", { for: "lic", text: "Have a licence key? Paste it here" })); box.appendChild(lic);
    box.appendChild(el("button", { class: "btn alt", style: "margin-top:8px", text: "Apply key", on: { click: function () { api("licence", { key: lic.value }).then(function () { location.reload(); }).catch(fail); } } }));
    box.appendChild(el("h3", { text: "Your desk link", style: "margin-top:22px" }));
    box.appendChild(el("p", { class: "small", text: "Your emailed link is your login. If someone else may have it, get a fresh one: the old link stops working and the new one is emailed to " + D.unit.email + "." }));
    box.appendChild(el("button", { class: "btn alt", text: "Send me a fresh link", on: { click: function () { if (!confirm("The current link will stop working. Continue?")) return; api("relink").then(function (j) { toast(j.message); }).catch(fail); } } }));
  }

  renderFeed(); renderSignalTools(); renderSignals(); renderCalcs(); renderProfile(); renderAi(); renderSources(); renderPlan();
}

export function consoleApp() {
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "on") Object.keys(attrs.on).forEach(function (ev) { n.addEventListener(ev, attrs.on[ev]); });
      else if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== false) n.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function toast(t) { var b = el("div", { class: "toast", text: t }); document.body.appendChild(b); setTimeout(function () { b.remove(); }, 5000); }
  // Award leads keep a JSON note: t title, c country, d day, n bidders, r role, h how the contact was found, p page.
  function leadNote(l) {
    if (l.source !== "wb_award") return l.note ? [el("div", { class: "muted", text: l.note })] : [];
    var n = {};
    try { n = JSON.parse(l.note || "{}"); } catch (e) { n = {}; }
    var out = [el("div", { class: "muted", text: "Bid: " + (n.t || "?") + " (" + (n.c || l.country_code) + ", " + (n.d || "") + (n.n ? ", " + n.n + " bidders" : "") + ")" })];
    if (n.h) out.push(el("div", { class: "muted", text: "Email from: " + n.h + (n.p ? " " + n.p : "") }));
    if (l.status === "no_email") out.push(el("div", {}, [el("a", { href: "https://www.linkedin.com/search/results/companies/?keywords=" + encodeURIComponent(l.name), target: "_blank", rel: "noopener", text: "Find on LinkedIn" })]));
    return out;
  }
  function api(path, body) {
    return fetch("/api/" + path, { method: body ? "POST" : "GET", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Requested-With": "deskos-console" }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { if (r.status === 401) { location.href = "/admin"; throw new Error("Logged out"); } return r.json().catch(function () { return { ok: false, error: "HTTP " + r.status }; }); })
      .then(function (j) { if (!j.ok) throw new Error(j.error || "Failed"); return j; });
  }
  function fail(e) { toast(e.message); }
  function table(heads, rows) {
    return el("table", {}, [el("thead", {}, [el("tr", {}, heads.map(function (h) { return el("th", { text: h }); }))]), el("tbody", {}, rows)]);
  }
  function input(id, label, attrs) { var i = el(attrs && attrs.tag === "textarea" ? "textarea" : "input", Object.assign({ id: id }, attrs || {})); i.removeAttribute("tag"); return el("div", { class: "field" }, [el("label", { for: id, text: label }), i]); }
  function select(id, label, opts, val) { return el("div", { class: "field" }, [el("label", { for: id, text: label }), el("select", { id: id }, opts.map(function (o) { var x = el("option", { value: o[0], text: o[1] }); if (o[0] === val) x.selected = true; return x; }))]); }
  function v(id) { var n = document.getElementById(id); return n ? (n.type === "checkbox" ? n.checked : n.value) : ""; }
  var META = null;
  var pane = document.getElementById("pane");

  function card(title, kids) { return el("div", { class: "card", style: "margin-bottom:14px" }, [title ? el("h3", { text: title }) : null].concat(kids)); }
  function kv(obj) { return el("table", {}, [el("tbody", {}, Object.keys(obj).map(function (k) { return el("tr", {}, [el("td", { text: k }), el("td", { text: String(obj[k]) })]); }))]); }

  var views = {
    overview: function () {
      return api("overview").then(function (j) {
        clear(pane);
        pane.appendChild(el("div", { class: "grid" }, [
          card("Desks", [kv(j.desks)]), card("Leads", [kv(j.leads)]), card("Mail today", [kv(j.mail_today)]), card("Today's meters", [kv(j.meters)]),
        ]));
        pane.appendChild(card("Daily cycle", [el("p", { class: "small muted", text: "Runs by itself at 05:00 UTC, after the 04:20 UTC tender harvest: new notices into desks (World Bank fallback if the harvest is late), paid-tier scoring and digests, one OpenStreetMap hunt, first touches (if AUTO_OUTREACH is on), licence expiry, clean-up." }),
          el("p", { class: "small", text: "Last run: " + (j.last_cycle || "never") }),
          el("button", { class: "btn small", text: "Run it now", on: { click: function (e) { e.target.disabled = true; api("cycle", {}).then(function (r) { toast("Done: " + JSON.stringify(r.result).slice(0, 300)); views.overview(); }).catch(function (er) { e.target.disabled = false; fail(er); }); } } })]));
        var h = j.harvest || { sources: [] };
        pane.appendChild(card("Tender harvest", [
          el("p", { class: "small" + (h.fresh ? "" : " bad"), text: h.at ? ("Last harvest " + h.at.replace("T", " ").slice(0, 16) + " UTC (" + h.age_hours + " h ago): " + h.total + " open notices stored, " + h.pruned + " closed ones pruned." + (h.fresh ? "" : " Older than 36 h: desks use the World Bank fallback until the next harvest.")) : "No harvest yet. GitHub Actions runs harvest.yml daily at 04:20 UTC; desks use the World Bank fallback until then." }),
          table(["Source", "Status", "Last success", "Fetched", "New", "Open now", "Error"], h.sources.map(function (x) { return el("tr", {}, [el("td", { text: x.name }), el("td", { class: x.status === "ok" ? "" : "bad", text: x.status }), el("td", { class: "small", text: (x.last_ok || "").replace("T", " ").slice(0, 16) }), el("td", { text: String(x.fetched) }), el("td", { text: String(x.added) }), el("td", { text: String(x.open) }), el("td", { class: "small", text: x.error })]); })),
        ]));
        pane.appendChild(card("Recent activity", [table(["When", "Event", "Desk", "Detail"], (j.audit || []).map(function (a) { return el("tr", {}, [el("td", { class: "small", text: a.at.slice(0, 16).replace("T", " ") }), el("td", { text: a.event }), el("td", { class: "small", text: a.unit_id }), el("td", { class: "small", text: a.detail })]); }))]));
      });
    },
    desks: function () {
      return api("units").then(function (j) {
        clear(pane);
        var createFields = el("div", { class: "form-grid" }, [
          input("u-firm", "Firm name", { maxlength: "120" }), input("u-email", "Email", { type: "email" }),
          select("u-desk", "Desk", META.desks, "tender_esg"), select("u-cc", "Country", META.countries, "KE"),
          input("u-city", "City", {}), input("u-keywords", "Keywords, comma separated (optional)", { maxlength: "500" }),
          el("div", { class: "full" }, [input("u-assets", "What they offer (optional)", { tag: "textarea", maxlength: "3000" })]),
        ]);
        var createAction = el("div", { class: "btn-row", style: "margin-top:16px" }, [
          el("label", { class: "check" }, [el("input", { id: "u-send", type: "checkbox", checked: true }), " Email the desk link to them"]),
          el("button", { class: "btn", text: "Create", on: { click: function () {
            api("units/create", { firm_name: v("u-firm"), email: v("u-email"), desk: v("u-desk"), country_code: v("u-cc"), city: v("u-city"), assets: v("u-assets"), keywords: v("u-keywords"), send_email: v("u-send") })
              .then(function (r) { return views.desks().then(function () { pane.prepend(el("div", { class: "ok-box" }, [r.existing ? "Existing desk. Link: " : "Created. Link: ", el("a", { href: r.link, target: "_blank", rel: "noopener", text: r.link }), r.emailed ? " (emailed)" : " (not emailed)"])); }); }).catch(fail);
          } } }),
        ]);
        pane.appendChild(card("Create a desk", [el("p", { class: "small muted", text: "Provision a customer workspace and choose whether to email its private link." }), createFields, createAction]));
        var rows = (j.units || []).map(function (u) {
          return el("tr", {}, [
            el("td", {}, [el("b", { text: u.firm_name }), el("div", { class: "small muted", text: u.email })]),
            el("td", { class: "small", text: u.desk + " · " + u.country_code }), el("td", { text: u.plan + (u.suspended ? " (suspended)" : "") }),
            el("td", { class: "small", text: "signals " + u.signals + " · key " + (u.ai_configured ? "yes" : "no") }), el("td", { class: "small", text: (u.last_seen || "never").slice(0, 10) }),
            el("td", {}, [
              el("button", { class: "btn small alt", text: "Link", on: { click: function () { api("units/link", { unit_id: u.unit_id }).then(function (r) { prompt("Desk link (private):", r.link); }).catch(fail); } } }), " ",
              select(`u-plan-${u.unit_id}`, "Plan", META.plans, u.plan),
              el("button", { class: "btn small alt", text: "Save plan", on: { click: function () { api("units/update", { unit_id: u.unit_id, plan: v(`u-plan-${u.unit_id}`) }).then(views.desks).catch(fail); } } }), " ",
              el("button", { class: "btn small alt", text: u.suspended ? "Unsuspend" : "Suspend", on: { click: function () { api("units/update", { unit_id: u.unit_id, suspended: !u.suspended }).then(views.desks).catch(fail); } } }), " ",
              el("button", { class: "btn small danger", text: "Delete", on: { click: function () { if (confirm("Delete " + u.firm_name + " and all its signals?")) api("units/delete", { unit_id: u.unit_id }).then(views.desks).catch(fail); } } }),
            ]),
          ]);
        });
        pane.appendChild(card("Desks (" + (j.units || []).length + ")", [rows.length ? table(["Firm", "Desk", "Plan", "Use", "Last seen", ""], rows) : el("p", { class: "muted", text: "No desks yet." })]));
      });
    },
    replies: function () {
      // Warm replies: the only screen that matters when a prospect answers. Words, firm, tender, one click to Gmail.
      return api("replies").then(function (j) {
        clear(pane);
        var c = j.counts || {};
        pane.appendChild(card("Warm replies waiting for a person (" + (j.replies || []).length + ")", [
          el("p", { text: "Replied " + (c.replied || 0) + " · answered and closed " + (c.done || 0) + " · contacted and quiet " + (c.contacted || 0) + " · leads with no email yet " + (c.no_email || 0) }),
          el("p", { class: "small muted", text: "A reply means a human wrote back. Answer it from your own mailbox (the thread is there), then mark it answered here. Nothing is sent automatically from this screen." }),
        ]));
        var rows = (j.replies || []).map(function (r) {
          return el("tr", {}, [
            el("td", {}, [el("b", { text: r.name }), el("div", { class: "small muted", text: [r.city, r.country_code].filter(Boolean).join(", ") + " · " + r.desk })]),
            el("td", { class: "small" }, [r.email, r.website ? el("div", {}, [el("a", { href: /^https?:/.test(r.website) ? r.website : "https://" + r.website, target: "_blank", rel: "noopener", text: r.website })]) : null]),
            el("td", { class: "small" }, [r.words ? el("div", { text: r.words }) : el("div", { class: "muted", text: r.tender ? "Asked about: " + r.tender.title : "(reply could not be read: open it in Gmail)" }), r.tender && r.tender.url ? el("div", {}, [el("a", { href: r.tender.url, target: " _blank", rel: "noopener", text: "award notice" })]) : null, el("div", { class: "muted", text: String(r.updated_at || "").replace("T", " ").slice(0, 16) + " UTC" })]),
            el("td", {}, [
              r.gmail ? el("a", { class: "btn small", href: r.gmail, target: "_blank", rel: "noopener", text: "Open Gmail ↗" }) : null,
              el("button", { class: "btn small alt", style: "margin:2px", text: "answered", on: { click: function () { api("replies/done", { lead_id: r.lead_id }).then(function () { toast("Marked answered"); views.replies(); }).catch(fail); } } }),
              el("button", { class: "btn small alt", style: "margin:2px", text: "do not contact", on: { click: function () { api("leads/status", { lead_id: r.lead_id, status: "dnc" }).then(function () { toast("Suppressed"); views.replies(); }).catch(fail); } } }),
            ]),
          ]);
        });
        pane.appendChild(card("Replies", [rows.length ? table(["Firm", "Contact", "What they said", ""], rows) : el("p", { class: "muted", text: "No replies waiting. When someone answers a first touch they land here, and in your Gmail." })]));
        var ev = (j.events || []).slice(0, 40);
        pane.appendChild(card("Reply log", [ev.length ? table(["When", "Event", "Detail"], ev.map(function (e) { return el("tr", {}, [el("td", { class: "small", text: String(e.at || "").replace("T", " ").slice(0, 16) }), el("td", { text: e.event }), el("td", { class: "small", text: e.detail })]); })) : el("p", { class: "muted", text: "Nothing logged yet." })]));
      });
    },
    leads: function (status) {
      status = status || "new";
      return api("leads?status=" + encodeURIComponent(status)).then(function (j) {
        clear(pane);
        var res = el("div", { class: "small", style: "margin-top:8px" });
        pane.appendChild(card("Lead supply", [el("p", { class: "small muted", text: "Tender-desk leads only. The queue is topped up every hour to 200 waiting and to 250 after the 05:00 cycle: OpenStreetMap hunts in rotation, then the firm's own website for a published address on World Bank award leads. A full queue costs nothing." }),
          el("button", { class: "btn small", text: "Top up now", on: { click: function (e) { e.target.disabled = true; api("hunt/replenish", { want: 200, hunts: 3, enrich: 4 }).then(function (r) { e.target.disabled = false; toast("Waiting " + r.waiting + "/" + r.want + " · added " + r.added + " · tried " + ((r.enriched || {}).tried || 0) + " sites"); views.leads(status); }).catch(function (er) { e.target.disabled = false; fail(er); }); } } })]));
        pane.appendChild(card("Find businesses on OpenStreetMap", [el("p", { class: "small muted", text: "One query per click (max 3 manual hunts a day)." })].concat(
          select("h-desk", "Desk", META.desks, "dmc_b2b"), select("h-cc", "Country", META.countries, "BW"),
          [el("button", { class: "btn", style: "margin-top:10px", text: "Hunt", on: { click: function (e) { e.target.disabled = true; res.textContent = "Searching (can take 30 seconds)…"; api("leads/hunt", { desk: v("h-desk"), country_code: v("h-cc") }).then(function (r) { e.target.disabled = false; res.textContent = "Found " + r.found + ", new " + r.added + " (" + r.with_email + " with email)."; }).catch(function (er) { e.target.disabled = false; res.textContent = er.message; }); } } }), res])));
        var qres = el("div", { class: "small", style: "margin-top:8px" });
        pane.appendChild(card("First touches", [el("p", { class: "small muted", text: "One honest email per business, never repeated, with one-click unsubscribe and your postal address. Daily cap COLD_DAILY. Needs a mail lane and POSTAL_ADDRESS." }),
          el("button", { class: "btn small", text: "Queue today's first touches now", on: { click: function () { api("outreach/queue", {}).then(function (r) { qres.textContent = "Queued " + r.queued + (r.reason ? " · " + r.reason : "") + (r.skipped.length ? " · skipped " + r.skipped.length : ""); }).catch(fail); } } }), qres]));
        var filt = el("div", { class: "tabs" }, ["new", "contacted", "replied", "no_email", "skip", "dnc", "all"].map(function (s) { return el("button", { class: s === status ? "on" : "", text: s + (j.counts && j.counts[s] !== undefined ? " (" + j.counts[s] + ")" : ""), on: { click: function () { views.leads(s); } } }); }));
        pane.appendChild(filt);
        var rows = (j.leads || []).map(function (l) {
          return el("tr", {}, [
            el("td", {}, [el("b", { text: l.name }), el("div", { class: "small muted", text: l.category + " · " + l.desk })]),
            el("td", { class: "small" }, [l.email || "-", l.website ? el("div", {}, [el("a", { href: /^https?:/.test(l.website) ? l.website : "https://" + l.website, target: "_blank", rel: "noopener", text: l.website })]) : null, l.phone ? el("div", { text: l.phone }) : null]),
            el("td", { class: "small", text: [l.city, l.country_code].filter(Boolean).join(", ") }),
            el("td", { class: "small" }, [l.status].concat(leadNote(l), [el("div", {}, [el("a", { href: l.source_url, target: "_blank", rel: "noopener", text: l.source === "wb_award" ? "award notice" : "listing" })])])),
            el("td", {}, ["replied", "dnc", "skip", "new"].map(function (s) { return el("button", { class: "btn small alt", style: "margin:2px", text: s === "new" ? "reset" : s, on: { click: function () { api("leads/status", { lead_id: l.lead_id, status: s }).then(function () { views.leads(status); }).catch(fail); } } }); }).concat(l.email ? [el("button", { class: "btn small alt", style: "margin:2px", text: "preview", on: { click: function () { api("outreach/preview", { lead_id: l.lead_id }).then(function (r) { alert(r.subject + "\n\n" + r.body); }).catch(fail); } } })] : [])),
          ]);
        });
        pane.appendChild(card("Leads", [rows.length ? table(["Business", "Contact", "Where", "Status", ""], rows) : el("p", { class: "muted", text: "None." })]));
        pane.appendChild(card("Add a lead by hand", [].concat(input("m-name", "Business name", {}), input("m-email", "Email", { type: "email" }), input("m-web", "Website", {}), select("m-desk", "Desk", META.desks, "tender_esg"), select("m-cc", "Country", META.countries, "KE"),
          [el("button", { class: "btn small", style: "margin-top:10px", text: "Add", on: { click: function () { api("leads/add", { name: v("m-name"), email: v("m-email"), website: v("m-web"), desk: v("m-desk"), country_code: v("m-cc") }).then(function () { toast("Added"); views.leads(status); }).catch(fail); } } })])));
      });
    },
    orders: function () {
      return api("orders").then(function (j) {
        clear(pane);
        var subs = j.subscribers || {};
        pane.appendChild(card("Monday tender email", [el("p", { text: "Active " + (subs.active || 0) + " · waiting for confirmation " + (subs.pending || 0) + " · left " + (subs.left || 0) })]));
        var rows = (j.orders || []).map(function (o) {
          var intake = {};
          try { intake = JSON.parse(o.intake || "{}"); } catch (e) { intake = {}; }
          var details = el("div", { class: "small hide", style: "white-space:pre-wrap;margin-top:6px" }, [Object.keys(intake).map(function (k) { return k + ": " + intake[k]; }).join("\n") || "No intake yet."]);
          var form = el("div", { class: "hide", style: "margin-top:8px" }, [
            el("input", { id: "t-" + o.order_id, placeholder: "Title, e.g. Bid / no-bid memo: Nairobi water supervision" }),
            el("textarea", { id: "b-" + o.order_id, placeholder: "The memo, shortlist or call summary. It is emailed to the client and kept on their order page." }),
            el("button", { class: "btn small", text: "Deliver and email", on: { click: function () { api("orders/deliver", { order_id: o.order_id, title: v("t-" + o.order_id), body: v("b-" + o.order_id) }).then(function (r) { toast(r.emailed ? "Delivered and emailed" : "Delivered (no mail lane: send the order link yourself)"); views.orders(); }).catch(fail); } } }),
          ]);
          return el("tr", {}, [
            el("td", {}, [el("b", { text: o.name }), el("div", { class: "small muted", text: o.order_id + " · " + o.created_at.slice(0, 10) }), details, form]),
            el("td", { class: "small", text: o.email }),
            el("td", { class: "small", text: o.status + (o.delivered ? " · " + o.delivered + " delivered" : "") }),
            el("td", { class: "small", text: o.when }),
            el("td", {}, [
              el("button", { class: "btn small alt", style: "margin:2px", text: "Intake", on: { click: function () { details.classList.toggle("hide"); } } }),
              o.product !== "pack" ? el("button", { class: "btn small", style: "margin:2px", text: "Deliver", on: { click: function () { form.classList.toggle("hide"); } } }) : null,
              el("button", { class: "btn small alt", style: "margin:2px", text: "Link", on: { click: function () { prompt("Client's private order link:", o.link); } } }),
              el("button", { class: "btn small alt", style: "margin:2px", text: "Resend email", on: { click: function () { api("orders/resend", { order_id: o.order_id }).then(function (r) { toast(r.emailed ? "Sent" : "No mail lane"); }).catch(fail); } } }),
              el("button", { class: "btn small danger", style: "margin:2px", text: "Mark refunded", on: { click: function () { if (confirm("Mark this order refunded? (Refund the money in Whop too.)")) api("orders/status", { order_id: o.order_id, status: "refunded" }).then(views.orders).catch(fail); } } }),
            ]),
          ]);
        });
        pane.appendChild(card("Orders (" + (j.orders || []).length + ")", [rows.length ? table(["Order", "Client", "Status", "Promise", ""], rows) : el("p", { class: "muted", text: "No orders yet. They appear here the moment Whop confirms a payment." })]));
      });
    },
    mail: function () {
      return api("mail").then(function (j) {
        clear(pane);
        var lanes = (j.lanes || []).map(function (l) { return el("tr", {}, [el("td", { text: l.id }), el("td", { text: l.user }), el("td", { text: (l.state && l.state.status) + (l.state && l.state.cooldownUntil ? " · cooling until " + l.state.cooldownUntil : "") + (l.state && l.state.reason ? " · " + l.state.reason : "") }), el("td", { class: "small", text: "today: cold " + l.counts.cold + "/" + l.cold + " · other " + l.counts.tx + "/" + l.transactional + " · last hour " + l.counts.hour + "/" + l.hourly })]); });
        pane.appendChild(card("Mail lanes", [lanes.length ? table(["Lane", "Box", "State", "Use"], lanes) : el("p", { class: "note", text: "No lane armed. Set MAILBOXES and MAILBOX_GM1_USER / MAILBOX_GM1_PASS." }),
          el("div", { class: "row", style: "margin-top:10px" }, [el("button", { class: "btn small", text: "Send queued now", on: { click: function () { api("mail/drain", {}).then(function (r) { toast("Sent " + r.sent + ", failed " + r.failed + (r.reason ? " · " + r.reason : "")); views.mail(); }).catch(fail); } } }),
            el("button", { class: "btn small alt", text: "Resume paused lanes", on: { click: function () { api("mail/resume", {}).then(function () { toast("Resumed"); views.mail(); }).catch(fail); } } })])]));
        pane.appendChild(card("Outbox (latest 60)", [table(["Created", "To", "Kind", "Status", "Subject / error"], (j.outbox || []).map(function (o) { return el("tr", {}, [el("td", { class: "small", text: o.created_at.slice(0, 16).replace("T", " ") }), el("td", { class: "small", text: o.to_email + (o.cc_email ? " · cc " + o.cc_email : "") }), el("td", { text: o.kind }), el("td", { text: o.status }), el("td", { class: "small" }, [o.subject, o.error ? el("div", { class: "muted", text: o.error }) : null])]); }))]));
        pane.appendChild(card("Do not contact", [].concat(input("dnc-v", "Email or domain", {}), [el("button", { class: "btn small", style: "margin-top:8px", text: "Add", on: { click: function () { api("dnc", { entry: v("dnc-v") }).then(function () { toast("Added"); views.mail(); }).catch(fail); } } }),
          el("p", { class: "small muted", text: (j.dnc || []).length + " entries: " + (j.dnc || []).slice(0, 30).map(function (d) { return d.entry; }).join(", ") })])));
      });
    },
    posting: function () {
      return api("posting").then(function (j) {
        clear(pane);
        var pr = (j.press && j.press.rails) || {};
        pane.appendChild(card("Posting rails", [el("p", { class: "small muted", text: "The press posts once a day after the tender harvest (about 07:20 Harare): a post you queued below, otherwise today's country spotlight with the real counts. It posts only to rails whose keys are set as GitHub secrets; Posts a week sets the pace (0 = off), Park stops a rail." }),
          j.press ? el("p", { class: "small", text: "Last run " + String(j.press.at || "").replace("T", " ").slice(0, 16) + " UTC · " + (j.press.posted || 0) + " posted · " + ((j.press.item && j.press.item.headline) || "") }) : el("p", { class: "small muted", text: "The press has not run yet." }),
          table(["Platform", "Handle", "Posts a week", "State", ""], (j.rails || []).map(function (r) {
            var h = el("input", { value: r.handle, placeholder: "no account yet" }), n = el("input", { type: "number", value: String(r.per_week), style: "max-width:80px" });
            var p = pr[r.rail], st = r.parked ? "parked" : p ? (p.status === "ok" || p.status === "done" ? "on · last post ok" : p.status === "not_due" ? "on" : p.status === "error" ? "error" : p.status === "waiting" ? "on (waiting for account)" : p.status) : r.handle ? "on" : "on (waiting for account)";
            var note = p && p.status !== "ok" && p.status !== "done" && p.status !== "not_due" ? p.detail : p && p.url ? p.url : "";
            return el("tr", {}, [el("td", { text: r.label }), el("td", {}, [h]), el("td", {}, [n]), el("td", { class: "small" }, [el("span", { class: st === "error" ? "bad" : "", text: st }), note ? el("div", { class: "muted", style: "word-break:break-all", text: note }) : null]),
              el("td", {}, [el("button", { class: "btn small alt", text: "Save", on: { click: function () { api("rails/save", { rail: r.rail, handle: h.value, per_week: Number(n.value), parked: r.parked }).then(function () { toast("Saved"); views.posting(); }).catch(fail); } } }), " ",
                el("button", { class: "btn small alt", text: r.parked ? "Unpark" : "Park", on: { click: function () { api("rails/save", { rail: r.rail, handle: r.handle, per_week: r.per_week, parked: !r.parked }).then(views.posting).catch(fail); } } })])]);
          }))]));
        var rows = (j.content || []).map(function (c) {
          return el("tr", {}, [el("td", {}, [el("b", { text: c.headline }), el("div", { class: "small", text: c.body }), c.cta_url ? el("div", { class: "small muted", text: c.cta_url }) : null]), el("td", { class: "small", text: c.channels + " · " + c.desk }), el("td", { text: c.status }),
            el("td", {}, [el("button", { class: "btn small alt", text: "Copy", on: { click: function () { navigator.clipboard.writeText(c.headline + "\n\n" + c.body + (c.cta_url ? "\n" + c.cta_url : "")).then(function () { toast("Copied"); }); } } }), " ",
              c.status === "draft" ? el("button", { class: "btn small", text: "Queue for auto-post", on: { click: function () { api("content/status", { item_id: c.item_id, status: "queued" }).then(function () { toast("Queued: the press posts it on its next run"); views.posting(); }).catch(fail); } } }) : null, c.status === "draft" ? " " : null,
              el("button", { class: "btn small alt", text: c.status === "draft" ? "Mark posted" : "Mark draft", on: { click: function () { api("content/status", { item_id: c.item_id, status: c.status === "draft" ? "posted" : "draft" }).then(views.posting).catch(fail); } } }), " ",
              el("button", { class: "btn small danger", text: "Delete", on: { click: function () { if (confirm("Delete this draft?")) api("content/delete", { item_id: c.item_id }).then(views.posting).catch(fail); } } })])]);
        });
        pane.appendChild(card("Content drafts", [rows.length ? table(["Draft", "Where", "Status", ""], rows) : el("p", { class: "muted", text: "No drafts." })]));
        pane.appendChild(card("New draft", [].concat(input("c-head", "Headline", { maxlength: "200" }), input("c-body", "Text", { tag: "textarea", maxlength: "3000" }), input("c-ch", "Channels", { value: "LinkedIn, Facebook" }), select("c-desk", "Desk", META.desks, "tender_esg"), input("c-cta", "Link", { value: location.origin + "/start" }),
          [el("button", { class: "btn small", style: "margin-top:10px", text: "Save draft", on: { click: function () { api("content/save", { headline: v("c-head"), body: v("c-body"), channels: v("c-ch"), desk: v("c-desk"), cta_url: v("c-cta") }).then(function () { toast("Saved"); views.posting(); }).catch(fail); } } })])));
      });
    },
    setup: function () {
      return api("setup").then(function (j) {
        clear(pane);
        pane.appendChild(card("Configuration", [table(["Item", "State", "What it does"], (j.checks || []).map(function (c) { return el("tr", {}, [el("td", { text: c.name }), el("td", {}, [el("span", { class: "pill " + (c.ok ? "ok" : "no"), text: c.ok ? "set" : "not set" })]), el("td", { class: "small", text: c.note })]); }))]));
        pane.appendChild(card("Quota budget (Cloudflare free tier, target 20% or less)", [table(["Resource", "Free tier per day", "Bidfold cap", "Used today"], (j.quota || []).map(function (q) { return el("tr", {}, [el("td", { text: q[0] }), el("td", { text: q[1] }), el("td", { text: q[2] }), el("td", { text: q[3] })]); }))]));
        pane.appendChild(card("Backup", [el("a", { class: "btn small alt", href: "/api/export", text: "Download JSON backup" }), el("p", { class: "small muted", text: "AI keys stay encrypted in the backup." })]));
      });
    },
  };
  var tabs = document.getElementById("tabs");
  function show(name) {
    tabs.querySelectorAll("button[data-tab]").forEach(function (b) { var on = b.getAttribute("data-tab") === name; b.classList.toggle("on", on); if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    clear(pane).appendChild(el("p", { class: "muted", text: "Loading…" }));
    views[name]().catch(function (e) { clear(pane).appendChild(el("div", { class: "err-box", text: e.message })); });
  }
  tabs.addEventListener("click", function (e) { var t = e.target.closest("button[data-tab]"); if (t) show(t.getAttribute("data-tab")); });
  api("meta").then(function (m) { META = m; show("overview"); }).catch(fail);
}

// Public calculators: the same engine the desks use, on a page anyone can use without a desk.
export function calcApp(CALC) {
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "on") Object.keys(attrs.on).forEach(function (ev) { n.addEventListener(ev, attrs.on[ev]); });
      else if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== false) n.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }
  var host = document.getElementById("calcs");
  if (!host) return;
  var data = {};
  try { data = JSON.parse(document.getElementById("page-data").textContent || "{}"); } catch (e) { data = {}; }
  (data.calculators || []).forEach(function (c) {
    var vals = {}, outs = el("div", { class: "outs" });
    var card = el("div", { class: "card calc" }, [el("h3", { text: c.id + " · " + c.title }), el("p", { class: "small muted", text: c.what || "" })]);
    function update() {
      outs.textContent = "";
      CALC.run(c, vals).forEach(function (r) { outs.appendChild(el("div", {}, [el("span", { text: r.label }), el("b", { text: CALC.format(r) })])); });
    }
    c.inputs.forEach(function (inp) {
      vals[inp[0]] = inp[3];
      var input = el("input", { class: "calc-input", type: inp[2] === "date" ? "date" : (inp[2] === "text" ? "text" : "number"), step: "any", value: inp[2] === "date" ? "" : String(inp[3] === undefined ? "" : inp[3]) });
      input.addEventListener("input", function () { vals[inp[0]] = input.value; update(); });
      card.appendChild(el("label", { text: inp[1] + (inp[2] === "pct" ? " (%)" : "") }));
      card.appendChild(input);
    });
    update();
    card.appendChild(outs);
    card.appendChild(el("div", { class: "small muted", style: "margin-top:8px" }, [el("span", { text: "Formulas: " }), el("span", { class: "f", text: c.outs.map(function (o) { return o[0] + " = " + o[1]; }).join(" · ") })]));
    host.appendChild(card);
  });
}

// Help Centre search and honest, user-reviewed support email handoff.
// This function is serialised and served from /static/help.js; keep it self-contained.
export function helpApp() {
  function showStatus(form, message, ok) {
    var box = form.querySelector("[data-support-status]");
    if (!box) return;
    box.className = "support-status small " + (ok ? "info-box" : "err-box");
    box.textContent = message;
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-help-root]"), function (root) {
    var all = Array.prototype.slice.call(root.querySelectorAll("[data-help-entry]"));
    // Filter leaf resources, not containers that also hold video or FAQ cards.
    var entries = all.filter(function (entry) { return !entry.querySelector("[data-help-entry]"); });
    var empty = document.createElement("div");
    empty.className = "empty";
    empty.hidden = true;
    empty.textContent = "No guides, videos or answers match that search. Try a shorter term, or contact support below.";
    var hero = root.querySelector(".help-hero");
    if (hero && hero.parentNode === root) root.insertBefore(empty, hero.nextSibling);
    else root.insertBefore(empty, root.firstChild);
    function filter() {
      var input = root.querySelector("[data-help-search]");
      var q = input ? input.value.trim().toLowerCase() : "";
      var terms = q.split(/\s+/).filter(Boolean);
      var shown = 0;
      entries.forEach(function (entry) {
        var haystack = entry.textContent.toLowerCase();
        var match = !terms.length || terms.every(function (term) { return haystack.indexOf(term) >= 0; });
        entry.hidden = !match;
        if (match) shown += 1;
      });
      empty.hidden = shown > 0;
      Array.prototype.forEach.call(root.querySelectorAll("[data-help-count]"), function (count) {
        count.textContent = q ? shown + " of " + entries.length + " resources match ‘" + input.value.trim() + "’" : entries.length + " guides, videos and answers · search uses this page only";
      });
    }
    Array.prototype.forEach.call(root.querySelectorAll("[data-help-search]"), function (input) { input.addEventListener("input", filter); input.addEventListener("search", filter); });
    filter();
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-support-form]"), function (form) {
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var email = String(form.getAttribute("data-support-email") || "").trim();
      var subject = String((form.querySelector("[data-support-subject]") || {}).value || "").trim();
      var message = String((form.querySelector("[data-support-message]") || {}).value || "").trim();
      var urgency = String((form.querySelector("[data-support-urgency]") || {}).value || "normal");
      var context = String(form.getAttribute("data-context") || "Bidfold Help Centre");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showStatus(form, "Support email is not configured here. Reply to any Bidfold email instead; do not include private keys or link tokens.", false); return; }
      if (subject.length < 3 || message.length < 10) { showStatus(form, "Add a short subject and at least a sentence describing what happened and what you expected.", false); return; }
      var body = "Context: " + context + "\nUrgency: " + urgency + "\n\n" + message + "\n\n---\nPrepared in the Bidfold Help Centre for your review. Private-link tokens and API keys are intentionally not included.";
      var url = "mailto:" + email + "?subject=" + encodeURIComponent("[Bidfold support] " + subject) + "&body=" + encodeURIComponent(body);
      var handoff = new CustomEvent("bidfold:support", { bubbles: true, composed: true, cancelable: true, detail: { url: url, subject: subject, context: context, urgency: urgency } });
      if (form.dispatchEvent(handoff)) {
        showStatus(form, "Opening your email app with a pre-filled draft. Review it and press send there; Bidfold has not sent anything automatically.", true);
        window.location.href = url;
      } else showStatus(form, "Your support draft was prepared for this page’s connected handler. Review it before sending; Bidfold has not sent anything automatically.", true);
    });
  });
}
