/*
 * LØP · entrenos al reloj
 * Manda los entrenos de correr de los próximos 7 días al calendario de intervals.icu
 * (y desde allí intervals.icu los pasa al Suunto como entrenos guiados).
 * - Automático: al abrir la app, al volver a ella y cada vez que cambia un día del plan.
 * - Sin duplicados: cada entreno se marca con external_id "lop-AAAA-MM-DD".
 * - Si un día deja de tener entreno de correr, se borra también de intervals.icu.
 * - Objetivo: pulso (% del umbral de intervals.icu, calculado con las zonas de LØP);
 *   ritmo en las series que lo tienen y en los cambios cortos (series, fartlek, rectas).
 */
(function () {
  "use strict";

  var API = "https://intervals.icu/api/v1/athlete/";
  var DIAS = 7;
  var TIPOS_CORRER = { rodaje: true, calidad: true, tirada: true, carrera: true };
  var MARCA = "Enviado desde LØP";
  var MULT_ZONA = { Z1: 1.27, Z2: 1.15, Z3: 1.07, Z4: 1.0, Z5: 0.95 };
  var ZONAS_DEF = { Z1: [115, 139], Z2: [140, 154], Z3: [155, 164], Z4: [165, 174], Z5: [175, 190] };

  var db = null, ajustes = null, perfil = null, lthr = null, maxHr = null;
  var dias = {}, unsub = null, rangoActual = "", temporizador = null;
  var enMarcha = false, pendiente = false;

  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function iso(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function masDias(n) { var d = new Date(); d.setDate(d.getDate() + n); return iso(d); }

  function pedir(ruta, opciones) {
    opciones = opciones || {};
    var url = API + encodeURIComponent(ajustes.athlete_id || "0") + ruta;
    var cab = { Authorization: "Basic " + btoa("API_KEY:" + ajustes.api_key) };
    if (opciones.body) cab["Content-Type"] = "application/json";
    return fetch(url, { method: opciones.method || "GET", headers: cab, body: opciones.body ? JSON.stringify(opciones.body) : undefined })
      .then(function (r) {
        if (!r.ok) throw new Error("intervals.icu respondió " + r.status);
        return r.status === 204 ? null : r.text().then(function (t) { return t ? JSON.parse(t) : null; });
      });
  }

  // ---------- zonas y ritmos ----------
  function zonaBpm(z) {
    var lista = (perfil && perfil.zonas) || [];
    var f = lista.filter(function (x) { return x.z === z; })[0];
    var def = ZONAS_DEF[z] || ZONAS_DEF.Z1;
    var min = f && f.min != null ? f.min : def[0];
    var max = f && f.max != null ? f.max : (z === "Z5" ? (maxHr || def[1]) : def[1]);
    return [min, max];
  }
  function objetivoPulso(z) {
    var b = zonaBpm(z);
    if (!lthr) return z + " HR";
    var lo = Math.ceil(b[0] / lthr * 100), hi = Math.floor(b[1] / lthr * 100);
    if (hi < lo) hi = lo;
    return lo + "-" + hi + "% LTHR";
  }
  function segRitmo(t) {
    var m = String(t || "").match(/(\d{1,2})\s*[:.]\s*(\d{2})/);
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : 0;
  }
  function txtRitmo(s) { s = Math.round(s); return Math.floor(s / 60) + ":" + pad(s % 60); }
  function ritmoUmbral() {
    var E = window.LOP_EDITOR;
    if (E && E.ritmoUmbral) return E.ritmoUmbral();
    if (E && E.calcular) {
      // 10 h a ritmo umbral → km recorridos → segundos por km
      var c = E.calcular([{ t: "paso", fase: "activo", dur: { m: "tiempo", v: 36000 }, obj: { m: "zona", z: "Z4" } }], "rodaje");
      if (c && c.km) return 36000 / c.km;
    }
    return 300;
  }

  // ---------- pasos de LØP → texto de entreno de intervals.icu ----------
  function txtDur(d) {
    var v = parseFloat(d && d.v) || 0;
    if (d && d.m === "dist") {
      if (v >= 1000) return (Math.round(v / 10) / 100).toString() + "km";
      return Math.round(v) + "mtr";
    }
    v = Math.round(v);
    var h = Math.floor(v / 3600), m = Math.floor((v % 3600) / 60), s = v % 60, out = "";
    if (h) out += h + "h";
    if (m) out += m + "m";
    if (s || !out) out += s + "s";
    return out;
  }
  function esCorto(p) {
    var d = p.dur || {}, v = parseFloat(d.v) || 0;
    return d.m === "dist" ? v <= 2000 : v <= 300;
  }
  function objetivo(p, tipo) {
    var o = p.obj || {};
    if (p.fase === "pausa") return objetivoPulso("Z1");
    if (o.m === "ritmo") {
      var a = segRitmo(o.r1), b = segRitmo(o.r2) || a;
      if (a) { var r = [a, b].sort(function (x, y) { return x - y; }); return txtRitmo(r[0]) + (r[1] !== r[0] ? "-" + txtRitmo(r[1]) : "") + "/km Pace"; }
    }
    var z = o.m === "zona" && MULT_ZONA[o.z] ? o.z : (p.fase === "activo" ? "Z2" : "Z1");
    if (p.fase === "activo" && /Z[345]/.test(z) && esCorto(p)) {
      var c = ritmoUmbral() * MULT_ZONA[z];
      return txtRitmo(c * 0.98) + "-" + txtRitmo(c * 1.02) + "/km Pace";
    }
    if (o.m === "libre") return "";
    return objetivoPulso(z);
  }
  function linea(p, tipo) {
    var t = objetivo(p, tipo);
    return "- " + txtDur(p.dur) + (t ? " " + t : "");
  }
  function notas(texto) {
    return String(texto || "").split(/\n+/).map(function (l) { return l.trim().replace(/^[-*•]\s*/, "· "); })
      .filter(Boolean).join("\n").slice(0, 400);
  }
  function descripcion(dia) {
    var grupos = [], actual = null;
    (dia.pasos || []).forEach(function (it) {
      if (it.t === "rep") {
        grupos.push({ cab: (parseInt(it.n, 10) || 1) + "x", lineas: (it.pasos || []).map(function (p) { return linea(p, dia.tipo); }) });
        actual = null; return;
      }
      var cab = it.fase === "calentamiento" ? "Warmup" : it.fase === "vuelta" ? "Cooldown" : "";
      if (!actual || actual.cab !== cab) { actual = { cab: cab, lineas: [] }; grupos.push(actual); }
      actual.lineas.push(linea(it, dia.tipo));
    });
    var partes = [];
    var n = notas(dia.plan_texto);
    if (n) partes.push(n);
    grupos.forEach(function (g) { partes.push((g.cab ? g.cab + "\n" : "") + g.lineas.join("\n")); });
    partes.push(MARCA);
    return partes.join("\n\n");
  }
  function deseado(fecha, dia) {
    if (!dia || !TIPOS_CORRER[dia.tipo] || !dia.pasos || !dia.pasos.length) return null;
    return { category: "WORKOUT", type: "Run", start_date_local: fecha + "T00:00:00", external_id: "lop-" + fecha,
             name: dia.titulo || "Entreno LØP", description: descripcion(dia) };
  }
  function esDeLop(ev) {
    return (ev.external_id && String(ev.external_id).indexOf("lop-") === 0) || String(ev.description || "").indexOf(MARCA) >= 0;
  }

  // ---------- sincronizar ----------
  function sincronizar() {
    if (!db || !ajustes || !ajustes.api_key) return Promise.resolve();
    if (enMarcha) { pendiente = true; return Promise.resolve(); }
    enMarcha = true;
    var desde = masDias(0), hasta = masDias(DIAS - 1);
    var res = { creados: 0, cambiados: 0, borrados: 0 };
    var previo = lthr ? Promise.resolve() : pedir("").then(function (a) {
      var run = ((a && a.sportSettings) || []).filter(function (s) { return (s.types || []).indexOf("Run") >= 0; })[0];
      if (run) { lthr = run.lthr || null; maxHr = run.max_hr || null; }
    });
    return previo.then(function () {
      return pedir("/events?oldest=" + desde + "&newest=" + hasta + "&category=WORKOUT");
    }).then(function (evs) {
      var mios = (evs || []).filter(esDeLop);
      var porFecha = {};
      mios.forEach(function (ev) { var f = String(ev.start_date_local || "").slice(0, 10); (porFecha[f] = porFecha[f] || []).push(ev); });
      var tareas = [];
      for (var i = 0; i < DIAS; i++) {
        (function (f) {
          var quiero = deseado(f, dias[f]);
          var hay = porFecha[f] || [];
          if (quiero && !hay.length) {
            tareas.push(function () { return pedir("/events", { method: "POST", body: quiero }).then(function () { res.creados++; }); });
          } else if (quiero) {
            var ev = hay[0];
            if (ev.name !== quiero.name || String(ev.description || "") !== quiero.description || ev.external_id !== quiero.external_id) {
              tareas.push(function () { return pedir("/events/" + ev.id, { method: "PUT", body: quiero }).then(function () { res.cambiados++; }); });
            }
            hay.slice(1).forEach(function (x) { tareas.push(function () { return pedir("/events/" + x.id, { method: "DELETE" }).then(function () { res.borrados++; }); }); });
          } else {
            hay.forEach(function (x) { tareas.push(function () { return pedir("/events/" + x.id, { method: "DELETE" }).then(function () { res.borrados++; }); }); });
          }
        })(masDias(i));
      }
      return tareas.reduce(function (p, t) { return p.then(t); }, Promise.resolve());
    }).then(function () {
      api.ultimo = { ok: true, cuando: new Date().toISOString(), res: res };
      pintarEstado("Reloj: al día" + (res.creados + res.cambiados + res.borrados ? " (" + [res.creados && res.creados + " enviados", res.cambiados && res.cambiados + " actualizados", res.borrados && res.borrados + " quitados"].filter(Boolean).join(", ") + ")" : ""));
    }).catch(function (e) {
      api.ultimo = { ok: false, cuando: new Date().toISOString(), error: e && e.message };
      pintarEstado("Reloj: no se pudieron enviar los entrenos (" + ((e && e.message) || "error") + ")", true);
    }).then(function () {
      enMarcha = false;
      if (pendiente) { pendiente = false; programar(); }
    });
  }
  function programar() {
    clearTimeout(temporizador);
    temporizador = setTimeout(sincronizar, 4000);
  }

  function pintarEstado(t, error) {
    var sec = document.getElementById("iv-seccion");
    if (!sec) return;
    var el = document.getElementById("iv-reloj");
    if (!el) { el = document.createElement("div"); el.id = "iv-reloj"; el.className = "iv-estado"; sec.appendChild(el); }
    el.textContent = t;
    el.classList.toggle("error", !!error);
  }

  function suscribir() {
    var desde = masDias(0), hasta = masDias(DIAS - 1), clave = desde + "_" + hasta;
    if (clave === rangoActual) return;
    rangoActual = clave;
    if (unsub) { unsub(); unsub = null; }
    unsub = db.collection("dias").where("fecha", ">=", desde).where("fecha", "<=", hasta).onSnapshot(function (snap) {
      var nuevo = {};
      snap.docs.forEach(function (d) { nuevo[d.id] = d.data(); });
      dias = nuevo;
      programar();
    });
  }

  function arrancar(ns) {
    db = ns;
    db.doc("perfil/yo").get().then(function (s) { perfil = s.exists ? s.data() : null; }).catch(function () {});
    db.doc("ajustes/intervals").get().then(function (snap) {
      ajustes = snap.exists ? snap.data() : null;
      if (ajustes && ajustes.api_key) suscribir();
    }).catch(function () {});
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible" && ajustes && ajustes.api_key) { suscribir(); programar(); }
    });
  }

  var api = { sincronizar: sincronizar, descripcion: descripcion, ultimo: null };
  window.LOP_RELOJ = api;

  document.addEventListener("DOMContentLoaded", function () {
    if (!window.claude || typeof window.claude.use !== "function") return;
    window.claude.use("db").then(function (ns) { if (ns) arrancar(ns); });
  });
})();
