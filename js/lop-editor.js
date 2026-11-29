/*
 * LØP · editor de entrenos, biblioteca y calendario
 *
 * - Entrenos estructurados por pasos (calentamiento, series con repeticiones,
 *   recuperaciones, vuelta a la calma) con objetivo por zona de FC o por ritmo.
 *   Calcula solo los km, minutos y TSS previstos y dibuja el perfil de la sesión.
 * - Biblioteca de sesiones tipo, organizadas por carpetas (colección "biblioteca").
 * - Calendario: editar, mover, copiar y vaciar días, copiar semanas,
 *   arrastrar (en el ordenador) y crear/editar el bloque con sus fases y carreras.
 * - Previsto vs realizado: verde (hecho), ámbar (corto o pasado) y rojo (no hecho).
 *
 * Datos (todo dentro de la tabla "docs" de Supabase, sin cambios en la base de datos):
 *   dias/AAAA-MM-DD  → titulo, plan_texto, tipo, km_plan, min_plan, tss_plan,
 *                      pasos, resumen_pasos (+ sensaciones, que nunca se tocan)
 *   biblioteca/<id>  → nombre, carpeta, tipo, titulo, plan_texto, pasos, km_plan...
 *   perfil/yo        → bloque, objetivos, ritmo_umbral, bloques_anteriores
 */
(function () {
  "use strict";

  // ------------------------------------------------------------------
  // Constantes
  // ------------------------------------------------------------------
  var TIPOS = [
    { id: "rodaje", txt: "Rodaje" },
    { id: "calidad", txt: "Calidad" },
    { id: "tirada", txt: "Tirada" },
    { id: "fuerza", txt: "Fuerza" },
    { id: "monte", txt: "Monte" },
    { id: "piscina", txt: "Piscina" },
    { id: "escalada", txt: "Escalada" },
    { id: "carrera", txt: "Carrera" },
    { id: "descanso", txt: "Descanso" }
  ];
  var TIPO_TXT = {}; TIPOS.forEach(function (t) { TIPO_TXT[t.id] = t.txt; });
  var CARPETA_DE_TIPO = { rodaje: "Rodajes", calidad: "Series y calidad", tirada: "Tiradas largas", fuerza: "Fuerza", monte: "Montaña", piscina: "Piscina", escalada: "Escalada", carrera: "Carreras", descanso: "Otros" };
  var ORDEN_CARPETAS = ["Rodajes", "Series y calidad", "Tiradas largas", "Fuerza", "Piscina", "Escalada", "Montaña", "Carreras", "Otros"];
  // tipos sin distancia (no se calculan km)
  var SIN_DISTANCIA = { fuerza: true, monte: true, descanso: true, piscina: true, escalada: true };

  var FASES_PASO = [
    { id: "calentamiento", txt: "Calentamiento" },
    { id: "activo", txt: "Activo" },
    { id: "recuperacion", txt: "Recuperación" },
    { id: "pausa", txt: "Pausa (parado)" },
    { id: "vuelta", txt: "Vuelta a la calma" }
  ];
  var FASE_TXT = {}; FASES_PASO.forEach(function (f) { FASE_TXT[f.id] = f.txt; });
  var ZONAS = ["Z1", "Z2", "Z3", "Z4", "Z5"];
  // ritmo de cada zona respecto al ritmo umbral (seg/km × factor)
  var MULT_ZONA = { Z1: 1.27, Z2: 1.15, Z3: 1.07, Z4: 1.0, Z5: 0.95 };
  // intensidad (IF) de cada zona para el TSS
  var IF_ZONA = { Z1: 0.68, Z2: 0.78, Z3: 0.87, Z4: 0.96, Z5: 1.04 };
  var IF_PAUSA = 0.45;
  var COLOR_ZONA = { Z1: "var(--slate)", Z2: "var(--accent-2)", Z3: "var(--good)", Z4: "var(--warning)", Z5: "var(--accent)", P: "var(--border)" };
  var CAMPOS_PLAN = ["titulo", "plan_texto", "tipo", "km_plan", "min_plan", "tss_plan", "pasos", "resumen_pasos", "ejercicios"];
  var DIAS_CORTO = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
  var DIAS_SEM = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  var MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

  var ctx = null;          // { db, getPerfil(), getWorkouts(), refrescar() }
  var biblioteca = [];     // [{id, ...datos}]
  var bibliotecaCargada = false;
  var vistaBiblVisible = false;

  // ------------------------------------------------------------------
  // Utilidades
  // ------------------------------------------------------------------
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function iso(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function parseISO(s) { var p = String(s).split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function sumarDias(s, n) { var d = parseISO(s); d.setDate(d.getDate() + n); return iso(d); }
  function lunesDe(s) { var d = parseISO(s); var k = (d.getDay() + 6) % 7; d.setDate(d.getDate() - k); return iso(d); }
  function hoyISO() { return iso(new Date()); }
  function fechaBonita(s) { var d = parseISO(s); return DIAS_SEM[d.getDay()] + " " + d.getDate() + " " + MESES[d.getMonth()]; }
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function copia(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function num(v) { var n = parseFloat(String(v == null ? "" : v).replace(",", ".")); return isFinite(n) ? n : 0; }
  function fmtKm(v) { return (Math.round(v * 10) / 10).toString().replace(".", ","); }
  function idNuevo() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  // "4:05" / "4.05" / "4'05" → 245 s
  function segRitmo(txt) {
    if (txt == null) return 0;
    var m = String(txt).trim().match(/^(\d{1,2})\s*[:.'´’]\s*(\d{1,2})/);
    if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    var n = parseFloat(String(txt).replace(",", "."));
    return isFinite(n) && n > 0 ? Math.round(n * 60) : 0;
  }
  function txtRitmo(seg) { seg = Math.round(seg); return Math.floor(seg / 60) + ":" + pad(seg % 60); }
  function txtTiempo(seg) {
    seg = Math.round(seg);
    if (seg >= 3600) { var h = Math.floor(seg / 3600), m = Math.round((seg % 3600) / 60); return h + "h" + (m ? pad(m) : ""); }
    if (seg % 60 === 0) return (seg / 60) + "'";
    return Math.floor(seg / 60) + "'" + pad(seg % 60) + "\"";
  }
  function txtDist(m) { if (m <= 2000) return Math.round(m) + " m"; return fmtKm(m / 1000) + " km"; }

  // ritmo umbral (seg/km) para los cálculos
  function ritmoUmbral() {
    var p = (ctx && ctx.getPerfil && ctx.getPerfil()) || {};
    var s = segRitmo(p.ritmo_umbral);
    if (s) return s;
    var u = (p.ritmos || []).filter(function (r) { return r.clave === "U"; })[0];
    if (u) {
      var txt = String(u.arranque || u.objetivo || "");
      var ms = txt.match(/\d{1,2}\s*[:.]\s*\d{2}/g);
      if (ms && ms.length) {
        var tot = ms.reduce(function (a, x) { return a + segRitmo(x); }, 0);
        return Math.round(tot / ms.length);
      }
    }
    return 300;
  }

  // ------------------------------------------------------------------
  // Cálculo de un entreno estructurado
  // ------------------------------------------------------------------
  // paso = { t:"paso", fase, dur:{m:"tiempo"|"dist", v}, obj:{m:"zona"|"ritmo"|"libre", z, r1, r2} }
  // rep  = { t:"rep", n, pasos:[paso...] }
  function aplanar(pasos) {
    var out = [];
    (pasos || []).forEach(function (it) {
      if (!it) return;
      if (it.t === "rep") {
        var n = Math.max(1, Math.min(99, parseInt(it.n, 10) || 1));
        for (var i = 0; i < n; i++) (it.pasos || []).forEach(function (p) { out.push(p); });
      } else out.push(it);
    });
    return out;
  }
  function zonaPorDefecto(fase) { return fase === "activo" ? "Z3" : "Z1"; }
  function infoPaso(p, umbral) {
    var obj = p.obj || { m: "libre" };
    if (p.fase === "pausa") return { ritmo: 0, IF: IF_PAUSA, zona: "P" };
    if (obj.m === "ritmo") {
      var a = segRitmo(obj.r1), b = segRitmo(obj.r2) || a;
      var r = a && b ? (a + b) / 2 : (a || b);
      if (r) {
        var IF = Math.max(0.5, Math.min(1.25, umbral / r));
        var z = IF >= 1.0 ? "Z5" : IF >= 0.93 ? "Z4" : IF >= 0.84 ? "Z3" : IF >= 0.74 ? "Z2" : "Z1";
        return { ritmo: r, IF: IF, zona: z };
      }
    }
    var zz = obj.m === "zona" && MULT_ZONA[obj.z] ? obj.z : zonaPorDefecto(p.fase);
    return { ritmo: umbral * MULT_ZONA[zz], IF: IF_ZONA[zz], zona: zz };
  }
  function calcular(pasos, tipo, umbral) {
    umbral = umbral || ritmoUmbral();
    var sinDist = !!SIN_DISTANCIA[tipo];
    var seg = 0, metros = 0, tss = 0, segs = [];
    aplanar(pasos).forEach(function (p) {
      var inf = infoPaso(p, umbral);
      var d = p.dur || {}, v = num(d.v), s = 0, m = 0;
      if (d.m === "dist") {
        m = v;
        s = inf.ritmo ? m / 1000 * inf.ritmo : 0;
      } else {
        s = v;
        m = inf.ritmo ? s / inf.ritmo * 1000 : 0;
      }
      if (sinDist || p.fase === "pausa") m = 0;
      seg += s; metros += m;
      tss += (s / 3600) * inf.IF * inf.IF * 100;
      segs.push({ seg: s, metros: m, IF: inf.IF, zona: inf.zona, fase: p.fase });
    });
    return {
      seg: seg, min: Math.round(seg / 60),
      km: Math.round(metros / 100) / 10,
      tss: Math.round(tss),
      segmentos: segs
    };
  }

  function txtObjetivo(p) {
    if (p.fase === "pausa") return "parado";
    var o = p.obj || {};
    if (o.m === "zona" && o.z) return o.z;
    if (o.m === "ritmo" && (o.r1 || o.r2)) return "a " + [o.r1, o.r2].filter(Boolean).join("-");
    return "";
  }
  function txtPaso(p) {
    var d = p.dur || {};
    var dur = d.m === "dist" ? txtDist(num(d.v)) : txtTiempo(num(d.v));
    var o = txtObjetivo(p);
    var extra = p.fase === "recuperacion" && o !== "parado" ? " rec." : "";
    return dur + (o ? " " + o : "") + extra;
  }
  function resumenPasos(pasos) {
    return (pasos || []).map(function (it) {
      if (it.t === "rep") {
        var dentro = (it.pasos || []).map(txtPaso).join(" + ");
        return (parseInt(it.n, 10) || 1) + "×(" + dentro + ")";
      }
      return txtPaso(it);
    }).join(" · ");
  }

  // dibujo del perfil de la sesión (barras: ancho = tiempo, alto = intensidad)
  function graficaPasos(pasos, tipo, opts) {
    opts = opts || {};
    var c = calcular(pasos, tipo);
    if (!c.seg) return "";
    var W = opts.ancho || 600, H = opts.alto || 70, base = H - 2;
    var x = 0, svg = '<svg class="lpe-perfil" viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" role="img" aria-label="Perfil de la sesión">';
    c.segmentos.forEach(function (s) {
      var w = s.seg / c.seg * W;
      var h = Math.max(4, Math.min(1, (s.IF - 0.35) / 0.75) * (H - 6));
      svg += '<rect x="' + (x + 0.5).toFixed(1) + '" y="' + (base - h).toFixed(1) + '" width="' + Math.max(0.8, w - 1).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="1.5" fill="' + (COLOR_ZONA[s.zona] || "var(--slate)") + '"/>';
      x += w;
    });
    return svg + "</svg>";
  }

  // ------------------------------------------------------------------
  // Guardar / leer días
  // ------------------------------------------------------------------
  function db() { return ctx && ctx.db; }
  function leerDia(fecha) {
    return db().doc("dias/" + fecha).get().then(function (s) { return s.exists ? (s.data() || {}) : null; });
  }
  // Escribe solo el plan del día y respeta las sensaciones y cualquier otro campo
  function guardarPlanDia(fecha, plan) {
    return leerDia(fecha).then(function (viejo) {
      var nuevo = Object.assign({}, viejo || {});
      CAMPOS_PLAN.forEach(function (k) { delete nuevo[k]; });
      CAMPOS_PLAN.forEach(function (k) {
        var v = plan[k];
        if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) return;
        nuevo[k] = copia(v);
      });
      nuevo.fecha = fecha;
      nuevo.actualizado_en = new Date().toISOString();
      return db().doc("dias/" + fecha).set(nuevo);
    });
  }
  function vaciarPlanDia(fecha) {
    return leerDia(fecha).then(function (viejo) {
      if (!viejo) return;
      var nuevo = Object.assign({}, viejo);
      CAMPOS_PLAN.forEach(function (k) { delete nuevo[k]; });
      var quedaAlgo = (nuevo.sensaciones_texto && String(nuevo.sensaciones_texto).trim()) || nuevo.sensaciones_valoracion || nuevo.rpe;
      if (!quedaAlgo) return db().doc("dias/" + fecha).delete();
      nuevo.actualizado_en = new Date().toISOString();
      return db().doc("dias/" + fecha).set(nuevo);
    });
  }
  function planDe(doc) {
    var p = {};
    CAMPOS_PLAN.forEach(function (k) { if (doc && doc[k] != null) p[k] = copia(doc[k]); });
    return p;
  }
  function tienePlan(doc) { return !!(doc && (doc.titulo || doc.plan_texto || (doc.pasos && doc.pasos.length) || (doc.ejercicios && doc.ejercicios.length) || doc.min_plan || doc.km_plan)); }
  function F() { return window.LOP_FUERZA || null; }

  // ------------------------------------------------------------------
  // Previsto vs realizado
  // ------------------------------------------------------------------
  function cumplimiento(fecha, doc, workouts) {
    var hecho = (workouts || []).filter(function (w) { return w.fecha === fecha; });
    var segR = hecho.reduce(function (a, w) { return a + (w.duracion_s || 0); }, 0);
    var kmR = hecho.reduce(function (a, w) { return a + (w.distancia_km || 0); }, 0);
    var tssR = hecho.reduce(function (a, w) { return a + (w.tss || 0); }, 0);
    var hoy = hoyISO();
    var tipo = doc && doc.tipo;
    var planificado = tienePlan(doc) && tipo !== "descanso";
    var real = { min: Math.round(segR / 60), km: kmR, tss: Math.round(tssR), n: hecho.length };
    var txtReal = real.n ? [real.km ? fmtKm(real.km) + " km" : null, real.min + "'", real.tss ? "TSS " + real.tss : null].filter(Boolean).join(" · ") : "";
    if (!planificado) {
      if (real.n) return { clase: "extra", texto: "Hecho sin plan: " + txtReal, real: real };
      return { clase: "", texto: "", real: real };
    }
    if (!real.n) {
      if (fecha < hoy) return { clase: "no", texto: "No hecho", real: real, ratio: 0 };
      return { clase: "", texto: "", real: real };
    }
    var ratio = null;
    if (doc.min_plan) ratio = segR / 60 / doc.min_plan;
    else if (doc.km_plan && kmR) ratio = kmR / doc.km_plan;
    var clase = "ok";
    if (ratio != null) {
      if (ratio < 0.5) clase = "no";
      else if (ratio < 0.8 || ratio > 1.3) clase = "corto";
    }
    var etiqueta = clase === "ok" ? "Hecho" : clase === "corto" ? (ratio > 1.3 ? "Pasado" : "Corto") : "Muy corto";
    var pct = ratio != null ? " (" + Math.round(ratio * 100) + "%)" : "";
    return { clase: clase, texto: etiqueta + ": " + txtReal + pct, real: real, ratio: ratio };
  }
  function cumplimientoSemana(dias, workouts) {
    var hoy = hoyISO(), plan = 0, hecho = 0;
    dias.forEach(function (dd) {
      if (dd.fecha > hoy) return;
      var doc = dd.doc || {};
      if (!doc.min_plan || doc.tipo === "descanso") return;
      if (dd.fecha === hoy) {
        var hayHoy = (workouts || []).some(function (w) { return w.fecha === hoy; });
        if (!hayHoy) return;
      }
      plan += doc.min_plan;
      hecho += Math.min(doc.min_plan * 1.3, (workouts || []).filter(function (w) { return w.fecha === dd.fecha; })
        .reduce(function (a, w) { return a + (w.duracion_s || 0) / 60; }, 0));
    });
    if (!plan) return null;
    return Math.round(hecho / plan * 100);
  }

  // ------------------------------------------------------------------
  // Ventanas (modal) genéricas
  // ------------------------------------------------------------------
  var pilaModales = [];
  function abrirModal(titulo, opciones) {
    opciones = opciones || {};
    var fondo = el("div", "lpe-fondo");
    var caja = el("div", "lpe-modal" + (opciones.peque ? " peque" : ""));
    caja.setAttribute("role", "dialog");
    caja.setAttribute("aria-modal", "true");
    var cab = el("div", "lpe-cab");
    var h = el("h3", null, titulo);
    var x = el("button", "lpe-cerrar", "×"); x.type = "button"; x.setAttribute("aria-label", "Cerrar");
    cab.appendChild(h); cab.appendChild(x);
    var cuerpo = el("div", "lpe-cuerpo");
    var pie = el("div", "lpe-pie");
    caja.appendChild(cab); caja.appendChild(cuerpo); caja.appendChild(pie);
    fondo.appendChild(caja);
    document.body.appendChild(fondo);
    document.body.classList.add("lpe-sin-scroll");
    var m = {
      fondo: fondo, caja: caja, cuerpo: cuerpo, pie: pie, titulo: h,
      cerrar: function () {
        if (!fondo.parentNode) return;
        fondo.parentNode.removeChild(fondo);
        pilaModales = pilaModales.filter(function (z) { return z !== m; });
        if (!pilaModales.length) document.body.classList.remove("lpe-sin-scroll");
        if (opciones.alCerrar) opciones.alCerrar();
      }
    };
    x.addEventListener("click", function () { m.cerrar(); });
    fondo.addEventListener("mousedown", function (e) { if (e.target === fondo) m.cerrar(); });
    pilaModales.push(m);
    return m;
  }
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && pilaModales.length) pilaModales[pilaModales.length - 1].cerrar();
  });
  function boton(txt, cls, fn) {
    var b = el("button", cls || "btn-sec", txt); b.type = "button";
    if (fn) b.addEventListener("click", fn);
    return b;
  }
  function confirmar(texto, txtSi, txtNo) {
    return new Promise(function (res) {
      var hecho = false;
      var m = abrirModal("¿Seguro?", { peque: true, alCerrar: function () { if (!hecho) res(false); } });
      m.cuerpo.appendChild(el("p", "lpe-texto", texto));
      m.pie.appendChild(boton(txtNo || "Cancelar", "btn-sec", function () { m.cerrar(); }));
      m.pie.appendChild(boton(txtSi || "Sí", "btn-prim", function () { hecho = true; m.cerrar(); res(true); }));
    });
  }
  // devuelve "reemplazar", "rellenar" o null
  function preguntarSobrescribir(n) {
    return new Promise(function (res) {
      var hecho = false;
      var m = abrirModal("Hay días con plan", { peque: true, alCerrar: function () { if (!hecho) res(null); } });
      m.cuerpo.appendChild(el("p", "lpe-texto", n === 1
        ? "Ese día ya tiene un entreno planificado. ¿Lo reemplazo? (Tus sensaciones se conservan siempre.)"
        : n + " de esos días ya tienen un entreno planificado. ¿Qué hago? (Tus sensaciones se conservan siempre.)"));
      m.pie.appendChild(boton("Cancelar", "btn-sec", function () { m.cerrar(); }));
      if (n > 1) m.pie.appendChild(boton("Solo los vacíos", "btn-sec", function () { hecho = true; m.cerrar(); res("rellenar"); }));
      m.pie.appendChild(boton("Reemplazar", "btn-prim", function () { hecho = true; m.cerrar(); res("reemplazar"); }));
    });
  }
  function pedirFecha(titulo, texto, txtBoton, inicial) {
    return new Promise(function (res) {
      var hecho = false;
      var m = abrirModal(titulo, { peque: true, alCerrar: function () { if (!hecho) res(null); } });
      if (texto) m.cuerpo.appendChild(el("p", "lpe-texto", texto));
      var inp = el("input", "lpe-input"); inp.type = "date"; inp.value = inicial || hoyISO();
      m.cuerpo.appendChild(inp);
      m.pie.appendChild(boton("Cancelar", "btn-sec", function () { m.cerrar(); }));
      m.pie.appendChild(boton(txtBoton || "Aceptar", "btn-prim", function () {
        if (!inp.value) { inp.focus(); return; }
        hecho = true; m.cerrar(); res(inp.value);
      }));
      setTimeout(function () { try { inp.focus(); } catch (e) {} }, 50);
    });
  }
  function aviso(texto, esError) {
    var t = el("div", "lpe-aviso" + (esError ? " error" : ""), texto);
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add("fuera"); }, 2200);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2700);
  }

  // ------------------------------------------------------------------
  // Editor de pasos (se usa para días y para sesiones de la biblioteca)
  // ------------------------------------------------------------------
  function pasoNuevo(fase) {
    if (fase === "calentamiento") return { t: "paso", fase: "calentamiento", dur: { m: "tiempo", v: 900 }, obj: { m: "zona", z: "Z1" } };
    if (fase === "vuelta") return { t: "paso", fase: "vuelta", dur: { m: "tiempo", v: 600 }, obj: { m: "zona", z: "Z1" } };
    if (fase === "recuperacion") return { t: "paso", fase: "recuperacion", dur: { m: "tiempo", v: 90 }, obj: { m: "zona", z: "Z1" } };
    return { t: "paso", fase: fase || "activo", dur: { m: "tiempo", v: 1200 }, obj: { m: "zona", z: "Z2" } };
  }
  function repNueva() {
    return { t: "rep", n: 6, pasos: [
      { t: "paso", fase: "activo", dur: { m: "dist", v: 1000 }, obj: { m: "zona", z: "Z4" } },
      { t: "paso", fase: "recuperacion", dur: { m: "tiempo", v: 60 }, obj: { m: "zona", z: "Z1" } }
    ] };
  }

  // valor visible del campo duración y su unidad
  function durAInput(d) {
    d = d || { m: "tiempo", v: 0 };
    var v = num(d.v);
    if (d.m === "dist") {
      if (v > 2000 && v % 100 === 0) return { valor: fmtKm(v / 1000), unidad: "km" };
      return { valor: String(Math.round(v)), unidad: "m" };
    }
    if (v % 60 === 0) return { valor: String(v / 60), unidad: "min" };
    return { valor: Math.floor(v / 60) + ":" + pad(Math.round(v % 60)), unidad: "min" };
  }
  function inputADur(valor, unidad) {
    var t = String(valor || "").trim();
    if (unidad === "km") return { m: "dist", v: Math.round(num(t) * 1000) };
    if (unidad === "m") return { m: "dist", v: Math.round(num(t)) };
    if (/^\d+\s*[:']\s*\d+/.test(t)) {
      var p = t.split(/[:']/);
      return { m: "tiempo", v: parseInt(p[0], 10) * 60 + parseInt(p[1], 10) };
    }
    return { m: "tiempo", v: Math.round(num(t) * 60) };
  }

  function opcionesRitmos() {
    var p = (ctx && ctx.getPerfil && ctx.getPerfil()) || {};
    var res = [];
    (p.ritmos || []).forEach(function (r) {
      [["arranque", "arranque"], ["objetivo", "objetivo"]].forEach(function (k) {
        var txt = r[k[0]];
        if (!txt) return;
        var ms = String(txt).match(/\d{1,2}\s*[:.]\s*\d{2}/g);
        if (!ms) return;
        res.push({ etiqueta: (r.clave ? r.clave + " · " : "") + (r.nombre || "") + " (" + k[1] + " " + ms.join("-") + ")", r1: ms[0].replace(/\s/g, ""), r2: (ms[1] || "").replace(/\s/g, "") });
      });
    });
    return res;
  }

  function crearEditorPasos(estado, alCambiar) {
    var raiz = el("div", "lpe-pasos");

    function filaPaso(p, lista, idx, dentroDeRep) {
      var fila = el("div", "lpe-paso fase-" + p.fase);
      // fase
      var sFase = el("select", "lpe-sel lpe-sel-fase");
      sFase.setAttribute("aria-label", "Tipo de paso");
      FASES_PASO.forEach(function (f) { var o = el("option", null, f.txt); o.value = f.id; sFase.appendChild(o); });
      sFase.value = p.fase;
      sFase.addEventListener("change", function () {
        p.fase = sFase.value;
        if (p.fase === "pausa") { p.dur = { m: "tiempo", v: p.dur && p.dur.m === "tiempo" ? p.dur.v : 60 }; p.obj = { m: "libre" }; }
        pintar(); alCambiar();
      });
      // duración
      var di = durAInput(p.dur);
      var cajaDur = el("div", "lpe-dur");
      var iDur = el("input", "lpe-input lpe-num"); iDur.type = "text"; iDur.inputMode = "decimal"; iDur.value = di.valor;
      iDur.setAttribute("aria-label", "Duración o distancia");
      var sUni = el("select", "lpe-sel lpe-uni");
      [["min", "min"], ["km", "km"], ["m", "m"]].forEach(function (u) { var o = el("option", null, u[1]); o.value = u[0]; sUni.appendChild(o); });
      sUni.value = di.unidad;
      if (p.fase === "pausa") { sUni.value = "min"; sUni.disabled = true; }
      function leerDur() { p.dur = inputADur(iDur.value, sUni.value); alCambiar(); }
      iDur.addEventListener("input", leerDur);
      sUni.addEventListener("change", leerDur);
      cajaDur.appendChild(iDur); cajaDur.appendChild(sUni);
      // objetivo
      var cajaObj = el("div", "lpe-obj");
      var sObj = el("select", "lpe-sel");
      sObj.setAttribute("aria-label", "Objetivo");
      var oLibre = el("option", null, "Libre"); oLibre.value = "libre"; sObj.appendChild(oLibre);
      ZONAS.forEach(function (z) { var o = el("option", null, z); o.value = z; sObj.appendChild(o); });
      var oR = el("option", null, "Ritmo…"); oR.value = "ritmo"; sObj.appendChild(oR);
      var obj = p.obj || { m: "libre" };
      sObj.value = obj.m === "zona" ? obj.z : obj.m === "ritmo" ? "ritmo" : "libre";
      var cajaRitmo = el("div", "lpe-ritmo");
      var r1 = el("input", "lpe-input lpe-num"); r1.placeholder = "4:00"; r1.value = obj.r1 || ""; r1.setAttribute("aria-label", "Ritmo desde");
      var r2 = el("input", "lpe-input lpe-num"); r2.placeholder = "4:05"; r2.value = obj.r2 || ""; r2.setAttribute("aria-label", "Ritmo hasta");
      cajaRitmo.appendChild(r1); cajaRitmo.appendChild(el("span", "lpe-guion", "–")); cajaRitmo.appendChild(r2);
      var refs = opcionesRitmos();
      if (refs.length) {
        var sRef = el("select", "lpe-sel lpe-ref");
        sRef.setAttribute("aria-label", "Ritmo de referencia");
        var o0 = el("option", null, "Tus ritmos…"); o0.value = ""; sRef.appendChild(o0);
        refs.forEach(function (r, i) { var o = el("option", null, r.etiqueta); o.value = String(i); sRef.appendChild(o); });
        sRef.addEventListener("change", function () {
          var r = refs[parseInt(sRef.value, 10)]; if (!r) return;
          r1.value = r.r1; r2.value = r.r2; sRef.value = ""; leerObj();
        });
        cajaRitmo.appendChild(sRef);
      }
      cajaRitmo.appendChild(el("span", "lpe-unidad", "/km"));
      function leerObj() {
        var v = sObj.value;
        if (v === "libre") p.obj = { m: "libre" };
        else if (v === "ritmo") p.obj = { m: "ritmo", r1: r1.value.trim(), r2: r2.value.trim() };
        else p.obj = { m: "zona", z: v };
        cajaRitmo.hidden = v !== "ritmo";
        alCambiar();
      }
      sObj.addEventListener("change", leerObj);
      r1.addEventListener("input", leerObj); r2.addEventListener("input", leerObj);
      cajaRitmo.hidden = sObj.value !== "ritmo";
      cajaObj.appendChild(sObj); cajaObj.appendChild(cajaRitmo);
      if (p.fase === "pausa") cajaObj.hidden = true;
      // mover / borrar
      var acc = el("div", "lpe-paso-acc");
      var bArr = boton("↑", "lpe-mini", function () { if (idx > 0) { var t = lista[idx - 1]; lista[idx - 1] = lista[idx]; lista[idx] = t; pintar(); alCambiar(); } });
      bArr.setAttribute("aria-label", "Subir paso"); bArr.disabled = idx === 0;
      var bAba = boton("↓", "lpe-mini", function () { if (idx < lista.length - 1) { var t = lista[idx + 1]; lista[idx + 1] = lista[idx]; lista[idx] = t; pintar(); alCambiar(); } });
      bAba.setAttribute("aria-label", "Bajar paso"); bAba.disabled = idx === lista.length - 1;
      var bDup = boton("⧉", "lpe-mini", function () { lista.splice(idx + 1, 0, copia(p)); pintar(); alCambiar(); });
      bDup.setAttribute("aria-label", "Duplicar paso"); bDup.title = "Duplicar";
      var bDel = boton("✕", "lpe-mini peligro", function () { lista.splice(idx, 1); pintar(); alCambiar(); });
      bDel.setAttribute("aria-label", "Borrar paso");
      acc.appendChild(bArr); acc.appendChild(bAba); acc.appendChild(bDup); acc.appendChild(bDel);

      fila.appendChild(sFase); fila.appendChild(cajaDur); fila.appendChild(cajaObj); fila.appendChild(acc);
      return fila;
    }

    function bloqueRep(rep, idx) {
      var caja = el("div", "lpe-rep");
      var cab = el("div", "lpe-rep-cab");
      cab.appendChild(el("span", "lpe-rep-txt", "Repetir"));
      var iN = el("input", "lpe-input lpe-num lpe-rep-n"); iN.type = "number"; iN.min = "1"; iN.max = "99"; iN.value = String(rep.n || 1);
      iN.setAttribute("aria-label", "Número de repeticiones");
      iN.addEventListener("input", function () { rep.n = Math.max(1, Math.min(99, parseInt(iN.value, 10) || 1)); alCambiar(); });
      cab.appendChild(iN);
      cab.appendChild(el("span", "lpe-rep-txt", "veces"));
      var acc = el("div", "lpe-paso-acc");
      var lista = estado.pasos;
      var bArr = boton("↑", "lpe-mini", function () { if (idx > 0) { var t = lista[idx - 1]; lista[idx - 1] = lista[idx]; lista[idx] = t; pintar(); alCambiar(); } });
      bArr.disabled = idx === 0; bArr.setAttribute("aria-label", "Subir bloque");
      var bAba = boton("↓", "lpe-mini", function () { if (idx < lista.length - 1) { var t = lista[idx + 1]; lista[idx + 1] = lista[idx]; lista[idx] = t; pintar(); alCambiar(); } });
      bAba.disabled = idx === lista.length - 1; bAba.setAttribute("aria-label", "Bajar bloque");
      var bDel = boton("✕", "lpe-mini peligro", function () { lista.splice(idx, 1); pintar(); alCambiar(); });
      bDel.setAttribute("aria-label", "Borrar repeticiones");
      acc.appendChild(bArr); acc.appendChild(bAba); acc.appendChild(bDel);
      cab.appendChild(acc);
      caja.appendChild(cab);
      rep.pasos = rep.pasos || [];
      rep.pasos.forEach(function (p, j) { caja.appendChild(filaPaso(p, rep.pasos, j, true)); });
      var add = el("div", "lpe-add");
      add.appendChild(boton("+ Paso dentro", "lpe-link", function () { rep.pasos.push(pasoNuevo("activo")); pintar(); alCambiar(); }));
      caja.appendChild(add);
      return caja;
    }

    function pintar() {
      raiz.innerHTML = "";
      if (!estado.pasos.length) {
        raiz.appendChild(el("p", "lpe-vacio", "Sin pasos. Añade un calentamiento, series o un bloque continuo, o deja el entreno solo con texto y números."));
      }
      estado.pasos.forEach(function (it, i) {
        raiz.appendChild(it.t === "rep" ? bloqueRep(it, i) : filaPaso(it, estado.pasos, i, false));
      });
      var add = el("div", "lpe-add");
      add.appendChild(boton("+ Calentamiento", "lpe-link", function () { estado.pasos.push(pasoNuevo("calentamiento")); pintar(); alCambiar(); }));
      add.appendChild(boton("+ Bloque", "lpe-link", function () { estado.pasos.push(pasoNuevo("activo")); pintar(); alCambiar(); }));
      add.appendChild(boton("+ Series (repetir)", "lpe-link", function () { estado.pasos.push(repNueva()); pintar(); alCambiar(); }));
      add.appendChild(boton("+ Vuelta a la calma", "lpe-link", function () { estado.pasos.push(pasoNuevo("vuelta")); pintar(); alCambiar(); }));
      raiz.appendChild(add);
    }
    pintar();
    return { nodo: raiz, repintar: pintar };
  }

  // ------------------------------------------------------------------
  // Formulario de entreno (día o sesión de biblioteca)
  // ------------------------------------------------------------------
  // modo: "dia" | "bibl"
  function abrirFormulario(modo, datos, opciones) {
    opciones = opciones || {};
    var estado = {
      tipo: datos.tipo || "rodaje",
      titulo: datos.titulo || "",
      nombre: datos.nombre || datos.titulo || "",
      carpeta: datos.carpeta || "",
      plan_texto: datos.plan_texto || "",
      pasos: copia(datos.pasos) || [],
      ejercicios: copia(datos.ejercicios) || [],
      km_plan: datos.km_plan || "",
      min_plan: datos.min_plan || "",
      tss_plan: datos.tss_plan || ""
    };
    var titulo = modo === "dia" ? "Entreno · " + fechaBonita(opciones.fecha) : (opciones.nueva ? "Nueva sesión de biblioteca" : "Sesión de biblioteca");
    var m = abrirModal(titulo);
    var c = m.cuerpo;

    // --- biblioteca: nombre + carpeta
    var iNombre = null, iCarpeta = null;
    if (modo === "bibl") {
      var fila0 = el("div", "lpe-fila2");
      var g1 = el("label", "lpe-campo"); g1.appendChild(el("span", null, "Nombre de la sesión"));
      iNombre = el("input", "lpe-input"); iNombre.value = estado.nombre; iNombre.placeholder = "Ej. Series 6×1000 umbral";
      g1.appendChild(iNombre);
      var g2 = el("label", "lpe-campo"); g2.appendChild(el("span", null, "Carpeta"));
      iCarpeta = el("input", "lpe-input"); iCarpeta.value = estado.carpeta || CARPETA_DE_TIPO[estado.tipo] || "Otros";
      iCarpeta.setAttribute("list", "lpe-carpetas");
      var dl = el("datalist"); dl.id = "lpe-carpetas";
      carpetasExistentes().forEach(function (n) { var o = el("option"); o.value = n; dl.appendChild(o); });
      g2.appendChild(iCarpeta); g2.appendChild(dl);
      fila0.appendChild(g1); fila0.appendChild(g2);
      c.appendChild(fila0);
    }

    // --- tipo
    var gTipo = el("div", "lpe-campo");
    gTipo.appendChild(el("span", null, "Tipo"));
    var chips = el("div", "lpe-chips");
    TIPOS.forEach(function (t) {
      var b = boton(t.txt, "chip-tipo lpe-chip t-" + t.id + (estado.tipo === t.id ? " activo" : ""), function () {
        var anterior = estado.tipo;
        estado.tipo = t.id;
        chips.querySelectorAll(".lpe-chip").forEach(function (x) { x.classList.remove("activo"); });
        b.classList.add("activo");
        if (iCarpeta && (!iCarpeta.value || iCarpeta.value === CARPETA_DE_TIPO[anterior])) iCarpeta.value = CARPETA_DE_TIPO[t.id];
        actualizarVisibilidad();
        actualizarCalculo();
      });
      b.setAttribute("aria-pressed", estado.tipo === t.id ? "true" : "false");
      chips.appendChild(b);
    });
    gTipo.appendChild(chips);
    c.appendChild(gTipo);

    // --- título
    var gTit = el("label", "lpe-campo"); gTit.appendChild(el("span", null, modo === "dia" ? "Qué toca (título)" : "Título que se verá en el calendario"));
    var iTit = el("input", "lpe-input lpe-titulo"); iTit.value = estado.titulo; iTit.placeholder = "Ej. 6×1000 umbral";
    gTit.appendChild(iTit); c.appendChild(gTit);

    // --- pasos
    var gPasos = el("div", "lpe-campo");
    var cabP = el("div", "lpe-cab-pasos");
    cabP.appendChild(el("span", null, "Entreno estructurado"));
    var umbralTxt = el("button", "lpe-link lpe-umbral"); umbralTxt.type = "button";
    function pintarUmbral() { umbralTxt.textContent = "Cálculos con ritmo umbral " + txtRitmo(ritmoUmbral()) + "/km · cambiar"; }
    pintarUmbral();
    umbralTxt.addEventListener("click", function () { editarUmbral(function () { pintarUmbral(); edPasos.repintar(); actualizarCalculo(); }); });
    cabP.appendChild(umbralTxt);
    gPasos.appendChild(cabP);
    var edPasos = crearEditorPasos(estado, function () { actualizarCalculo(); });
    gPasos.appendChild(edPasos.nodo);
    var perfilSesion = el("div", "lpe-perfil-caja");
    gPasos.appendChild(perfilSesion);
    c.appendChild(gPasos);

    // --- ejercicios (solo fuerza)
    var gEj = el("div", "lpe-campo");
    var edEj = null;
    if (F()) {
      gEj.appendChild(el("span", null, "Ejercicios"));
      edEj = F().crearEditorEjercicios(estado.ejercicios, function () {});
      gEj.appendChild(edEj.nodo);
      c.appendChild(gEj);
    }
    function esFuerza() { return estado.tipo === "fuerza" && !!F(); }
    function actualizarVisibilidad() {
      gPasos.hidden = esFuerza();
      gEj.hidden = !esFuerza();
    }
    actualizarVisibilidad();

    // --- números
    var gNum = el("div", "lpe-campo");
    var cabN = el("span", null, "Previsto");
    gNum.appendChild(cabN);
    var filaN = el("div", "lpe-nums");
    function campoNum(etq, valor) {
      var g = el("label", "lpe-numcampo"); g.appendChild(el("span", null, etq));
      var i = el("input", "lpe-input lpe-num"); i.type = "text"; i.inputMode = "decimal"; i.value = valor === "" || valor == null ? "" : String(valor).replace(".", ",");
      g.appendChild(i); filaN.appendChild(g); return i;
    }
    var iKm = campoNum("Km", estado.km_plan), iMin = campoNum("Minutos", estado.min_plan), iTss = campoNum("TSS", estado.tss_plan);
    gNum.appendChild(filaN);
    var notaNum = el("p", "lpe-nota");
    gNum.appendChild(notaNum);
    c.appendChild(gNum);

    // --- notas
    var gTxt = el("label", "lpe-campo"); gTxt.appendChild(el("span", null, "Detalle / notas"));
    var tTxt = el("textarea", "lpe-input lpe-area"); tTxt.rows = 4; tTxt.value = estado.plan_texto;
    tTxt.placeholder = "Indicaciones, terreno, sensaciones esperadas…";
    gTxt.appendChild(tTxt); c.appendChild(gTxt);

    function actualizarCalculo() {
      var hay = estado.pasos.length > 0 && !esFuerza();
      [iKm, iMin, iTss].forEach(function (i) { i.readOnly = hay; i.classList.toggle("auto", hay); });
      if (hay) {
        var r = calcular(estado.pasos, estado.tipo);
        iKm.value = r.km ? fmtKm(r.km) : (SIN_DISTANCIA[estado.tipo] ? "" : "0");
        iMin.value = String(r.min);
        iTss.value = String(r.tss);
        notaNum.textContent = "Calculado a partir de los pasos: " + resumenPasos(estado.pasos);
        perfilSesion.innerHTML = graficaPasos(estado.pasos, estado.tipo);
      } else if (esFuerza()) {
        notaNum.textContent = "Fuerza: pon a mano la duración y el TSS aproximados (una sesión completa suele ser 50-60' y 30-45 TSS).";
        perfilSesion.innerHTML = "";
      } else {
        notaNum.textContent = "Sin pasos: escribe los números a mano (opcional).";
        perfilSesion.innerHTML = "";
      }
    }
    actualizarCalculo();

    function recoger() {
      var hay = estado.pasos.length > 0 && !esFuerza();
      var ejs = esFuerza() && edEj ? edEj.valor() : null;
      var r = hay ? calcular(estado.pasos, estado.tipo) : null;
      var plan = {
        tipo: estado.tipo,
        titulo: iTit.value.trim(),
        plan_texto: tTxt.value.trim(),
        pasos: hay ? copia(estado.pasos) : null,
        resumen_pasos: hay ? resumenPasos(estado.pasos) : null,
        km_plan: hay ? (r.km || null) : (num(iKm.value) || null),
        min_plan: hay ? (r.min || null) : (Math.round(num(iMin.value)) || null),
        tss_plan: hay ? (r.tss || null) : (Math.round(num(iTss.value)) || null),
        ejercicios: ejs && ejs.length ? ejs : null
      };
      if (!plan.titulo && modo === "bibl" && iNombre) plan.titulo = iNombre.value.trim();
      if (!plan.titulo && hay) plan.titulo = plan.resumen_pasos.length > 48 ? plan.resumen_pasos.slice(0, 46) + "…" : plan.resumen_pasos;
      if (!plan.titulo && plan.tipo === "descanso") plan.titulo = "Descanso";
      return plan;
    }

    // --- botones
    if (modo === "dia") {
      var bBibl = boton("De la biblioteca", "btn-sec", function () {
        elegirDeBiblioteca(function (s) {
          estado.tipo = s.tipo || estado.tipo;
          chips.querySelectorAll(".lpe-chip").forEach(function (x) { x.classList.toggle("activo", x.classList.contains("t-" + estado.tipo)); });
          iTit.value = s.titulo || s.nombre || "";
          tTxt.value = s.plan_texto || "";
          estado.pasos.length = 0;
          (copia(s.pasos) || []).forEach(function (p) { estado.pasos.push(p); });
          if (edEj) edEj.poner(copia(s.ejercicios) || []);
          iKm.value = s.km_plan ? fmtKm(s.km_plan) : ""; iMin.value = s.min_plan || ""; iTss.value = s.tss_plan || "";
          edPasos.repintar(); actualizarVisibilidad(); actualizarCalculo();
        });
      });
      var bGuardarBibl = boton("Guardar en biblioteca", "btn-sec", function () {
        var plan = recoger();
        if (!plan.titulo && !plan.pasos && !plan.ejercicios) { aviso("Ponle al menos un título, pasos o ejercicios.", true); return; }
        var sesion = Object.assign({}, plan, { nombre: plan.titulo, carpeta: CARPETA_DE_TIPO[plan.tipo] || "Otros" });
        abrirFormulario("bibl", sesion, { nueva: true });
      });
      m.pie.appendChild(bBibl);
      m.pie.appendChild(bGuardarBibl);
      if (tienePlan(datos)) {
        m.pie.appendChild(boton("Vaciar día", "btn-sec peligro", function () {
          confirmar("Se borra el entreno planificado del " + fechaBonita(opciones.fecha) + ". Tus sensaciones se conservan.", "Vaciar").then(function (ok) {
            if (!ok) return;
            vaciarPlanDia(opciones.fecha).then(function () { m.cerrar(); aviso("Día vaciado"); }).catch(function () { aviso("No se pudo vaciar", true); });
          });
        }));
      }
    } else if (!opciones.nueva && opciones.id) {
      m.pie.appendChild(boton("Borrar sesión", "btn-sec peligro", function () {
        confirmar("Se borra «" + (estado.nombre || "la sesión") + "» de la biblioteca. Los días donde ya la pusiste no cambian.", "Borrar").then(function (ok) {
          if (!ok) return;
          db().doc("biblioteca/" + opciones.id).delete().then(function () { m.cerrar(); aviso("Sesión borrada"); });
        });
      }));
    }
    var esp = el("span", "lpe-esp"); m.pie.appendChild(esp);
    m.pie.appendChild(boton("Cancelar", "btn-sec", function () { m.cerrar(); }));
    var bOk = boton(modo === "dia" ? "Guardar día" : "Guardar sesión", "btn-prim", function () {
      var plan = recoger();
      bOk.disabled = true;
      var prom;
      if (plan.ejercicios && F()) F().asegurarCatalogo(plan.ejercicios);
      if (modo === "dia") {
        prom = guardarPlanDia(opciones.fecha, plan).then(function () { aviso("Entreno guardado"); });
      } else {
        var nombre = (iNombre.value || "").trim() || plan.titulo || "Sesión";
        var carpeta = (iCarpeta.value || "").trim() || CARPETA_DE_TIPO[plan.tipo] || "Otros";
        var datosB = { nombre: nombre, carpeta: carpeta, actualizado_en: new Date().toISOString() };
        CAMPOS_PLAN.forEach(function (k) { if (plan[k] != null && plan[k] !== "") datosB[k] = plan[k]; });
        var id = opciones.id || idNuevo();
        prom = db().doc("biblioteca/" + id).set(datosB).then(function () { aviso(opciones.id ? "Sesión guardada" : "Guardada en la biblioteca"); });
      }
      prom.then(function () { m.cerrar(); if (opciones.alGuardar) opciones.alGuardar(); })
        .catch(function (e) { if (window.console) console.error("[LØP editor]", e); aviso("No se pudo guardar. Prueba otra vez.", true); bOk.disabled = false; });
    });
    m.pie.appendChild(bOk);
    setTimeout(function () { try { (iNombre || iTit).focus(); } catch (e) {} }, 60);
    return m;
  }

  function editarUmbral(alAcabar) {
    var m = abrirModal("Ritmo umbral para los cálculos", { peque: true });
    m.cuerpo.appendChild(el("p", "lpe-texto", "Es el ritmo que aguantarías unos 50-60 minutos. Con él la app estima el ritmo de cada zona, los km y el TSS de los entrenos estructurados."));
    var i = el("input", "lpe-input"); i.value = txtRitmo(ritmoUmbral()); i.placeholder = "4:00";
    m.cuerpo.appendChild(i);
    m.pie.appendChild(boton("Cancelar", "btn-sec", function () { m.cerrar(); }));
    m.pie.appendChild(boton("Guardar", "btn-prim", function () {
      var s = segRitmo(i.value);
      if (!s || s < 150 || s > 600) { aviso("Escribe un ritmo como 4:00", true); return; }
      db().doc("perfil/yo").update({ ritmo_umbral: txtRitmo(s) }).then(function () {
        m.cerrar(); aviso("Ritmo umbral guardado");
        setTimeout(function () { if (alAcabar) alAcabar(); }, 400);
      }).catch(function () { aviso("No se pudo guardar", true); });
    }));
  }

  // ------------------------------------------------------------------
  // Acciones de calendario
  // ------------------------------------------------------------------
  function abrirDia(fecha, doc) {
    if (!db()) return;
    var abrir = function (d) { abrirFormulario("dia", d || {}, { fecha: fecha }); };
    if (doc) abrir(doc); else leerDia(fecha).then(abrir).catch(function () { abrir({}); });
  }

  function moverOCopiarDia(origen, destino, mover) {
    if (!destino || destino === origen) return Promise.resolve();
    return Promise.all([leerDia(origen), leerDia(destino)]).then(function (r) {
      var docO = r[0], docD = r[1];
      if (!tienePlan(docO)) { aviso("Ese día no tiene entreno planificado", true); return; }
      var seguir = tienePlan(docD) ? preguntarSobrescribir(1) : Promise.resolve("reemplazar");
      return seguir.then(function (accion) {
        if (accion !== "reemplazar") return;
        return guardarPlanDia(destino, planDe(docO)).then(function () {
          if (mover) return vaciarPlanDia(origen);
        }).then(function () { aviso((mover ? "Movido al " : "Copiado al ") + fechaBonita(destino)); });
      });
    }).catch(function (e) { if (window.console) console.error(e); aviso("No se pudo completar", true); });
  }

  function pedirMover(fecha) {
    pedirFecha("Mover entreno", "¿A qué día pasamos el entreno del " + fechaBonita(fecha) + "?", "Mover", sumarDias(fecha, 1))
      .then(function (f) { if (f) moverOCopiarDia(fecha, f, true); });
  }
  function pedirCopiar(fecha) {
    pedirFecha("Copiar entreno", "¿En qué día pongo una copia del entreno del " + fechaBonita(fecha) + "?", "Copiar", sumarDias(fecha, 7))
      .then(function (f) { if (f) moverOCopiarDia(fecha, f, false); });
  }
  function pedirVaciar(fecha) {
    confirmar("Se borra el entreno planificado del " + fechaBonita(fecha) + ". Tus sensaciones se conservan.", "Vaciar").then(function (ok) {
      if (ok) vaciarPlanDia(fecha).then(function () { aviso("Día vaciado"); });
    });
  }

  function copiarSemana(lunesOrigen) {
    pedirFecha("Copiar semana", "Elige cualquier día de la semana de destino. Se copian los 7 días.", "Copiar semana", sumarDias(lunesOrigen, 7)).then(function (f) {
      if (!f) return;
      var lunesD = lunesDe(f);
      if (lunesD === lunesOrigen) { aviso("Es la misma semana", true); return; }
      var lecturas = [];
      for (var i = 0; i < 7; i++) { lecturas.push(leerDia(sumarDias(lunesOrigen, i))); lecturas.push(leerDia(sumarDias(lunesD, i))); }
      Promise.all(lecturas).then(function (r) {
        var pares = [], ocupados = 0;
        for (var i = 0; i < 7; i++) {
          var o = r[i * 2], d = r[i * 2 + 1];
          if (!tienePlan(o)) continue;
          if (tienePlan(d)) ocupados++;
          pares.push({ destino: sumarDias(lunesD, i), plan: planDe(o), ocupado: tienePlan(d) });
        }
        if (!pares.length) { aviso("Esa semana no tiene entrenos planificados", true); return; }
        var seguir = ocupados ? preguntarSobrescribir(ocupados) : Promise.resolve("reemplazar");
        seguir.then(function (accion) {
          if (!accion) return;
          var lista = pares.filter(function (p) { return accion === "reemplazar" || !p.ocupado; });
          return lista.reduce(function (pr, p) { return pr.then(function () { return guardarPlanDia(p.destino, p.plan); }); }, Promise.resolve())
            .then(function () { aviso(lista.length + " días copiados a la semana del " + fechaBonita(lunesD)); });
        });
      }).catch(function () { aviso("No se pudo copiar la semana", true); });
    });
  }

  function ponerSesionEnDia(sesion, fecha) {
    return leerDia(fecha).then(function (doc) {
      var seguir = tienePlan(doc) ? preguntarSobrescribir(1) : Promise.resolve("reemplazar");
      return seguir.then(function (accion) {
        if (accion !== "reemplazar") return;
        return guardarPlanDia(fecha, planDe(sesion)).then(function () { aviso("«" + (sesion.nombre || sesion.titulo) + "» puesto el " + fechaBonita(fecha)); });
      });
    }).catch(function () { aviso("No se pudo poner en el día", true); });
  }

  // botones de una fila de día
  function accionesDia(fecha, doc) {
    var caja = el("div", "lpe-acc-dia");
    caja.appendChild(boton(tienePlan(doc) ? "Editar" : "Planificar", "lpe-accion", function (e) { e.stopPropagation(); abrirDia(fecha); }));
    if (doc && doc.ejercicios && doc.ejercicios.length && F()) {
      caja.appendChild(boton("Pesos", "lpe-accion lpe-accion-fuerza", function (e) { e.stopPropagation(); F().abrirRegistro(fecha, doc); }));
    }
    if (tienePlan(doc)) {
      caja.appendChild(boton("Mover", "lpe-accion", function (e) { e.stopPropagation(); pedirMover(fecha); }));
      caja.appendChild(boton("Copiar", "lpe-accion", function (e) { e.stopPropagation(); pedirCopiar(fecha); }));
      caja.appendChild(boton("Vaciar", "lpe-accion peligro", function (e) { e.stopPropagation(); pedirVaciar(fecha); }));
    }
    return caja;
  }

  // arrastrar y soltar (ordenador)
  var arrastrando = null; // {tipo:"dia", fecha} | {tipo:"sesion", id}
  function esTactil() { return window.matchMedia && window.matchMedia("(pointer: coarse)").matches; }
  function hacerArrastrableDia(nodo, fecha, doc) {
    if (esTactil() || !tienePlan(doc)) return;
    nodo.draggable = true;
    nodo.addEventListener("dragstart", function (e) {
      arrastrando = { tipo: "dia", fecha: fecha };
      try { e.dataTransfer.setData("text/plain", "dia:" + fecha); e.dataTransfer.effectAllowed = "copyMove"; } catch (x) {}
      nodo.classList.add("lpe-arrastrando");
    });
    nodo.addEventListener("dragend", function () { nodo.classList.remove("lpe-arrastrando"); arrastrando = null; });
  }
  function hacerDestino(nodo, fecha) {
    if (esTactil()) return;
    nodo.addEventListener("dragover", function (e) {
      if (!arrastrando) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = arrastrando.tipo === "sesion" || e.ctrlKey || e.altKey ? "copy" : "move"; } catch (x) {}
      nodo.classList.add("lpe-destino");
    });
    nodo.addEventListener("dragleave", function () { nodo.classList.remove("lpe-destino"); });
    nodo.addEventListener("drop", function (e) {
      e.preventDefault();
      nodo.classList.remove("lpe-destino");
      var a = arrastrando; arrastrando = null;
      if (!a) return;
      if (a.tipo === "dia") moverOCopiarDia(a.fecha, fecha, !(e.ctrlKey || e.altKey || e.metaKey));
      else if (a.tipo === "sesion") {
        var s = biblioteca.filter(function (x) { return x.id === a.id; })[0];
        if (s) ponerSesionEnDia(s, fecha);
      }
    });
  }

  // ------------------------------------------------------------------
  // Biblioteca
  // ------------------------------------------------------------------
  var oyentesBibl = [];
  function suscribirBiblioteca() {
    if (!db() || bibliotecaCargada === "suscrita") return;
    bibliotecaCargada = "suscrita";
    db().collection("biblioteca").onSnapshot(function (snap) {
      biblioteca = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      biblioteca.sort(function (a, b) { return String(a.nombre || "").localeCompare(String(b.nombre || ""), "es"); });
      oyentesBibl.forEach(function (f) { try { f(); } catch (e) {} });
    }, function () {});
  }
  function carpetasExistentes() {
    var vistas = {}, res = [];
    ORDEN_CARPETAS.concat(biblioteca.map(function (s) { return s.carpeta || "Otros"; })).forEach(function (c) {
      if (!vistas[c]) { vistas[c] = true; res.push(c); }
    });
    return res;
  }
  function agrupar(lista) {
    var grupos = {};
    lista.forEach(function (s) { var c = s.carpeta || "Otros"; (grupos[c] = grupos[c] || []).push(s); });
    return carpetasExistentes().filter(function (c) { return grupos[c]; }).map(function (c) { return { carpeta: c, sesiones: grupos[c] }; });
  }
  function numsSesion(s) {
    var p = [];
    if (s.km_plan) p.push(fmtKm(s.km_plan) + " km");
    if (s.min_plan) p.push(s.min_plan + "'");
    if (s.tss_plan) p.push("TSS " + s.tss_plan);
    return p.join(" · ");
  }

  function tarjetaSesion(s, compacta) {
    var t = el("div", "lpe-sesion" + (compacta ? " compacta" : ""));
    t.dataset.id = s.id;
    var cab = el("div", "lpe-sesion-cab");
    var chip = el("span", "chip-tipo t-" + (s.tipo || "rodaje"), TIPO_TXT[s.tipo] || s.tipo || "");
    cab.appendChild(chip);
    cab.appendChild(el("strong", null, s.nombre || s.titulo || "Sesión"));
    t.appendChild(cab);
    var res = s.resumen_pasos || (s.ejercicios && F() ? F().resumenCorto(s.ejercicios) : "") || s.plan_texto || "";
    if (res) t.appendChild(el("p", "lpe-sesion-res", res.length > 160 ? res.slice(0, 158) + "…" : res));
    if (s.pasos && s.pasos.length) { var g = el("div", "lpe-sesion-graf"); g.innerHTML = graficaPasos(s.pasos, s.tipo, { alto: 34 }); t.appendChild(g); }
    var n = numsSesion(s);
    if (n) t.appendChild(el("div", "lpe-sesion-num mono", n));
    var acc = el("div", "lpe-sesion-acc");
    acc.appendChild(boton("Poner en un día", "lpe-accion", function () {
      pedirFecha("Poner «" + (s.nombre || "sesión") + "»", "Elige el día del calendario.", "Poner", hoyISO()).then(function (f) { if (f) ponerSesionEnDia(s, f); });
    }));
    if (!compacta) {
      acc.appendChild(boton("Editar", "lpe-accion", function () { abrirFormulario("bibl", s, { id: s.id }); }));
      acc.appendChild(boton("Duplicar", "lpe-accion", function () {
        var c = copia(s); delete c.id; c.nombre = (s.nombre || "Sesión") + " (copia)"; c.actualizado_en = new Date().toISOString();
        db().doc("biblioteca/" + idNuevo()).set(c).then(function () { aviso("Sesión duplicada"); });
      }));
    }
    t.appendChild(acc);
    if (!esTactil()) {
      t.draggable = true;
      t.title = "Arrástrala a un día de la Programación";
      t.addEventListener("dragstart", function (e) {
        arrastrando = { tipo: "sesion", id: s.id };
        try { e.dataTransfer.setData("text/plain", "sesion:" + s.id); e.dataTransfer.effectAllowed = "copy"; } catch (x) {}
      });
      t.addEventListener("dragend", function () { arrastrando = null; });
    }
    return t;
  }

  var filtroBibl = "";
  var subBibl = "sesiones";
  function renderBiblioteca() {
    var cont = document.getElementById("vista-bibl");
    if (!cont || !vistaBiblVisible) return;
    cont.innerHTML = "";
    var sec = el("section");
    var cab = el("div", "seccion-titulo");
    cab.appendChild(el("h2", null, "Biblioteca de entrenos"));
    var bNueva = boton("+ Nueva sesión", "btn-prim", function () { abrirFormulario("bibl", { tipo: "calidad" }, { nueva: true }); });
    cab.appendChild(bNueva);
    sec.appendChild(cab);
    if (window.LOP_FUERZA) {
      var sub = el("div", "lpe-subtabs");
      [["sesiones", "Sesiones"], ["ejercicios", "Ejercicios de fuerza"]].forEach(function (t) {
        var b = boton(t[1], subBibl === t[0] ? "activo" : "", function () { subBibl = t[0]; renderBiblioteca(); });
        sub.appendChild(b);
      });
      sec.appendChild(sub);
      if (subBibl === "ejercicios") {
        bNueva.hidden = true;
        var contEj = el("div");
        sec.appendChild(contEj);
        cont.appendChild(sec);
        window.LOP_FUERZA.renderCatalogo(contEj);
        return;
      }
    }
    sec.appendChild(el("p", "prog-sub", "Tus sesiones tipo, guardadas por carpetas. Ponlas en un día con «Poner en un día» o, en el ordenador, arrastrándolas desde el panel de biblioteca de la Programación."));
    var buscar = el("input", "lpe-input lpe-buscar"); buscar.type = "search"; buscar.placeholder = "Buscar sesión…"; buscar.value = filtroBibl;
    buscar.setAttribute("aria-label", "Buscar sesión");
    buscar.addEventListener("input", function () { filtroBibl = buscar.value; pintarLista(); });
    sec.appendChild(buscar);
    var lista = el("div", "lpe-bibl");
    sec.appendChild(lista);
    cont.appendChild(sec);
    function pintarLista() {
      lista.innerHTML = "";
      if (bibliotecaCargada !== "suscrita") { lista.appendChild(el("p", "feedback-vacio", "Cargando…")); return; }
      var f = filtroBibl.trim().toLowerCase();
      var filtradas = biblioteca.filter(function (s) {
        if (!f) return true;
        return [s.nombre, s.titulo, s.resumen_pasos, s.plan_texto, s.carpeta].join(" ").toLowerCase().indexOf(f) >= 0;
      });
      if (!biblioteca.length) {
        var v = el("div", "lpe-bibl-vacia");
        v.appendChild(el("p", null, "Todavía no tienes sesiones guardadas."));
        v.appendChild(el("p", "lpe-nota", "Crea una con «+ Nueva sesión» o, desde cualquier día, pulsa «Editar» → «Guardar en biblioteca»."));
        v.appendChild(boton("Crear sesiones de ejemplo", "btn-sec", crearEjemplos));
        lista.appendChild(v);
        return;
      }
      if (!filtradas.length) { lista.appendChild(el("p", "feedback-vacio", "Nada coincide con «" + filtroBibl + "».")); return; }
      agrupar(filtradas).forEach(function (g) {
        var det = el("details", "lpe-carpeta"); det.open = true;
        var sum = el("summary");
        sum.appendChild(el("span", "lpe-carpeta-nom", g.carpeta));
        sum.appendChild(el("span", "lpe-carpeta-n", String(g.sesiones.length)));
        det.appendChild(sum);
        var grid = el("div", "lpe-sesiones");
        g.sesiones.forEach(function (s) { grid.appendChild(tarjetaSesion(s, false)); });
        det.appendChild(grid);
        lista.appendChild(det);
      });
    }
    pintarLista();
  }
  oyentesBibl.push(function () { if (subBibl === "sesiones") renderBiblioteca(); });

  function crearEjemplos() {
    var Z = function (fase, segs, z) { return { t: "paso", fase: fase, dur: { m: "tiempo", v: segs }, obj: { m: "zona", z: z } }; };
    var D = function (fase, m, z) { return { t: "paso", fase: fase, dur: { m: "dist", v: m }, obj: { m: "zona", z: z } }; };
    var ej = [
      { nombre: "Rodaje suave 45'", carpeta: "Rodajes", tipo: "rodaje", titulo: "Rodaje suave 45'", plan_texto: "Z1 en llano, conversación fácil.", pasos: [Z("activo", 2700, "Z1")] },
      { nombre: "Series 6×1000 umbral", carpeta: "Series y calidad", tipo: "calidad", titulo: "6×1000 umbral", plan_texto: "Apunta ritmo y FC media de cada serie.", pasos: [Z("calentamiento", 1200, "Z1"), { t: "rep", n: 6, pasos: [D("activo", 1000, "Z4"), Z("recuperacion", 60, "Z1")] }, Z("vuelta", 600, "Z1")] },
      { nombre: "Series 10×400 VO2", carpeta: "Series y calidad", tipo: "calidad", titulo: "10×400", plan_texto: "", pasos: [Z("calentamiento", 1200, "Z1"), { t: "rep", n: 10, pasos: [D("activo", 400, "Z5"), Z("pausa", 75, "Z1")] }, Z("vuelta", 600, "Z1")] },
      { nombre: "Tirada larga progresiva 1h30", carpeta: "Tiradas largas", tipo: "tirada", titulo: "Tirada larga progresiva", plan_texto: "Los últimos 20' a ritmo de media si las piernas responden.", pasos: [Z("activo", 3000, "Z1"), Z("activo", 1200, "Z2"), Z("activo", 1200, "Z3")] },
      { nombre: "Fuerza A (45')", carpeta: "Fuerza", tipo: "fuerza", titulo: "Fuerza A", plan_texto: "Movilidad, core (plancha, pallof, dead bug), glúteo medio, gemelo/sóleo. RPE 5-6.", pasos: [Z("activo", 2700, "Z2")] }
    ];
    ej.reduce(function (pr, s) {
      var c = calcular(s.pasos, s.tipo);
      s.km_plan = c.km || null; s.min_plan = c.min; s.tss_plan = c.tss; s.resumen_pasos = resumenPasos(s.pasos);
      if (!s.km_plan) delete s.km_plan;
      s.actualizado_en = new Date().toISOString();
      return pr.then(function () { return db().doc("biblioteca/" + idNuevo()).set(s); });
    }, Promise.resolve()).then(function () { aviso("5 sesiones de ejemplo creadas"); });
  }

  function elegirDeBiblioteca(alElegir) {
    var m = abrirModal("Elegir de la biblioteca");
    var buscar = el("input", "lpe-input lpe-buscar"); buscar.type = "search"; buscar.placeholder = "Buscar…";
    m.cuerpo.appendChild(buscar);
    var lista = el("div", "lpe-elegir");
    m.cuerpo.appendChild(lista);
    function pintar() {
      lista.innerHTML = "";
      var f = buscar.value.trim().toLowerCase();
      var fil = biblioteca.filter(function (s) { return !f || [s.nombre, s.titulo, s.resumen_pasos, s.carpeta].join(" ").toLowerCase().indexOf(f) >= 0; });
      if (!biblioteca.length) { lista.appendChild(el("p", "feedback-vacio", "La biblioteca está vacía. Créala desde la pestaña Biblioteca.")); return; }
      agrupar(fil).forEach(function (g) {
        lista.appendChild(el("div", "lpe-elegir-carpeta", g.carpeta));
        g.sesiones.forEach(function (s) {
          var b = el("button", "lpe-elegir-item"); b.type = "button";
          var chip = el("span", "chip-tipo t-" + (s.tipo || "rodaje"), TIPO_TXT[s.tipo] || "");
          b.appendChild(chip);
          var txt = el("span", "lpe-elegir-txt");
          txt.appendChild(el("strong", null, s.nombre || s.titulo));
          var sub = [s.resumen_pasos, numsSesion(s)].filter(Boolean).join(" · ");
          if (sub) txt.appendChild(el("small", null, sub));
          b.appendChild(txt);
          b.addEventListener("click", function () { m.cerrar(); alElegir(s); });
          lista.appendChild(b);
        });
      });
    }
    buscar.addEventListener("input", pintar);
    pintar();
    m.pie.appendChild(boton("Cancelar", "btn-sec", function () { m.cerrar(); }));
  }

  // panel lateral de biblioteca dentro de la Programación (para arrastrar)
  var panelAbierto = false;
  function togglePanel() {
    panelAbierto = !panelAbierto;
    pintarPanel();
  }
  function pintarPanel() {
    var p = document.getElementById("lpe-panel");
    if (!panelAbierto) { if (p) p.parentNode.removeChild(p); document.body.classList.remove("lpe-con-panel"); return; }
    if (!p) {
      p = el("aside", "lpe-panel"); p.id = "lpe-panel";
      document.body.appendChild(p);
    }
    document.body.classList.add("lpe-con-panel");
    p.innerHTML = "";
    var cab = el("div", "lpe-panel-cab");
    cab.appendChild(el("strong", null, "Biblioteca"));
    cab.appendChild(boton("×", "lpe-cerrar", function () { panelAbierto = false; pintarPanel(); }));
    p.appendChild(cab);
    p.appendChild(el("p", "lpe-nota", esTactil() ? "Pulsa «Poner en un día» en la sesión que quieras." : "Arrastra una sesión a un día de la lista. Para mover un día, arrástralo a otro; con Ctrl pulsado se copia."));
    if (!biblioteca.length) { p.appendChild(el("p", "feedback-vacio", "Vacía. Crea sesiones en la pestaña Biblioteca.")); return; }
    agrupar(biblioteca).forEach(function (g) {
      p.appendChild(el("div", "lpe-elegir-carpeta", g.carpeta));
      g.sesiones.forEach(function (s) { p.appendChild(tarjetaSesion(s, true)); });
    });
  }
  oyentesBibl.push(function () { if (panelAbierto) pintarPanel(); });

  // ------------------------------------------------------------------
  // Editor del bloque (fases, carreras y estructura)
  // ------------------------------------------------------------------
  function abrirBloque(nuevo) {
    var p = (ctx.getPerfil && ctx.getPerfil()) || {};
    var bl = nuevo ? null : p.bloque;
    var proxLunes = sumarDias(lunesDe(hoyISO()), 7);
    var est = {
      titulo: bl ? bl.titulo || "" : "",
      resumen: bl ? bl.resumen || "" : "",
      inicio: bl && bl.inicio ? lunesDe(bl.inicio) : proxLunes,
      fases: bl && bl.fases ? copia(bl.fases) : [{ nombre: "Base", semanas: 4 }, { nombre: "Específico", semanas: 6 }, { nombre: "Afinar", semanas: 1 }],
      estructura: bl && bl.estructura && bl.estructura.length === 7 ? copia(bl.estructura) : DIAS_CORTO.map(function (d) { return { dia: d, que: "" }; }),
      objetivos: nuevo ? [] : copia(p.objetivos || [])
    };
    var m = abrirModal(nuevo ? "Nuevo bloque" : "Editar bloque");
    var c = m.cuerpo;
    if (nuevo && p.bloque && p.bloque.inicio) {
      c.appendChild(el("p", "lpe-aviso-caja", "El bloque actual («" + (p.bloque.titulo || "sin título") + "») se guarda en tu historial y los días ya planificados no se borran. El nuevo pasa a ser el que ves en Inicio y Programación."));
    }
    var f1 = el("div", "lpe-fila2");
    var gT = el("label", "lpe-campo"); gT.appendChild(el("span", null, "Nombre del bloque"));
    var iT = el("input", "lpe-input"); iT.value = est.titulo; iT.placeholder = "Ej. Bloque TDL 2027"; gT.appendChild(iT);
    var gI = el("label", "lpe-campo"); gI.appendChild(el("span", null, "Empieza (lunes)"));
    var iI = el("input", "lpe-input"); iI.type = "date"; iI.value = est.inicio; gI.appendChild(iI);
    f1.appendChild(gT); f1.appendChild(gI); c.appendChild(f1);
    var gR = el("label", "lpe-campo"); gR.appendChild(el("span", null, "Resumen"));
    var tR = el("textarea", "lpe-input lpe-area"); tR.rows = 2; tR.value = est.resumen; tR.placeholder = "Qué buscamos en este bloque…"; gR.appendChild(tR); c.appendChild(gR);

    // fases
    var gF = el("div", "lpe-campo");
    var cabF = el("div", "lpe-cab-pasos"); cabF.appendChild(el("span", null, "Fases"));
    var totTxt = el("span", "lpe-nota"); cabF.appendChild(totTxt);
    gF.appendChild(cabF);
    var listaF = el("div", "lpe-fases"); gF.appendChild(listaF);
    c.appendChild(gF);
    function pintarFases() {
      listaF.innerHTML = "";
      var acc = 0;
      est.fases.forEach(function (f, i) {
        var fila = el("div", "lpe-fase");
        var iN = el("input", "lpe-input"); iN.value = f.nombre || ""; iN.placeholder = "Nombre de la fase"; iN.setAttribute("aria-label", "Nombre de la fase");
        iN.addEventListener("input", function () { f.nombre = iN.value; });
        var iS = el("input", "lpe-input lpe-num"); iS.type = "number"; iS.min = "1"; iS.max = "52"; iS.value = String(f.semanas || 1); iS.setAttribute("aria-label", "Semanas");
        iS.addEventListener("input", function () { f.semanas = Math.max(1, Math.min(52, parseInt(iS.value, 10) || 1)); actualizarTot(); });
        var rango = el("span", "lpe-nota mono", "S" + (acc + 1) + (f.semanas > 1 ? "-" + (acc + f.semanas) : ""));
        acc += f.semanas || 1;
        var accs = el("div", "lpe-paso-acc");
        var bU = boton("↑", "lpe-mini", function () { if (i > 0) { var t = est.fases[i - 1]; est.fases[i - 1] = f; est.fases[i] = t; pintarFases(); } }); bU.disabled = i === 0;
        var bD = boton("↓", "lpe-mini", function () { if (i < est.fases.length - 1) { var t = est.fases[i + 1]; est.fases[i + 1] = f; est.fases[i] = t; pintarFases(); } }); bD.disabled = i === est.fases.length - 1;
        var bX = boton("✕", "lpe-mini peligro", function () { est.fases.splice(i, 1); pintarFases(); }); bX.disabled = est.fases.length === 1;
        accs.appendChild(bU); accs.appendChild(bD); accs.appendChild(bX);
        fila.appendChild(iN); fila.appendChild(iS); fila.appendChild(el("span", "lpe-unidad", "sem.")); fila.appendChild(rango); fila.appendChild(accs);
        listaF.appendChild(fila);
      });
      listaF.appendChild(boton("+ Fase", "lpe-link", function () { est.fases.push({ nombre: "", semanas: 2 }); pintarFases(); }));
      actualizarTot();
    }
    function actualizarTot() {
      var tot = est.fases.reduce(function (a, f) { return a + (f.semanas || 0); }, 0);
      var ini = lunesDe(iI.value || est.inicio);
      var fin = sumarDias(ini, tot * 7 - 1);
      totTxt.textContent = tot + " semanas · " + fechaBonita(ini) + " → " + fechaBonita(fin) + " " + parseISO(fin).getFullYear();
    }
    iI.addEventListener("change", actualizarTot);
    pintarFases();

    // carreras objetivo
    var gC = el("div", "lpe-campo");
    gC.appendChild(el("span", null, "Carreras objetivo"));
    var listaC = el("div", "lpe-carreras"); gC.appendChild(listaC);
    c.appendChild(gC);
    function pintarCarreras() {
      listaC.innerHTML = "";
      est.objetivos.forEach(function (o, i) {
        var caja = el("div", "lpe-carrera");
        function campo(etq, clave, ph, tipo) {
          var g = el("label", "lpe-campo peque"); g.appendChild(el("span", null, etq));
          var inp = el("input", "lpe-input"); if (tipo) inp.type = tipo; inp.value = o[clave] || ""; inp.placeholder = ph || "";
          inp.addEventListener("input", function () { o[clave] = inp.value; });
          g.appendChild(inp); caja.appendChild(g);
        }
        campo("Nombre", "nombre", "Ej. TDL Vall d'Aran");
        campo("Fecha", "fecha", "", "date");
        campo("Distancia", "distancia", "Ej. 10K, 21K, 55K");
        campo("Lugar", "lugar", "");
        campo("Objetivo", "objetivo", "Ej. 37:45-38:15");
        campo("Ritmo", "ritmo", "Ej. 3:46-3:50/km");
        campo("Referencia", "referencia", "Ej. Bombers 2025: 38:47");
        var bX = boton("Quitar carrera", "lpe-link peligro", function () { est.objetivos.splice(i, 1); pintarCarreras(); });
        caja.appendChild(bX);
        listaC.appendChild(caja);
      });
      listaC.appendChild(boton("+ Carrera objetivo", "lpe-link", function () { est.objetivos.push({ nombre: "", fecha: "", distancia: "" }); pintarCarreras(); }));
    }
    pintarCarreras();

    // estructura semanal
    var gE = el("div", "lpe-campo");
    gE.appendChild(el("span", null, "Semana tipo (se ve en Inicio)"));
    var gridE = el("div", "lpe-estructura");
    est.estructura.forEach(function (d, i) {
      var g = el("label", "lpe-campo peque"); g.appendChild(el("span", null, DIAS_CORTO[i]));
      var inp = el("input", "lpe-input"); inp.value = d.que || ""; inp.placeholder = i === 0 ? "Descanso" : "";
      inp.addEventListener("input", function () { d.que = inp.value; d.dia = DIAS_CORTO[i]; });
      g.appendChild(inp); gridE.appendChild(g);
    });
    gE.appendChild(gridE); c.appendChild(gE);

    m.pie.appendChild(el("span", "lpe-esp"));
    m.pie.appendChild(boton("Cancelar", "btn-sec", function () { m.cerrar(); }));
    var bOk = boton(nuevo ? "Crear bloque" : "Guardar bloque", "btn-prim", function () {
      var tot = est.fases.reduce(function (a, f) { return a + (f.semanas || 0); }, 0);
      if (!iI.value) { aviso("Pon la fecha de inicio", true); return; }
      if (!tot) { aviso("Añade al menos una fase", true); return; }
      var ini = lunesDe(iI.value);
      var bloque = {
        titulo: iT.value.trim() || "Bloque",
        resumen: tR.value.trim(),
        inicio: ini,
        fin: sumarDias(ini, tot * 7 - 1),
        fases: est.fases.map(function (f) { return { nombre: (f.nombre || "").trim() || "Fase", semanas: f.semanas || 1 }; }),
        estructura: est.estructura.some(function (d) { return d.que && d.que.trim(); }) ? est.estructura.map(function (d, i) { return { dia: DIAS_CORTO[i], que: (d.que || "").trim() }; }) : []
      };
      var objetivos = est.objetivos.filter(function (o) { return o.nombre && o.fecha; }).map(function (o) {
        var r = {}; Object.keys(o).forEach(function (k) { if (o[k] != null && String(o[k]).trim() !== "") r[k] = String(o[k]).trim(); }); return r;
      }).sort(function (a, b) { return a.fecha < b.fecha ? -1 : 1; });
      bOk.disabled = true;
      db().doc("perfil/yo").get().then(function (snap) {
        var actual = Object.assign({}, snap.exists ? snap.data() : {});
        if (nuevo && actual.bloque && actual.bloque.inicio) {
          var hist = (actual.bloques_anteriores || []).slice();
          hist.push({ bloque: copia(actual.bloque), objetivos: copia(actual.objetivos || []), guardado_en: new Date().toISOString() });
          actual.bloques_anteriores = hist;
        }
        actual.bloque = bloque;
        actual.objetivos = objetivos;
        return db().doc("perfil/yo").set(actual);
      }).then(function () {
        m.cerrar(); aviso(nuevo ? "Bloque creado" : "Bloque guardado");
      }).catch(function (e) { if (window.console) console.error(e); aviso("No se pudo guardar el bloque", true); bOk.disabled = false; });
    });
    m.pie.appendChild(bOk);
  }

  // ------------------------------------------------------------------
  // Estilos
  // ------------------------------------------------------------------
  var css = [
    ".lpe-sin-scroll{overflow:hidden}",
    ".lpe-fondo{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:50;display:flex;align-items:flex-start;justify-content:center;padding:24px 12px;overflow-y:auto}",
    ".lpe-modal{background:var(--surface);border:1px solid var(--border);border-radius:16px;width:100%;max-width:760px;box-shadow:var(--shadow);display:flex;flex-direction:column;margin:auto 0}",
    ".lpe-modal.peque{max-width:420px}",
    ".lpe-cab{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px;border-bottom:1px solid var(--border)}",
    ".lpe-cab h3{font-size:16px;font-weight:700}",
    ".lpe-cerrar{background:none;border:none;color:var(--text-secondary);font-size:24px;line-height:1;cursor:pointer;padding:2px 8px;border-radius:8px}",
    ".lpe-cerrar:hover{color:var(--text-primary);background:var(--surface-2)}",
    ".lpe-cuerpo{padding:14px 16px;display:flex;flex-direction:column;gap:14px}",
    ".lpe-pie{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 16px;border-top:1px solid var(--border);position:sticky;bottom:0;background:var(--surface);border-radius:0 0 16px 16px}",
    ".lpe-pie .btn-sec,.lpe-pie .btn-prim{padding:8px 14px;font-size:13px}",
    ".lpe-esp{flex:1}",
    ".btn-sec.peligro,.lpe-accion.peligro,.lpe-link.peligro{color:var(--critical)}",
    ".lpe-texto{margin:0;font-size:14px;line-height:1.5;color:var(--text-secondary)}",
    ".lpe-campo{display:flex;flex-direction:column;gap:6px;min-width:0}",
    ".lpe-campo>span{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:600}",
    ".lpe-campo.peque>span{font-size:10px}",
    ".lpe-fila2{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:10px}",
    ".lpe-input{width:100%;font:inherit;font-size:14px;padding:7px 9px;border-radius:9px;border:1px solid var(--border);background:var(--bg);color:var(--text-primary);min-width:0}",
    ".lpe-input:focus{outline:none;border-color:var(--accent-2)}",
    ".lpe-input.auto{color:var(--accent-2);border-style:dashed}",
    ".lpe-titulo{font-weight:700;color:var(--accent)}",
    ".lpe-area{resize:vertical;line-height:1.45}",
    ".lpe-num{font-family:'IBM Plex Mono',monospace;font-variant-numeric:tabular-nums}",
    ".lpe-sel{font:inherit;font-size:13px;padding:6px 6px;border-radius:9px;border:1px solid var(--border);background:var(--bg);color:var(--text-primary);min-width:0}",
    ".lpe-chips{display:flex;flex-wrap:wrap;gap:6px}",
    ".lpe-chip{cursor:pointer;font:inherit;font-size:12px;font-weight:600;padding:5px 11px;opacity:.55}",
    ".lpe-chip.activo{opacity:1;outline:2px solid var(--text-primary);outline-offset:1px}",
    ".lpe-chip.t-descanso,.lpe-chip.t-monte{background:var(--surface-2)}",
    ".chip-tipo.t-piscina{background:rgba(64,200,224,.14);color:var(--piscina,#5fd3e6)}",
    ".chip-tipo.t-escalada{background:rgba(245,166,35,.14);color:var(--warning)}",
    ".lpe-accion-fuerza{color:var(--accent);border-color:var(--accent)}",
    ".lpe-cab-pasos{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap}",
    ".lpe-cab-pasos>span:first-child{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:600}",
    ".lpe-link{background:none;border:none;color:var(--accent-2);font:inherit;font-size:13px;font-weight:600;cursor:pointer;padding:4px 2px}",
    ".lpe-link:hover{text-decoration:underline}",
    ".lpe-umbral{font-size:12px;font-weight:500}",
    ".lpe-pasos{display:flex;flex-direction:column;gap:6px}",
    ".lpe-paso{display:grid;grid-template-columns:150px 140px minmax(0,1fr) auto;gap:6px;align-items:center;background:var(--bg);border:1px solid var(--border);border-left:3px solid var(--slate);border-radius:10px;padding:6px}",
    ".lpe-paso.fase-activo{border-left-color:var(--accent)}",
    ".lpe-paso.fase-calentamiento,.lpe-paso.fase-vuelta{border-left-color:var(--slate)}",
    ".lpe-paso.fase-recuperacion{border-left-color:var(--accent-2)}",
    ".lpe-paso.fase-pausa{border-left-color:var(--border)}",
    ".lpe-dur{display:flex;gap:4px}",
    ".lpe-dur .lpe-num{width:70px}",
    ".lpe-obj{display:flex;gap:6px;align-items:center;flex-wrap:wrap;min-width:0}",
    ".lpe-ritmo{display:flex;gap:4px;align-items:center;flex-wrap:wrap}",
    ".lpe-ritmo .lpe-num{width:62px}",
    ".lpe-ref{max-width:150px}",
    ".lpe-guion,.lpe-unidad{color:var(--text-muted);font-size:12px}",
    ".lpe-paso-acc{display:flex;gap:3px;justify-content:flex-end}",
    ".lpe-mini{border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);border-radius:7px;width:28px;height:28px;cursor:pointer;font-size:13px;padding:0}",
    ".lpe-mini:hover:not([disabled]){color:var(--text-primary);border-color:var(--text-muted)}",
    ".lpe-mini[disabled]{opacity:.3;cursor:default}",
    ".lpe-mini.peligro:hover:not([disabled]){color:var(--critical);border-color:var(--critical)}",
    ".lpe-rep{border:1px dashed var(--accent);border-radius:12px;padding:8px;display:flex;flex-direction:column;gap:6px;background:var(--accent-soft)}",
    ".lpe-rep-cab{display:flex;align-items:center;gap:8px}",
    ".lpe-rep-cab .lpe-paso-acc{margin-left:auto}",
    ".lpe-rep-txt{font-size:13px;font-weight:700;color:var(--accent)}",
    ".lpe-rep-n{width:60px}",
    ".lpe-add{display:flex;flex-wrap:wrap;gap:4px 14px}",
    ".lpe-vacio{margin:0;color:var(--text-muted);font-size:13px}",
    ".lpe-perfil-caja{margin-top:4px}",
    ".lpe-perfil{display:block;width:100%;height:70px;background:var(--bg);border:1px solid var(--border);border-radius:10px}",
    ".lpe-nums{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}",
    ".lpe-numcampo{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--text-secondary)}",
    ".lpe-nota{margin:0;font-size:12px;color:var(--text-muted);line-height:1.45}",
    ".lpe-aviso-caja{margin:0;font-size:13px;line-height:1.5;padding:10px 12px;border-radius:10px;background:var(--accent-2-soft);color:var(--text-primary);border:1px solid var(--accent-2)}",
    ".lpe-aviso{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--text-primary);color:var(--bg);padding:9px 16px;border-radius:999px;font-size:13px;font-weight:600;z-index:80;box-shadow:var(--shadow);transition:opacity .4s;max-width:calc(100vw - 32px)}",
    ".lpe-aviso.error{background:var(--critical);color:#fff}",
    ".lpe-aviso.fuera{opacity:0}",
    ".lpe-fases{display:flex;flex-direction:column;gap:6px}",
    ".lpe-fase{display:grid;grid-template-columns:minmax(0,1fr) 64px auto 64px auto;gap:6px;align-items:center}",
    ".lpe-carreras{display:flex;flex-direction:column;gap:8px}",
    ".lpe-carrera{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:10px;border:1px solid var(--border);border-radius:12px;background:var(--bg)}",
    ".lpe-carrera .lpe-link{justify-self:start;grid-column:1/-1}",
    ".lpe-estructura{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px}",
    // acciones en filas de día
    ".lpe-acc-dia{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}",
    ".fila-dia>.lpe-acc-dia{grid-column:3/-1;margin-top:-4px}",
    "@media (max-width:640px){.fila-dia>.lpe-acc-dia{grid-column:1/-1;margin-top:0}}",
    ".lpe-accion{border:1px solid var(--border);background:var(--surface-2);color:var(--text-secondary);border-radius:8px;padding:3px 9px;font:inherit;font-size:11.5px;font-weight:600;cursor:pointer}",
    ".lpe-accion:hover{color:var(--text-primary);border-color:var(--text-muted)}",
    ".lpe-arrastrando{opacity:.45}",
    ".lpe-destino{outline:2px dashed var(--accent-2);outline-offset:-2px;background:var(--accent-2-soft)!important}",
    ".fila-dia[draggable=true]{cursor:grab}",
    // cumplimiento
    ".lpe-cumpl{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;margin-top:4px}",
    ".lpe-cumpl::before{content:'';width:9px;height:9px;border-radius:50%;background:currentColor;flex:none}",
    ".lpe-cumpl.ok{color:var(--good)}",
    ".lpe-cumpl.corto{color:var(--warning)}",
    ".lpe-cumpl.no{color:var(--critical)}",
    ".lpe-cumpl.extra{color:var(--text-secondary)}",
    ".fila-dia.c-ok{box-shadow:inset 3px 0 0 var(--good)}",
    ".fila-dia.c-corto{box-shadow:inset 3px 0 0 var(--warning)}",
    ".fila-dia.c-no{box-shadow:inset 3px 0 0 var(--critical)}",
    ".dia-card.c-ok{border-top:3px solid var(--good)}",
    ".dia-card.c-corto{border-top:3px solid var(--warning)}",
    ".dia-card.c-no{border-top:3px solid var(--critical)}",
    ".fd-pasos{font-size:12.5px!important;color:var(--accent-2)!important;font-family:'IBM Plex Mono',monospace;margin-bottom:4px!important}",
    ".fd-graf .lpe-perfil{height:30px;max-width:420px;margin:4px 0}",
    ".sem-cumpl{font-size:11px;font-weight:700;padding:1px 7px;border-radius:999px;margin-left:4px}",
    ".sem-cumpl.ok{background:rgba(52,209,122,.15);color:var(--good)}",
    ".sem-cumpl.corto{background:rgba(245,166,35,.15);color:var(--warning)}",
    ".sem-cumpl.no{background:rgba(255,107,107,.15);color:var(--critical)}",
    ".sem-barra{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;padding:8px 14px;border-bottom:1px solid var(--grid)}",
    ".prog-acciones{display:flex;flex-wrap:wrap;gap:6px}",
    ".dia-card .lpe-dia-pasos{font-size:12px;color:var(--accent-2);font-family:'IBM Plex Mono',monospace;line-height:1.4}",
    ".dia-card .lpe-dia-num{font-size:11px;color:var(--text-muted)}",
    ".dia-card .lpe-perfil{height:26px}",
    // biblioteca
    ".lpe-buscar{max-width:360px;margin-bottom:14px}",
    ".lpe-bibl{display:flex;flex-direction:column;gap:10px}",
    ".lpe-carpeta{background:var(--surface);border:1px solid var(--border);border-radius:14px}",
    ".lpe-carpeta summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:8px;padding:11px 14px}",
    ".lpe-carpeta summary::-webkit-details-marker{display:none}",
    ".lpe-carpeta summary::before{content:'▸';color:var(--text-muted);transition:transform .15s}",
    ".lpe-carpeta[open] summary::before{transform:rotate(90deg)}",
    ".lpe-carpeta-nom{font-weight:700;font-size:14px}",
    ".lpe-carpeta-n{font-size:11px;color:var(--text-muted);background:var(--surface-2);border-radius:999px;padding:1px 8px}",
    ".lpe-sesiones{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:8px;padding:0 10px 10px}",
    ".lpe-sesion{background:var(--bg);border:1px solid var(--border);border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:6px;min-width:0}",
    ".lpe-sesion[draggable=true]{cursor:grab}",
    ".lpe-sesion-cab{display:flex;align-items:center;gap:8px;min-width:0}",
    ".lpe-sesion-cab strong{font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".lpe-sesion-res{margin:0;font-size:12px;color:var(--accent-2);font-family:'IBM Plex Mono',monospace;line-height:1.4;word-break:break-word}",
    ".lpe-sesion-graf .lpe-perfil{height:34px}",
    ".lpe-sesion-num{font-size:12px;color:var(--text-secondary)}",
    ".lpe-sesion-acc{display:flex;flex-wrap:wrap;gap:4px}",
    ".lpe-bibl-vacia{background:var(--surface);border:1px dashed var(--border);border-radius:14px;padding:18px;display:flex;flex-direction:column;gap:10px;align-items:flex-start}",
    ".lpe-bibl-vacia p{margin:0}",
    ".lpe-elegir{display:flex;flex-direction:column;gap:6px}",
    ".lpe-elegir-carpeta{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:700;margin-top:8px}",
    ".lpe-elegir-item{display:flex;align-items:flex-start;gap:10px;text-align:left;background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:9px 10px;color:var(--text-primary);font:inherit;cursor:pointer}",
    ".lpe-elegir-item:hover{border-color:var(--accent-2)}",
    ".lpe-elegir-txt{display:flex;flex-direction:column;gap:2px;min-width:0}",
    ".lpe-elegir-txt small{color:var(--text-secondary);font-size:12px}",
    // panel lateral
    ".lpe-panel{position:fixed;top:0;right:0;bottom:0;width:320px;background:var(--surface);border-left:1px solid var(--border);z-index:40;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;box-shadow:var(--shadow)}",
    ".lpe-panel-cab{display:flex;justify-content:space-between;align-items:center}",
    "@media (min-width:1100px){body.lpe-con-panel{margin-right:330px}}",
    "@media (max-width:760px){",
    "  .lpe-fondo{padding:0}",
    "  .lpe-modal{border-radius:0;min-height:100%;max-width:none}",
    "  .lpe-modal.peque{min-height:0;border-radius:16px;margin:auto 12px}",
    "  .lpe-pie{border-radius:0}",
    "  .lpe-paso{grid-template-columns:minmax(0,1fr) auto;}",
    "  .lpe-paso .lpe-sel-fase{grid-column:1}",
    "  .lpe-paso .lpe-paso-acc{grid-column:2;grid-row:1}",
    "  .lpe-paso .lpe-dur{grid-column:1/-1}",
    "  .lpe-paso .lpe-obj{grid-column:1/-1}",
    "  .lpe-dur .lpe-num{flex:1}",
    "  .lpe-fila2{grid-template-columns:1fr}",
    "  .lpe-carrera{grid-template-columns:1fr 1fr}",
    "  .lpe-estructura{grid-template-columns:repeat(4,minmax(0,1fr))}",
    "  .lpe-fase{grid-template-columns:minmax(0,1fr) 56px auto auto}",
    "  .lpe-fase .lpe-nota{display:none}",
    "  .lpe-panel{width:100%}",
    "  .lpe-sesiones{grid-template-columns:1fr}",
    "}"
  ].join("\n");
  var st = document.createElement("style"); st.id = "lop-editor-css"; st.textContent = css;
  document.head.appendChild(st);

  // ------------------------------------------------------------------
  // API pública
  // ------------------------------------------------------------------
  window.LOP_EDITOR = {
    init: function (c) { ctx = c; suscribirBiblioteca(); },
    calcular: calcular,
    resumenPasos: resumenPasos,
    graficaPasos: graficaPasos,
    cumplimiento: cumplimiento,
    cumplimientoSemana: cumplimientoSemana,
    tienePlan: tienePlan,
    abrirDia: abrirDia,
    abrirBloque: abrirBloque,
    accionesDia: accionesDia,
    copiarSemana: copiarSemana,
    hacerArrastrableDia: hacerArrastrableDia,
    hacerDestino: hacerDestino,
    togglePanel: togglePanel,
    cerrarPanel: function () { if (panelAbierto) { panelAbierto = false; pintarPanel(); } },
    mostrarBiblioteca: function (visible) { vistaBiblVisible = visible; if (visible) renderBiblioteca(); },
    _guardarPlanDia: guardarPlanDia,
    _ui: { abrirModal: abrirModal, boton: boton, el: el, aviso: aviso, confirmar: confirmar, fechaBonita: fechaBonita, hoyISO: hoyISO, copia: copia, num: num, db: db, getPerfil: function () { return ctx && ctx.getPerfil ? ctx.getPerfil() : null; } }
  };
})();
