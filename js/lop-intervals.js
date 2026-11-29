/*
 * LØP · conexión con intervals.icu
 * Trae los entrenos y los datos de descanso (sueño, VFC, pulso en reposo, forma/fatiga)
 * de intervals.icu y los guarda en Supabase, en las colecciones "workouts" y "bienestar".
 * Cada usuario pone SU propia clave de intervals.icu; se guarda en su documento
 * "ajustes/intervals", que solo puede leer él (reglas de seguridad de Supabase).
 */
(function () {
  "use strict";

  var API = "https://intervals.icu/api/v1/athlete/";
  var DIAS_PRIMERA_VEZ = 90;      // la primera vez trae los últimos 90 días
  var MARGEN_DIAS = 3;            // luego vuelve a mirar 3 días atrás por si editaste algo
  var MIN_ENTRE_AUTO = 10 * 60e3; // como mucho una sincronización automática cada 10 minutos

  var db = null;
  var ajustes = null;
  var sincronizando = false;
  var bienestar = [];

  // ---------- utilidades ----------
  function $(id) { return document.getElementById(id); }
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function iso(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function haceDias(n, desde) { var d = desde ? new Date(desde) : new Date(); d.setDate(d.getDate() - n); return iso(d); }
  function num(v, dec) {
    if (v === null || v === undefined || v === "" || isNaN(Number(v))) return null;
    var f = Math.pow(10, dec || 0);
    return Math.round(Number(v) * f) / f;
  }
  function limpiar(o) { Object.keys(o).forEach(function (k) { if (o[k] === null || o[k] === undefined || o[k] === "") delete o[k]; }); return o; }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function fechaCorta(f) { var p = (f || "").split("-"); return p.length === 3 ? p[2] + "/" + p[1] : f; }
  function horas(s) { if (!s) return "-"; var m = Math.round(s / 60); return Math.floor(m / 60) + "h" + pad(m % 60); }
  function enSerie(lista, fn) {
    return lista.reduce(function (p, x) { return p.then(function (acc) { return fn(x).then(function (r) { acc.push(r); return acc; }); }); }, Promise.resolve([]));
  }

  // ---------- llamadas a intervals.icu ----------
  function pedir(ruta, params) {
    var q = Object.keys(params || {}).map(function (k) { return k + "=" + encodeURIComponent(params[k]); }).join("&");
    var url = API + encodeURIComponent(ajustes.athlete_id || "0") + ruta + (q ? "?" + q : "");
    return fetch(url, { headers: { Authorization: "Basic " + btoa("API_KEY:" + ajustes.api_key) } }).then(function (r) {
      if (r.status === 401 || r.status === 403) throw new Error("La clave de intervals.icu no es válida. Revísala.");
      if (r.status === 404) throw new Error("No encuentro ese ID de atleta en intervals.icu. Revísalo.");
      if (r.status === 429) throw new Error("intervals.icu pide esperar un poco. Prueba en unos minutos.");
      if (!r.ok) throw new Error("intervals.icu no responde bien (error " + r.status + ").");
      return r.json();
    }, function () { throw new Error("Sin conexión con intervals.icu. Prueba más tarde."); });
  }

  // ---------- conversión de datos ----------
  var SLUG = { "Carrera": "carrera", "Senderismo": "senderismo", "Entrenamiento": "entrenamiento" };
  var OTROS = { Ride: "Ciclismo", VirtualRide: "Ciclismo", MountainBikeRide: "Ciclismo", GravelRide: "Ciclismo", EBikeRide: "Ciclismo",
                Swim: "Natación", OpenWaterSwim: "Natación", NordicSki: "Esquí", BackcountrySki: "Esquí", AlpineSki: "Esquí", Rowing: "Remo" };
  function deporteDe(t) {
    t = t || "";
    if (/Run$/.test(t)) return ["Carrera", t === "TrailRun" ? "Trail" : t === "VirtualRun" ? "Cinta" : "Carretera"];
    if (t === "Hike" || t === "Walk") return ["Senderismo", t === "Hike" ? "Montaña" : "Caminata"];
    if (/WeightTraining|Workout|Crossfit|Yoga|Pilates|HighIntensityIntervalTraining/.test(t)) return ["Entrenamiento", "General"];
    return [OTROS[t] || t || "Otro", "General"];
  }

  function actividadADoc(a) {
    var dep = deporteDe(a.type);
    var inicio = a.start_date_local || "";
    return limpiar({
      fecha: inicio.slice(0, 10),
      hora: inicio.slice(11, 16),
      deporte: dep[0],
      subtipo: dep[1],
      nombre: a.name,
      distancia_km: a.distance != null ? num(a.distance / 1000, 2) : null,
      duracion_s: a.elapsed_time || a.moving_time,
      tiempo_mov_s: a.moving_time,
      fc_media: num(a.average_heartrate),
      fc_max: num(a.max_heartrate),
      ascenso_m: num(a.total_elevation_gain),
      descenso_m: num(a.total_elevation_loss),
      calorias: num(a.calories),
      tss: num(a.icu_training_load, 1),
      tss_metodo: a.icu_training_load != null ? "intervals.icu" : null,
      rpe: a.icu_rpe,
      strava_id: a.strava_id ? String(a.strava_id) : null,
      intervals_id: String(a.id),
      fuente: "intervals"
    });
  }

  // Guarda un entreno sin duplicar: si ya existe ese día y deporte (p. ej. importado antes
  // desde Strava) lo completa conservando lo que ya tenía (feedback, VO2max, sensaciones...).
  function guardarActividad(a) {
    if (a._note || a.source === "STRAVA") return Promise.resolve("strava");
    var d = actividadADoc(a);
    if (!d.fecha) return Promise.resolve("omitida");
    var base = d.fecha + "__" + (SLUG[d.deporte] || "otro");
    function intentar(n) {
      var ref = db.doc("workouts/" + (n === 1 ? base : base + "__" + n));
      return ref.get().then(function (snap) {
        if (!snap.exists) return ref.set(d).then(function () { return "nueva"; });
        var ya = snap.data();
        if (!ya.intervals_id || ya.intervals_id === d.intervals_id) return ref.update(d).then(function () { return "actualizada"; });
        return n < 6 ? intentar(n + 1) : "omitida";
      });
    }
    return intentar(1);
  }

  function guardarBienestar(w) {
    if (!w || !w.id) return Promise.resolve();
    var d = limpiar({
      fecha: w.id,
      aptitud: num(w.ctl, 1),
      fatiga: num(w.atl, 1),
      forma: w.ctl != null && w.atl != null ? num(w.ctl - w.atl, 1) : null,
      rampa: num(w.rampRate, 1),
      fc_reposo: num(w.restingHR),
      vfc: num(w.hrv, 1),
      sueno_s: num(w.sleepSecs),
      sueno_puntos: num(w.sleepScore),
      peso: num(w.weight, 1),
      pasos: num(w.steps)
    });
    if (Object.keys(d).length <= 1) return Promise.resolve();
    return db.doc("bienestar/" + w.id).set(d);
  }

  // ---------- sincronizar ----------
  function sincronizar(manual) {
    if (sincronizando || !db || !ajustes || !ajustes.api_key) return Promise.resolve();
    if (!manual && ajustes.ultima_sync && Date.now() - new Date(ajustes.ultima_sync).getTime() < MIN_ENTRE_AUTO) return Promise.resolve();
    sincronizando = true;
    estado("Sincronizando con intervals.icu…");
    var btn = $("iv-btn-sync"); if (btn) btn.disabled = true;
    var desde = ajustes.ultima_sync ? haceDias(MARGEN_DIAS, ajustes.ultima_sync) : haceDias(DIAS_PRIMERA_VEZ);
    var hasta = haceDias(-1);
    var res = { nueva: 0, actualizada: 0, strava: 0 };
    return Promise.all([
      pedir("/activities", { oldest: desde, newest: hasta }),
      pedir("/wellness", { oldest: desde, newest: hasta })
    ]).then(function (r) {
      var acts = (r[0] || []).slice().sort(function (a, b) { return String(a.start_date_local).localeCompare(String(b.start_date_local)); });
      return enSerie(acts, guardarActividad).then(function (estados) {
        estados.forEach(function (e) { if (res[e] !== undefined) res[e]++; });
        return enSerie(r[1] || [], guardarBienestar);
      });
    }).then(function () {
      ajustes = Object.assign({}, ajustes, { ultima_sync: new Date().toISOString() });
      return db.doc("ajustes/intervals").update({ ultima_sync: ajustes.ultima_sync });
    }).then(function () {
      return historicoSalud();
    }).then(function () {
      var t = "Al día";
      if (res.nueva) t += " · " + res.nueva + (res.nueva === 1 ? " entreno nuevo" : " entrenos nuevos");
      if (res.strava) t += " · " + res.strava + " venían de Strava y no se pueden traer";
      estado(t + " · " + new Date().toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }));
    }).catch(function (e) {
      estado((e && e.message) || "No se pudo sincronizar.", true);
    }).then(function () {
      sincronizando = false;
      if (btn) btn.disabled = false;
    });
  }

  // Una sola vez: trae el último año de datos de salud para la pestaña "Salud".
  function historicoSalud() {
    if (ajustes.historico_salud) return Promise.resolve();
    estado("Trayendo tu histórico de salud del último año (solo esta vez)…");
    return pedir("/wellness", { oldest: haceDias(370), newest: haceDias(DIAS_PRIMERA_VEZ) }).then(function (lista) {
      lista = lista || [];
      var trozos = [];
      for (var i = 0; i < lista.length; i += 10) trozos.push(lista.slice(i, i + 10));
      return enSerie(trozos, function (t) { return Promise.all(t.map(guardarBienestar)); });
    }).then(function () {
      ajustes = Object.assign({}, ajustes, { historico_salud: true });
      return db.doc("ajustes/intervals").update({ historico_salud: true });
    });
  }

  // ---------- interfaz ----------
  var CSS = "" +
    ".iv-card{background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:16px 18px;box-shadow:var(--shadow)}" +
    ".iv-card p{margin:0 0 10px;color:var(--text-secondary);font-size:13px;line-height:1.5}" +
    ".iv-card ol{margin:0 0 12px;padding-left:18px;color:var(--text-secondary);font-size:13px;line-height:1.6}" +
    ".iv-card a{color:var(--accent-2)}" +
    ".iv-form{display:flex;flex-direction:column;gap:6px;max-width:420px}" +
    ".iv-form label{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)}" +
    ".iv-form input{background:var(--bg);border:1px solid var(--border);border-radius:10px;color:var(--text-primary);font:inherit;font-size:16px;padding:9px 11px}" +
    ".iv-form input:focus{outline:none;border-color:var(--accent-2)}" +
    ".iv-form .iv-acc{display:flex;gap:8px;margin-top:6px}" +
    ".iv-estado{font-size:12px;color:var(--text-muted);margin-top:10px}" +
    ".iv-estado.error{color:var(--critical)}" +
    ".iv-pie{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px}" +
    ".iv-link{background:none;border:none;color:var(--text-muted);font:inherit;font-size:12px;text-decoration:underline;cursor:pointer;padding:0}" +
    ".iv-sub{font-size:11px;color:var(--text-muted);margin-top:2px}" +
    ".iv-good{color:var(--good)}.iv-warn{color:var(--warning)}.iv-crit{color:var(--critical)}.iv-info{color:var(--accent-2)}";

  function montarUI() {
    var vista = $("vista-semana");
    if (!vista || $("iv-seccion")) return;
    var st = document.createElement("style"); st.id = "iv-estilos"; st.textContent = CSS; document.head.appendChild(st);
    var sec = document.createElement("section");
    sec.id = "iv-seccion";
    sec.innerHTML =
      '<div class="seccion-titulo"><h2>Cómo estás</h2><span class="feedback-rango" id="iv-fecha"></span></div>' +
      '<div id="iv-conectar" class="iv-card" hidden>' +
        '<p>Conecta tu cuenta de <b>intervals.icu</b> para que tus entrenos, el sueño, la VFC y la forma lleguen solos a LØP.</p>' +
        '<ol><li>En intervals.icu entra en <b>Settings</b> (Ajustes) y baja hasta <b>Developer Settings</b>.</li>' +
        '<li>Copia tu <b>Athlete ID</b> (empieza por "i") y tu <b>API Key</b> (si no tienes, pulsa generar).</li>' +
        '<li>Pégalos aquí abajo y pulsa Conectar. Solo tú puedes ver esta clave.</li></ol>' +
        '<form class="iv-form" id="iv-form" autocomplete="off">' +
          '<label for="iv-atleta">Athlete ID</label><input id="iv-atleta" placeholder="i123456" autocapitalize="off" spellcheck="false">' +
          '<label for="iv-clave">API Key</label><input id="iv-clave" type="password" autocomplete="off" autocapitalize="off" spellcheck="false">' +
          '<div class="iv-acc"><button type="submit" class="btn-prim" id="iv-btn-conectar">Conectar</button>' +
          '<button type="button" class="btn-sec" id="iv-btn-cancelar" hidden>Cancelar</button></div>' +
        '</form>' +
      '</div>' +
      '<div id="iv-datos" hidden>' +
        '<div class="stats-grid" id="iv-tiles"></div>' +
        '<div class="iv-pie"><button type="button" class="btn-sec" id="iv-btn-sync">Sincronizar ahora</button>' +
        '<button type="button" class="iv-link" id="iv-btn-cambiar">Cambiar clave de intervals.icu</button></div>' +
      '</div>' +
      '<div class="iv-estado" id="iv-estado" aria-live="polite"></div>';
    vista.insertBefore(sec, vista.firstChild);

    $("iv-form").addEventListener("submit", function (e) { e.preventDefault(); conectar(); });
    $("iv-btn-sync").addEventListener("click", function () { sincronizar(true); });
    $("iv-btn-cambiar").addEventListener("click", function () { mostrar("conectar", true); });
    $("iv-btn-cancelar").addEventListener("click", function () { mostrar("datos"); });
  }

  function estado(t, error) { var el = $("iv-estado"); if (!el) return; el.textContent = t || ""; el.classList.toggle("error", !!error); }

  function mostrar(que, cambiando) {
    $("iv-conectar").hidden = que !== "conectar";
    $("iv-datos").hidden = que !== "datos";
    $("iv-btn-cancelar").hidden = !cambiando;
    if (que === "conectar") {
      $("iv-atleta").value = (ajustes && ajustes.athlete_id) || "";
      $("iv-clave").value = "";
    }
  }

  function conectar() {
    var atleta = $("iv-atleta").value.trim(), clave = $("iv-clave").value.trim();
    if (!clave) { estado("Pega tu API Key de intervals.icu.", true); return; }
    if (atleta && !/^i?\d+$/.test(atleta)) { estado("El Athlete ID tiene que ser del tipo i123456.", true); return; }
    var nuevos = { api_key: clave, athlete_id: atleta || "0", conectado: new Date().toISOString() };
    var anteriores = ajustes;
    ajustes = nuevos;
    $("iv-btn-conectar").disabled = true;
    estado("Comprobando la clave…");
    pedir("", {}).then(function () {
      return db.doc("ajustes/intervals").set(nuevos);
    }).then(function () {
      $("iv-clave").value = "";
      mostrar("datos");
      return sincronizar(true);
    }).catch(function (e) {
      ajustes = anteriores;
      estado((e && e.message) || "No se pudo conectar.", true);
    }).then(function () { $("iv-btn-conectar").disabled = false; });
  }

  function claseForma(f) {
    if (f == null) return ["", ""];
    if (f > 5) return ["iv-good", "Fresco"];
    if (f >= -10) return ["", "Neutro"];
    if (f >= -30) return ["iv-info", "Cargando bien"];
    return ["iv-crit", "Mucha fatiga"];
  }

  function pintarBienestar() {
    var cont = $("iv-tiles");
    if (!cont) return;
    var hoy = bienestar.find(function (b) { return b.forma != null; }) || bienestar[0];
    function ultimo(campo) { var b = bienestar.find(function (x) { return x[campo] != null; }); return b ? b[campo] : null; }
    var conSueno = { sueno_s: ultimo("sueno_s"), sueno_puntos: ultimo("sueno_puntos"), vfc: ultimo("vfc"), fc_reposo: ultimo("fc_reposo") };
    if (!hoy) { cont.innerHTML = '<p class="feedback-vacio">Aún no hay datos. Pulsa "Sincronizar ahora".</p>'; $("iv-fecha").textContent = ""; return; }
    var vfcs = bienestar.slice(0, 7).map(function (b) { return b.vfc; }).filter(function (v) { return v != null; });
    var mediaVfc = vfcs.length ? Math.round(vfcs.reduce(function (a, b) { return a + b; }, 0) / vfcs.length) : null;
    var cf = claseForma(hoy.forma);
    var tiles = [
      ["Forma", '<span class="' + cf[0] + '">' + (hoy.forma != null ? (hoy.forma > 0 ? "+" : "") + Math.round(hoy.forma) : "-") + "</span>", cf[1]],
      ["Aptitud", hoy.aptitud != null ? Math.round(hoy.aptitud) : "-", "media de carga 6 semanas"],
      ["Fatiga", hoy.fatiga != null ? Math.round(hoy.fatiga) : "-", "media de carga 7 días"],
      ["Sueño", horas(conSueno.sueno_s), conSueno.sueno_puntos != null ? "puntuación " + conSueno.sueno_puntos : ""],
      ["VFC", conSueno.vfc != null ? Math.round(conSueno.vfc) + " ms" : "-", mediaVfc != null ? "media 7 días " + mediaVfc + " ms" : ""],
      ["Pulso reposo", conSueno.fc_reposo != null ? conSueno.fc_reposo + " ppm" : "-", ""]
    ];
    cont.innerHTML = tiles.map(function (t) {
      return '<div class="stat-tile"><div class="etiqueta">' + esc(t[0]) + '</div><div class="valor mono">' + t[1] + "</div>" +
        (t[2] ? '<div class="iv-sub">' + esc(t[2]) + "</div>" : "") + "</div>";
    }).join("");
    $("iv-fecha").textContent = "datos del " + fechaCorta(hoy.fecha);
  }

  // ---------- arranque ----------
  function arrancar(ns) {
    db = ns;
    montarUI();
    db.collection("bienestar").orderBy("fecha", "desc").limit(14).onSnapshot(function (snap) {
      bienestar = snap.docs.map(function (d) { return d.data(); }).filter(Boolean);
      pintarBienestar();
    });
    db.doc("ajustes/intervals").get().then(function (snap) {
      ajustes = snap.exists ? snap.data() : null;
      if (ajustes && ajustes.api_key) {
        mostrar("datos");
        sincronizar(false);
      } else {
        mostrar("conectar");
      }
    }).catch(function () { mostrar("conectar"); });

    // la app instalada en el móvil no se recarga al volver a ella: sincroniza al reabrirla
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") sincronizar(false);
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    if (!window.claude || typeof window.claude.use !== "function") return;
    window.claude.use("db").then(function (ns) { if (ns) arrancar(ns); });
  });
})();
