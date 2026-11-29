/*
 * LØP · fuerza
 * - Sesiones de fuerza por ejercicios (secciones: calentamiento, potencia, fuerza,
 *   core, acondicionamiento y vuelta a la calma), con bloques A1/A2, series × reps,
 *   descanso y carga/nota.
 * - Catálogo de ejercicios (colección "ejercicios"): nombre fijo, patrón,
 *   incremento de carga, nota de técnica y vídeo.
 * - Registro serie a serie (colección "registros_fuerza", id AAAA-MM-DD__ejercicio):
 *   peso y repeticiones de cada serie.
 * - Sugerencia de carga para la próxima vez (doble progresión: si completas todas
 *   las series en lo alto del rango, +incremento; si no, mismo peso).
 * - Histórico por ejercicio con gráfica.
 * Necesita js/lop-editor.js (usa sus ventanas y su conexión a la base de datos).
 */
(function () {
  "use strict";

  var SECCIONES = [
    { id: "cal", txt: "Calentamiento", registra: false },
    { id: "pot", txt: "Potencia", registra: true },
    { id: "fza", txt: "Fuerza", registra: true },
    { id: "core", txt: "Core", registra: true },
    { id: "cond", txt: "Acondicionamiento", registra: false },
    { id: "vc", txt: "Vuelta a la calma", registra: false }
  ];
  var SEC = {}; SECCIONES.forEach(function (s) { SEC[s.id] = s; });
  var PATRONES = ["Rodilla", "Cadera", "Empuje", "Tracción", "Core", "Potencia", "Gemelo/pie", "Movilidad", "Otro"];
  var MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

  var catalogo = {};       // slug -> datos
  var registros = [];      // [{id, fecha, ej, nombre, series:[{kg,reps}], obj}]
  var suscrito = false, catalogoListo = false, registrosListos = false;
  var oyentes = [];

  function U() { return window.LOP_EDITOR && window.LOP_EDITOR._ui; }
  function db() { return U() && U().db(); }
  function el(t, c, x) { return U().el(t, c, x); }
  function boton(t, c, f) { return U().boton(t, c, f); }

  function slug(nombre) {
    return String(nombre || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "ejercicio";
  }
  function num(v) { var n = parseFloat(String(v == null ? "" : v).replace(",", ".")); return isFinite(n) ? n : null; }
  function fmtKg(v) { if (v == null) return "–"; return (Math.round(v * 100) / 100).toString().replace(".", ","); }
  function fechaCorta(s) { var p = String(s).split("-").map(Number); return p[2] + " " + MESES[p[1] - 1]; }
  function diasEntre(a, b) { var pa = a.split("-").map(Number), pb = b.split("-").map(Number); return Math.round((new Date(pb[0], pb[1] - 1, pb[2]) - new Date(pa[0], pa[1] - 1, pa[2])) / 86400000); }
  function repsObjetivo(txt) {
    // "6-8" → 8 · "8" → 8 · "8/lado" → 8 · "30\"" o "20 m" → null
    var t = String(txt || "");
    if (/["'’]|\bs\b|seg|\bm\b|metros|min/i.test(t.replace(/\/lado/i, ""))) return null;
    var ns = t.match(/\d+/g);
    if (!ns) return null;
    return parseInt(ns[ns.length - 1], 10);
  }

  // ---------------------------------------------------------------
  // Datos
  // ---------------------------------------------------------------
  function suscribir() {
    if (suscrito || !db()) return;
    suscrito = true;
    db().collection("ejercicios").onSnapshot(function (snap) {
      var n = {}; snap.docs.forEach(function (d) { n[d.id] = Object.assign({ id: d.id }, d.data()); });
      catalogo = n; catalogoListo = true; avisar();
    }, function () {});
    db().collection("registros_fuerza").orderBy("fecha", "desc").limit(2000).onSnapshot(function (snap) {
      registros = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      registrosListos = true; avisar();
    }, function () {});
  }
  var oyenteCat = null;
  function avisar() {
    oyentes = oyentes.filter(function (f) { try { return f() !== false; } catch (e) { return false; } });
    if (oyenteCat) { try { oyenteCat(); } catch (e) {} }
  }

  function asegurarCatalogo(ejs) {
    suscribir();
    (ejs || []).forEach(function (e) {
      if (!e.nombre || !SEC[e.sec] || !SEC[e.sec].registra) return;
      var id = e.ej || slug(e.nombre);
      if (catalogo[id]) return;
      var datos = { nombre: e.nombre, patron: adivinarPatron(e.nombre, e.sec), inc: adivinarInc(e.nombre), creado: new Date().toISOString() };
      catalogo[id] = Object.assign({ id: id }, datos);
      db().doc("ejercicios/" + id).set(datos).catch(function () {});
    });
  }

  function adivinarPatron(nombre, sec) {
    var n = slug(nombre);
    if (sec === "pot" || /salto|pogo|lanzamiento|balon|bound|skater|multisalto/.test(n)) return "Potencia";
    if (sec === "core" || /plancha|pallof|dead-bug|carry|copenhagen|bird-dog|rueda/.test(n)) return "Core";
    if (/gemelo|soleo|tibial|(^|-)pies?(-|$)/.test(n) && !/pies-juntos/.test(n)) return "Gemelo/pie";
    if (/peso-muerto|rdl|rumano|hip-thrust|puente|femoral|nordico|good-morning|swing/.test(n)) return "Cadera";
    if (/sentadilla|bulgara|zancada|step-up|split|lunge|prensa/.test(n)) return "Rodilla";
    if (/remo|dominada|jalon|pull/.test(n)) return "Tracción";
    if (/press|flexion|fondos|push/.test(n)) return "Empuje";
    return "Otro";
  }
  function adivinarInc(nombre) {
    var n = slug(nombre);
    if (/kettlebell|-kb|kb-/.test(n)) return 4;
    if (/mancuerna/.test(n)) return 2;
    return 2.5;
  }
  function historialDe(ej) {
    return registros.filter(function (r) { return r.ej === ej; }).sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; });
  }
  function maxKg(r) {
    var m = null;
    (r.series || []).forEach(function (s) { if (s.kg != null && (m == null || s.kg > m)) m = s.kg; });
    return m;
  }
  function txtSeries(r) {
    return (r.series || []).map(function (s) { return (s.kg != null ? fmtKg(s.kg) + "×" : "") + (s.reps != null ? s.reps : "–"); }).join(" · ");
  }
  // última vez antes de "fecha" y sugerencia para hoy
  function sugerencia(item, fecha) {
    var id = item.ej || slug(item.nombre);
    var prev = historialDe(id).filter(function (r) { return r.fecha < fecha; })[0];
    if (!prev) return { prev: null, kg: null, texto: "Primera vez: elige un peso que te deje 2-3 repeticiones en reserva." };
    var top = maxKg(prev);
    var obj = repsObjetivo(item.reps);
    var nSeries = parseInt(item.series, 10) || (prev.series || []).length;
    var inc = (catalogo[id] && num(catalogo[id].inc)) || 2.5;
    var completas = obj != null && (prev.series || []).length >= nSeries &&
      (prev.series || []).every(function (s) { return s.reps != null && s.reps >= obj; });
    if (top == null) {
      return { prev: prev, kg: null, texto: completas ? "Sin carga y completaste todo: añade repeticiones, lastre o una variante más difícil." : "Sin carga: intenta completar todas las repeticiones." };
    }
    if (completas) return { prev: prev, kg: top + inc, sube: true, texto: "Completaste todo: prueba con " + fmtKg(top + inc) + " kg (+" + fmtKg(inc) + ")." };
    return { prev: prev, kg: top, texto: "Mantén " + fmtKg(top) + " kg hasta completar todas las series" + (obj ? " a " + obj + " repeticiones" : "") + "." };
  }

  // ---------------------------------------------------------------
  // Textos resumen
  // ---------------------------------------------------------------
  function txtItem(e, conBloque) {
    var t = (conBloque && e.blq ? e.blq + " " : "") + e.nombre;
    var sr = e.series ? e.series + "×" + (e.reps || "") : (e.reps || "");
    if (sr) t += " " + sr;
    if (e.carga) t += " (" + e.carga + ")";
    return t;
  }
  // agrupa ejercicios seguidos con la misma letra de bloque (B1, B2, B3 → bloque B)
  function letraDe(e) { var m = String(e.blq || "").match(/^([A-Z])/); return m ? m[1] : ""; }
  function bloques(items) {
    var out = [];
    items.forEach(function (e) {
      var l = letraDe(e), ult = out[out.length - 1];
      if (l && ult && ult.letra === l) ult.items.push(e);
      else out.push({ letra: l, items: [e] });
    });
    out.forEach(function (b) {
      b.vueltas = b.items.reduce(function (a, e) { return Math.max(a, parseInt(e.series, 10) || 0); }, 0);
      var conDesc = b.items.filter(function (e) { return e.desc; });
      b.desc = conDesc.length ? conDesc[conDesc.length - 1].desc : "";
    });
    return out;
  }
  function txtBloque(b) {
    if (b.items.length === 1) return txtItem(b.items[0], true);
    var dentro = b.items.map(function (e) {
      var t = (e.blq ? e.blq + " " : "") + e.nombre + (e.reps ? " " + e.reps : "");
      if (e.carga) t += " (" + e.carga + ")";
      return t;
    }).join(" + ");
    return dentro + (b.vueltas ? " · " + b.vueltas + " vueltas" : "");
  }
  function resumenLargo(ejs) {
    var lineas = [];
    SECCIONES.forEach(function (s) {
      var items = (ejs || []).filter(function (e) { return e.sec === s.id && e.nombre; });
      if (!items.length) return;
      if (s.id === "cal" || s.id === "vc" || s.id === "cond") {
        lineas.push(s.txt + ": " + items.map(function (e) { return txtItem(e, false); }).join(" · "));
      } else {
        bloques(items).forEach(function (b, i) {
          lineas.push((i === 0 ? s.txt + ": " : "   ") + txtBloque(b));
        });
      }
    });
    return lineas.join("\n");
  }
  function resumenCorto(ejs) {
    var items = (ejs || []).filter(function (e) { return SEC[e.sec] && SEC[e.sec].registra && e.nombre; });
    return bloques(items).map(function (b) {
      if (b.items.length === 1) return txtItem(b.items[0], true);
      return b.items.map(function (e) { return (e.blq ? e.blq + " " : "") + e.nombre; }).join(" + ") + (b.vueltas ? " ×" + b.vueltas : "");
    }).join("\n");
  }

  // ---------------------------------------------------------------
  // Editor de ejercicios (dentro del formulario del día / biblioteca)
  // ---------------------------------------------------------------
  function crearEditorEjercicios(listaInicial, alCambiar) {
    suscribir();
    var lista = (listaInicial || []).map(function (e) { return Object.assign({}, e); });
    var raiz = el("div", "lpf-editor");
    var dl = el("datalist"); dl.id = "lpf-catalogo-" + Math.random().toString(36).slice(2, 7);
    var pintado = false;
    function pintarDatalist() {
      if (pintado && !document.body.contains(dl)) return false;
      pintado = true;
      dl.innerHTML = "";
      Object.keys(catalogo).map(function (k) { return catalogo[k].nombre; }).sort().forEach(function (n) { var o = el("option"); o.value = n; dl.appendChild(o); });
    }
    pintarDatalist();
    oyentes.push(pintarDatalist);

    function fila(e) {
      var f = el("div", "lpf-fila sec-" + e.sec);
      var registra = SEC[e.sec] && SEC[e.sec].registra;
      var iB = el("input", "lpe-input lpf-blq"); iB.value = e.blq || ""; iB.placeholder = "A1"; iB.maxLength = 4; iB.setAttribute("aria-label", "Bloque");
      iB.addEventListener("input", function () { e.blq = iB.value.trim().toUpperCase(); });
      if (!registra) iB.hidden = true;
      var iN = el("input", "lpe-input lpf-nom"); iN.value = e.nombre || ""; iN.placeholder = registra ? "Ejercicio" : "Ej. Foam roller, 90/90 cadera…";
      iN.setAttribute("list", dl.id); iN.setAttribute("aria-label", "Ejercicio");
      iN.addEventListener("input", function () { e.nombre = iN.value; e.ej = null; });
      var iS = el("input", "lpe-input lpe-num lpf-ser"); iS.value = e.series || ""; iS.placeholder = registra ? "3" : ""; iS.inputMode = "numeric"; iS.setAttribute("aria-label", "Series");
      iS.addEventListener("input", function () { e.series = parseInt(iS.value, 10) || null; });
      var x = el("span", "lpe-unidad", "×");
      var iR = el("input", "lpe-input lpf-rep"); iR.value = e.reps || ""; iR.placeholder = registra ? "8" : "5' / ×10"; iR.setAttribute("aria-label", "Repeticiones o duración");
      iR.addEventListener("input", function () { e.reps = iR.value.trim(); });
      var iD = el("input", "lpe-input lpf-desc"); iD.value = e.desc || ""; iD.placeholder = "seguido"; iD.setAttribute("aria-label", "Descanso");
      iD.addEventListener("input", function () { e.desc = iD.value.trim(); });
      if (!registra) iD.hidden = true;
      var iC = el("input", "lpe-input lpf-carga"); iC.value = e.carga || e.nota || ""; iC.placeholder = registra ? "Carga / indicación" : "Indicación";
      iC.setAttribute("aria-label", "Carga o indicación");
      iC.addEventListener("input", function () { e.carga = iC.value.trim(); });
      var acc = el("div", "lpe-paso-acc");
      var idx = function () { return lista.indexOf(e); };
      var bU = boton("↑", "lpe-mini", function () {
        var i = idx(), j = i - 1;
        while (j >= 0 && lista[j].sec !== e.sec) j--;
        if (j >= 0) { lista[i] = lista[j]; lista[j] = e; pintar(); alCambiar(); }
      }); bU.setAttribute("aria-label", "Subir");
      var bD = boton("↓", "lpe-mini", function () {
        var i = idx(), j = i + 1;
        while (j < lista.length && lista[j].sec !== e.sec) j++;
        if (j < lista.length) { lista[i] = lista[j]; lista[j] = e; pintar(); alCambiar(); }
      }); bD.setAttribute("aria-label", "Bajar");
      var bX = boton("✕", "lpe-mini peligro", function () { lista.splice(idx(), 1); pintar(); alCambiar(); }); bX.setAttribute("aria-label", "Quitar");
      acc.appendChild(bU); acc.appendChild(bD); acc.appendChild(bX);
      f.appendChild(iB); f.appendChild(iN);
      var srd = el("div", "lpf-srd"); srd.appendChild(iS); srd.appendChild(x); srd.appendChild(iR); srd.appendChild(iD);
      f.appendChild(srd); f.appendChild(iC); f.appendChild(acc);
      return f;
    }

    function pintar() {
      raiz.innerHTML = "";
      raiz.appendChild(dl);
      SECCIONES.forEach(function (s) {
        var caja = el("div", "lpf-sec");
        var cab = el("div", "lpf-sec-cab");
        cab.appendChild(el("strong", null, s.txt));
        cab.appendChild(boton("+ Ejercicio", "lpe-link", function () {
          var ultimo = null;
          lista.forEach(function (e) { if (e.sec === s.id) ultimo = e; });
          var nuevo = { sec: s.id, nombre: "", series: s.registra ? 3 : null, reps: "", blq: s.registra ? siguienteBloque(ultimo) : "" };
          var pos = ultimo ? lista.indexOf(ultimo) + 1 : posicionSeccion(s.id);
          lista.splice(pos, 0, nuevo);
          pintar(); alCambiar();
          setTimeout(function () { var ins = raiz.querySelectorAll(".lpf-fila.sec-" + s.id + " .lpf-nom"); if (ins.length) ins[ins.length - 1].focus(); }, 30);
        }));
        caja.appendChild(cab);
        var deSec = lista.filter(function (e) { return e.sec === s.id; });
        if (deSec.length) {
          var hd = el("div", "lpf-fila lpf-cabeceras sec-" + s.id);
          if (s.registra) hd.appendChild(el("span", null, "Bloque"));
          hd.appendChild(el("span", null, "Ejercicio"));
          hd.appendChild(el("span", "lpf-cab-srd", s.registra ? "Series × Reps · Descanso" : "Duración / reps"));
          hd.appendChild(el("span", null, "Indicación"));
          hd.appendChild(el("span"));
          caja.appendChild(hd);
        }
        deSec.forEach(function (e) { caja.appendChild(fila(e)); });
        raiz.appendChild(caja);
      });
    }
    function posicionSeccion(sec) {
      var orden = SECCIONES.map(function (s) { return s.id; });
      var k = orden.indexOf(sec), pos = 0;
      lista.forEach(function (e, i) { if (orden.indexOf(e.sec) <= k) pos = i + 1; });
      return pos;
    }
    function siguienteBloque(ultimo) {
      if (!ultimo || !ultimo.blq) {
        var max = "";
        lista.forEach(function (e) { var mm = (e.blq || "").match(/^([A-Z])/); if (mm && mm[1] > max) max = mm[1]; });
        return (max ? String.fromCharCode(max.charCodeAt(0) + 1) : "A") + "1";
      }
      var m = ultimo.blq.match(/^([A-Z])(\d+)$/);
      if (!m) return "";
      return m[1] + (parseInt(m[2], 10) + 1);
    }
    pintar();

    return {
      nodo: raiz,
      valor: function () {
        return lista.filter(function (e) { return e.nombre && e.nombre.trim(); }).map(function (e) {
          var o = { sec: e.sec, nombre: e.nombre.trim() };
          if (SEC[e.sec] && SEC[e.sec].registra) o.ej = slug(o.nombre);
          if (e.blq) o.blq = e.blq;
          if (e.series) o.series = e.series;
          if (e.reps) o.reps = e.reps;
          if (e.desc) o.desc = e.desc;
          if (e.carga) o.carga = e.carga;
          return o;
        });
      },
      poner: function (nueva) { lista = (nueva || []).map(function (e) { return Object.assign({}, e); }); pintar(); }
    };
  }

  // ---------------------------------------------------------------
  // Registro de pesos de una sesión
  // ---------------------------------------------------------------
  function abrirRegistro(fecha, doc) {
    suscribir();
    var ui = U();
    if (!doc || !doc.ejercicios) {
      ui.db().doc("dias/" + fecha).get().then(function (s) { if (s.exists && s.data().ejercicios) abrirRegistro(fecha, s.data()); else ui.aviso("Ese día no tiene ejercicios", true); });
      return;
    }
    if (!registrosListos || !catalogoListo) {
      var espera = setInterval(function () { if (registrosListos && catalogoListo) { clearInterval(espera); abrirRegistro(fecha, doc); } }, 120);
      setTimeout(function () { clearInterval(espera); }, 6000);
      return;
    }
    var items = doc.ejercicios.filter(function (e) { return SEC[e.sec] && SEC[e.sec].registra && e.nombre; });
    var m = ui.abrirModal("Pesos · " + ui.fechaBonita(fecha) + (doc.titulo ? " · " + doc.titulo : ""));
    var c = m.cuerpo;
    var cal = doc.ejercicios.filter(function (e) { return e.sec === "cal"; });
    if (cal.length) {
      var det = el("details", "lpf-cal");
      det.appendChild(el("summary", null, "Calentamiento (" + cal.length + ")"));
      det.appendChild(el("p", "lpe-nota", cal.map(function (e) { return txtItem(e, false); }).join(" · ")));
      c.appendChild(det);
    }
    if (!items.length) c.appendChild(el("p", "lpe-texto", "Esta sesión no tiene ejercicios con carga para apuntar."));
    var estado = [];
    var cabecerasHechas = {};
    var grupos = bloques(items);
    function cabeceraBloque(it) {
      var g = null;
      grupos.forEach(function (b) { if (b.items.indexOf(it) >= 0) g = b; });
      if (!g || g.items[0] !== it) return;
      var nombres = g.items.map(function (e) { return e.blq || ""; }).filter(Boolean);
      var t = "Bloque " + (g.letra || "") + " · ";
      if (g.items.length > 1) t += nombres.join(" + ") + " seguidos · " + g.vueltas + " vueltas" + (g.desc ? " · descanso " + g.desc + " al acabar la vuelta" : "");
      else t += (g.vueltas ? g.vueltas + " series" : "") + (g.desc ? " · descanso " + g.desc : "");
      c.appendChild(el("div", "lpf-bloque-cab", t));
    }
    items.forEach(function (it) {
      cabeceraBloque(it);
      var id = it.ej || slug(it.nombre);
      var cat = catalogo[id] || {};
      var hoyReg = registros.filter(function (r) { return r.ej === id && r.fecha === fecha; })[0];
      var sug = sugerencia(it, fecha);
      var card = el("div", "lpf-reg");
      var cab = el("div", "lpf-reg-cab");
      cab.appendChild(el("strong", null, (it.blq ? it.blq + " · " : "") + it.nombre));
      var objTxt = [it.series ? it.series + " × " + (it.reps || "") : it.reps, it.carga || ""].filter(Boolean).join(" · ");
      cab.appendChild(el("span", "lpe-nota", objTxt));
      card.appendChild(cab);
      if (cat.nota || cat.video) {
        var tec = el("p", "lpf-tec");
        if (cat.nota) tec.appendChild(document.createTextNode(cat.nota + " "));
        if (cat.video && /^https?:\/\//i.test(cat.video)) {
          var a = el("a", null, "Ver vídeo ↗"); a.href = cat.video; a.target = "_blank"; a.rel = "noopener"; tec.appendChild(a);
        }
        card.appendChild(tec);
      }
      var info = el("div", "lpf-ult");
      if (sug.prev) {
        var hace = diasEntre(sug.prev.fecha, fecha);
        info.appendChild(el("span", null, "Última vez (" + fechaCorta(sug.prev.fecha) + ", hace " + hace + (hace === 1 ? " día" : " días") + "): " + txtSeries(sug.prev)));
      }
      info.appendChild(el("span", "lpf-sug" + (sug.sube ? " sube" : ""), sug.texto));
      card.appendChild(info);

      var nSeries = Math.max(parseInt(it.series, 10) || 1, hoyReg ? (hoyReg.series || []).length : 0);
      var filas = el("div", "lpf-series");
      var objR = repsObjetivo(it.reps);
      var entradas = [];
      function filaSerie(i, val) {
        var f = el("div", "lpf-serie");
        f.appendChild(el("span", "lpf-n", "S" + (i + 1)));
        var kg = el("input", "lpe-input lpe-num"); kg.inputMode = "decimal"; kg.placeholder = sug.kg != null ? fmtKg(sug.kg) : "kg";
        kg.setAttribute("aria-label", "Kilos serie " + (i + 1));
        if (val && val.kg != null) kg.value = fmtKg(val.kg); else if (!val && sug.kg != null) kg.value = fmtKg(sug.kg);
        var r = el("input", "lpe-input lpe-num"); r.inputMode = "numeric"; r.placeholder = objR != null ? String(objR) : "reps";
        r.setAttribute("aria-label", "Repeticiones serie " + (i + 1));
        if (val && val.reps != null) r.value = String(val.reps);
        f.appendChild(kg); f.appendChild(el("span", "lpe-unidad", "kg ×")); f.appendChild(r); f.appendChild(el("span", "lpe-unidad", "reps"));
        filas.appendChild(f);
        var pos = entradas.length;
        // al escribir el peso de una serie, se copia a las siguientes que estén vacías
        kg.addEventListener("change", function () {
          for (var j = pos + 1; j < entradas.length; j++) { if (!entradas[j].kg.value || entradas[j].kg.dataset.auto === "1") { entradas[j].kg.value = kg.value; entradas[j].kg.dataset.auto = "1"; } }
        });
        kg.addEventListener("input", function () { kg.dataset.auto = ""; });
        entradas.push({ kg: kg, reps: r });
      }
      for (var i = 0; i < nSeries; i++) filaSerie(i, hoyReg ? (hoyReg.series || [])[i] : null);
      card.appendChild(filas);
      var acc = el("div", "lpe-sesion-acc");
      if (objR != null) acc.appendChild(boton("✓ Todas como objetivo", "lpe-accion", function () {
        var ultimoKg = sug.kg != null ? fmtKg(sug.kg) : "";
        entradas.forEach(function (en) {
          if (en.kg.value) ultimoKg = en.kg.value; else if (ultimoKg) en.kg.value = ultimoKg;
          if (!en.reps.value) en.reps.value = String(objR);
        });
      }));
      acc.appendChild(boton("+ Serie", "lpe-accion", function () { filaSerie(entradas.length, null); }));
      acc.appendChild(boton("Histórico", "lpe-accion", function () { abrirHistorial(id); }));
      card.appendChild(acc);
      c.appendChild(card);
      estado.push({ it: it, id: id, entradas: entradas, teniaRegistro: !!hoyReg });
    });

    m.pie.appendChild(el("span", "lpe-esp"));
    m.pie.appendChild(boton("Cancelar", "btn-sec", function () { m.cerrar(); }));
    var bOk = boton("Guardar pesos", "btn-prim", function () {
      bOk.disabled = true;
      var ops = [];
      estado.forEach(function (st) {
        var series = st.entradas.map(function (en) { return { kg: num(en.kg.value), reps: en.reps.value.trim() === "" ? null : parseInt(en.reps.value, 10) }; })
          .filter(function (s) { return s.reps != null && !isNaN(s.reps); });
        var ref = db().doc("registros_fuerza/" + fecha + "__" + st.id);
        if (series.length) {
          ops.push(ref.set({
            fecha: fecha, ej: st.id, nombre: st.it.nombre, series: series,
            obj: { series: st.it.series || null, reps: st.it.reps || null },
            actualizado_en: new Date().toISOString()
          }));
        } else if (st.teniaRegistro) ops.push(ref.delete());
      });
      asegurarCatalogo(items);
      Promise.all(ops).then(function () { m.cerrar(); U().aviso(ops.length ? "Pesos guardados" : "No había nada que guardar"); })
        .catch(function () { U().aviso("No se pudieron guardar los pesos", true); bOk.disabled = false; });
    });
    m.pie.appendChild(bOk);
  }

  // ---------------------------------------------------------------
  // Histórico de un ejercicio (+ ficha del catálogo)
  // ---------------------------------------------------------------
  function graficaHistorial(hist) {
    var pts = hist.slice().reverse().map(function (r) { return { f: r.fecha, kg: maxKg(r) }; }).filter(function (p) { return p.kg != null; });
    if (pts.length < 2) return "";
    var W = 560, H = 170, pl = 34, pr = 26, pt = 12, pb = 24;
    var ys = pts.map(function (p) { return p.kg; });
    var mn = Math.min.apply(null, ys), mx = Math.max.apply(null, ys);
    if (mn === mx) { mn -= 2.5; mx += 2.5; }
    function x(i) { return pl + i / (pts.length - 1) * (W - pl - pr); }
    function y(v) { return pt + (1 - (v - mn) / (mx - mn)) * (H - pt - pb); }
    var s = '<svg class="lpf-graf" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Evolución del peso máximo">';
    for (var g = 0; g <= 3; g++) {
      var v = mn + (mx - mn) * g / 3, yy = y(v);
      s += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + yy + '" y2="' + yy + '" stroke="var(--grid)"/>';
      s += '<text x="' + (pl - 5) + '" y="' + (yy + 3) + '" text-anchor="end" class="grafica-tick">' + fmtKg(Math.round(v * 2) / 2) + '</text>';
    }
    s += '<path d="' + pts.map(function (p, i) { return (i ? "L" : "M") + x(i).toFixed(1) + "," + y(p.kg).toFixed(1); }).join(" ") + '" fill="none" stroke="var(--accent)" stroke-width="2"/>';
    pts.forEach(function (p, i) {
      s += '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(p.kg).toFixed(1) + '" r="3.5" fill="var(--accent)"><title>' + fechaCorta(p.f) + ": " + fmtKg(p.kg) + ' kg</title></circle>';
    });
    var cada = Math.ceil(pts.length / 6);
    pts.forEach(function (p, i) { if (i % cada === 0 || i === pts.length - 1) s += '<text x="' + x(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" class="grafica-tick">' + fechaCorta(p.f) + "</text>"; });
    return s + "</svg>";
  }

  function abrirHistorial(id, nombreNuevo) {
    suscribir();
    var ui = U();
    var cat = catalogo[id] || { nombre: nombreNuevo || id, patron: "Otro", inc: 2.5 };
    var m = ui.abrirModal(cat.nombre || "Ejercicio");
    var c = m.cuerpo;
    var hist = historialDe(id);
    var g = graficaHistorial(hist);
    if (g) {
      var caja = el("div", "lpf-graf-caja");
      caja.appendChild(el("span", "lpe-nota", "Peso máximo de cada sesión (kg)"));
      var d = el("div"); d.innerHTML = g; caja.appendChild(d);
      c.appendChild(caja);
    }
    var tabla = el("div", "lpf-hist");
    if (!hist.length) tabla.appendChild(el("p", "lpe-nota", "Todavía no has apuntado pesos de este ejercicio."));
    hist.slice(0, 30).forEach(function (r) {
      var f = el("div", "lpf-hist-fila");
      f.appendChild(el("span", "lpf-hist-f", fechaCorta(r.fecha) + " " + r.fecha.slice(0, 4)));
      f.appendChild(el("span", "mono", txtSeries(r)));
      var mk = maxKg(r);
      f.appendChild(el("span", "lpf-hist-max mono", mk != null ? fmtKg(mk) + " kg" : ""));
      tabla.appendChild(f);
    });
    c.appendChild(tabla);

    // ficha del catálogo
    var ficha = el("div", "lpf-ficha");
    ficha.appendChild(el("span", "lpf-ficha-tit", "Ficha del ejercicio"));
    function campo(etq, nodo) { var l = el("label", "lpe-campo peque"); l.appendChild(el("span", null, etq)); l.appendChild(nodo); ficha.appendChild(l); return nodo; }
    var iNom = campo("Nombre", el("input", "lpe-input")); iNom.value = cat.nombre || "";
    var sPat = campo("Patrón", el("select", "lpe-sel"));
    PATRONES.forEach(function (p) { var o = el("option", null, p); o.value = p; sPat.appendChild(o); });
    sPat.value = cat.patron || "Otro";
    var iInc = campo("Subida de carga (kg)", el("input", "lpe-input lpe-num")); iInc.value = fmtKg(num(cat.inc) || 2.5); iInc.inputMode = "decimal";
    var tNota = campo("Técnica (claves)", el("textarea", "lpe-input lpe-area")); tNota.rows = 2; tNota.value = cat.nota || "";
    tNota.placeholder = "Ej. rodilla alineada con el pie, tronco ligeramente inclinado, bajar en 2-3\"";
    var iVid = campo("Vídeo (enlace)", el("input", "lpe-input")); iVid.value = cat.video || ""; iVid.placeholder = "https://…";
    iVid.type = "url"; iVid.autocomplete = "off";
    c.appendChild(ficha);
    c.appendChild(el("p", "lpe-nota", "Si cambias el nombre aquí, el historial se mantiene; en las sesiones ya planificadas sigue apareciendo el nombre antiguo."));

    if (catalogo[id]) {
      m.pie.appendChild(boton("Quitar del catálogo", "btn-sec peligro", function () {
        ui.confirmar("Se quita «" + cat.nombre + "» del catálogo. Los pesos apuntados no se borran.", "Quitar").then(function (ok) {
          if (ok) db().doc("ejercicios/" + id).delete().then(function () { m.cerrar(); ui.aviso("Quitado del catálogo"); });
        });
      }));
    }
    m.pie.appendChild(el("span", "lpe-esp"));
    m.pie.appendChild(boton("Cerrar", "btn-sec", function () { m.cerrar(); }));
    m.pie.appendChild(boton("Guardar ficha", "btn-prim", function () {
      var v = iVid.value.trim();
      if (v && !/^https?:\/\//i.test(v)) { ui.aviso("El vídeo tiene que ser un enlace https://", true); return; }
      var datos = Object.assign({}, catalogo[id] || {});
      delete datos.id;
      datos.nombre = iNom.value.trim() || cat.nombre;
      datos.patron = sPat.value;
      datos.inc = num(iInc.value) || 2.5;
      datos.nota = tNota.value.trim();
      datos.video = v;
      datos.actualizado_en = new Date().toISOString();
      db().doc("ejercicios/" + id).set(datos).then(function () { m.cerrar(); ui.aviso("Ficha guardada"); }).catch(function () { ui.aviso("No se pudo guardar", true); });
    }));
  }

  // ---------------------------------------------------------------
  // Catálogo (pestaña Biblioteca → Ejercicios)
  // ---------------------------------------------------------------
  var filtroCat = "";
  function renderCatalogo(cont) {
    suscribir();
    cont.innerHTML = "";
    var barra = el("div", "lpf-cat-barra");
    var buscar = el("input", "lpe-input lpe-buscar"); buscar.type = "search"; buscar.placeholder = "Buscar ejercicio…"; buscar.value = filtroCat;
    buscar.setAttribute("aria-label", "Buscar ejercicio");
    barra.appendChild(buscar);
    barra.appendChild(boton("+ Ejercicio", "btn-sec", function () {
      var nombre = (buscar.value || "").trim();
      var m = U().abrirModal("Nuevo ejercicio", { peque: true });
      var i = el("input", "lpe-input"); i.placeholder = "Ej. Sentadilla búlgara con mancuernas"; i.value = nombre;
      m.cuerpo.appendChild(i);
      m.pie.appendChild(boton("Cancelar", "btn-sec", function () { m.cerrar(); }));
      m.pie.appendChild(boton("Crear", "btn-prim", function () {
        var n = i.value.trim(); if (!n) return;
        var id = slug(n);
        if (catalogo[id]) { m.cerrar(); abrirHistorial(id); return; }
        db().doc("ejercicios/" + id).set({ nombre: n, patron: "Otro", inc: 2.5, creado: new Date().toISOString() }).then(function () {
          m.cerrar(); setTimeout(function () { abrirHistorial(id); }, 300);
        });
      }));
      setTimeout(function () { i.focus(); }, 50);
    }));
    cont.appendChild(barra);
    cont.appendChild(el("p", "prog-sub", "Cada ejercicio tiene un nombre fijo para enlazar sus pesos entre sesiones. Pulsa uno para ver su evolución y editar la técnica o el vídeo. Se añaden solos al guardar una sesión de fuerza."));
    var lista = el("div", "lpf-cat");
    cont.appendChild(lista);
    function pintar() {
      lista.innerHTML = "";
      if (!catalogoListo) { lista.appendChild(el("p", "feedback-vacio", "Cargando…")); return; }
      var f = filtroCat.trim().toLowerCase();
      var ids = Object.keys(catalogo).filter(function (k) { return !f || (catalogo[k].nombre || "").toLowerCase().indexOf(f) >= 0; });
      if (!ids.length) { lista.appendChild(el("p", "feedback-vacio", Object.keys(catalogo).length ? "Nada coincide." : "Todavía no hay ejercicios. Aparecen al guardar una sesión de fuerza o con «+ Ejercicio».")); return; }
      var grupos = {};
      ids.forEach(function (k) { var p = catalogo[k].patron || "Otro"; (grupos[p] = grupos[p] || []).push(catalogo[k]); });
      PATRONES.filter(function (p) { return grupos[p]; }).forEach(function (p) {
        lista.appendChild(el("div", "lpe-elegir-carpeta", p));
        grupos[p].sort(function (a, b) { return String(a.nombre).localeCompare(String(b.nombre), "es"); }).forEach(function (ej) {
          var b = el("button", "lpe-elegir-item lpf-cat-item"); b.type = "button";
          var txt = el("span", "lpe-elegir-txt");
          txt.appendChild(el("strong", null, ej.nombre));
          var h = historialDe(ej.id);
          txt.appendChild(el("small", null, h.length ? "Última: " + fechaCorta(h[0].fecha) + " · " + txtSeries(h[0]) + " · " + h.length + (h.length === 1 ? " sesión" : " sesiones") : "Sin pesos apuntados"));
          b.appendChild(txt);
          if (ej.video) b.appendChild(el("span", "lpf-vid", "▶"));
          b.addEventListener("click", function () { abrirHistorial(ej.id); });
          lista.appendChild(b);
        });
      });
    }
    buscar.addEventListener("input", function () { filtroCat = buscar.value; pintar(); });
    pintar();
    oyenteCat = function () { if (document.body.contains(lista)) pintar(); };
  }

  // ---------------------------------------------------------------
  // Estilos
  // ---------------------------------------------------------------
  var css = [
    ".lpf-editor{display:flex;flex-direction:column;gap:8px}",
    ".lpf-sec{border:1px solid var(--border);border-radius:12px;padding:8px;display:flex;flex-direction:column;gap:6px;background:var(--bg)}",
    ".lpf-sec-cab{display:flex;justify-content:space-between;align-items:center}",
    ".lpf-sec-cab strong{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-secondary)}",
    ".lpf-cabeceras span{font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:700}",
    ".lpf-bloque-cab{font-size:12px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:.04em;margin-top:6px}",
    ".lpf-fila{display:grid;grid-template-columns:52px minmax(0,1.6fr) auto minmax(0,1fr) auto;gap:6px;align-items:center}",
    ".lpf-fila.sec-cal,.lpf-fila.sec-vc,.lpf-fila.sec-cond{grid-template-columns:minmax(0,1.6fr) auto minmax(0,1fr) auto}",
    ".lpf-srd{display:flex;gap:4px;align-items:center}",
    ".lpf-ser{width:44px}.lpf-rep{width:78px}.lpf-desc{width:76px}",
    ".lpf-blq{font-family:'IBM Plex Mono',monospace;font-weight:700;color:var(--accent);text-align:center}",
    ".lpf-reg{border:1px solid var(--border);border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:8px;background:var(--bg)}",
    ".lpf-reg-cab{display:flex;flex-direction:column;gap:2px}",
    ".lpf-reg-cab strong{font-size:15px}",
    ".lpf-tec{margin:0;font-size:12.5px;color:var(--text-secondary);line-height:1.45}",
    ".lpf-tec a{color:var(--accent-2);font-weight:600}",
    ".lpf-ult{display:flex;flex-direction:column;gap:3px;font-size:12.5px;color:var(--text-secondary)}",
    ".lpf-sug{color:var(--text-primary);font-weight:600}",
    ".lpf-sug.sube{color:var(--good)}",
    ".lpf-series{display:flex;flex-direction:column;gap:5px}",
    ".lpf-serie{display:flex;gap:6px;align-items:center}",
    ".lpf-serie .lpe-input{width:84px}",
    ".lpf-n{font-family:'IBM Plex Mono',monospace;font-size:12px;color:var(--text-muted)}",
    ".lpf-cal summary{cursor:pointer;font-size:13px;font-weight:600;color:var(--text-secondary)}",
    ".lpf-cal p{margin-top:6px}",
    ".lpf-graf{display:block;width:100%;height:auto}",
    ".lpf-graf-caja{border:1px solid var(--border);border-radius:12px;padding:10px;background:var(--bg)}",
    ".lpf-hist{display:flex;flex-direction:column}",
    ".lpf-hist-fila{display:grid;grid-template-columns:92px minmax(0,1fr) auto;gap:8px;padding:7px 0;border-bottom:1px solid var(--grid);font-size:13px}",
    ".lpf-hist-f{color:var(--text-secondary)}",
    ".lpf-hist-max{color:var(--accent);font-weight:600}",
    ".lpf-ficha{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;border-top:1px solid var(--border);padding-top:12px}",
    ".lpf-ficha .lpf-ficha-tit{grid-column:1/-1;font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:700}",
    ".lpf-ficha label:nth-of-type(4),.lpf-ficha label:nth-of-type(5){grid-column:1/-1}",
    ".lpf-cat-barra{display:flex;gap:8px;align-items:center;flex-wrap:wrap}",
    ".lpf-cat-barra .lpe-buscar{margin-bottom:0}",
    ".lpf-cat{display:flex;flex-direction:column;gap:6px}",
    ".lpf-cat-item{justify-content:space-between;align-items:center}",
    ".lpf-vid{color:var(--accent-2);font-size:12px}",
    ".fd-fuerza{white-space:pre-line!important;font-size:12.5px!important;color:var(--text-primary)!important;line-height:1.5!important;margin-bottom:4px!important}",
    ".lpe-subtabs{display:flex;gap:6px;margin:0 0 14px}",
    ".lpe-subtabs button{border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);border-radius:999px;padding:5px 14px;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer}",
    ".lpe-subtabs button.activo{background:var(--accent-2-soft);color:var(--accent-2);border-color:var(--accent-2)}",
    "@media (max-width:760px){",
    "  .lpf-fila,.lpf-fila.sec-cal,.lpf-fila.sec-vc,.lpf-fila.sec-cond{grid-template-columns:minmax(0,1fr) auto}",
    "  .lpf-fila .lpf-blq{grid-column:1;width:64px}",
    "  .lpf-fila .lpf-nom{grid-column:1/-1}",
    "  .lpf-fila .lpe-paso-acc{grid-column:2;grid-row:1}",
    "  .lpf-fila.sec-cal .lpe-paso-acc,.lpf-fila.sec-vc .lpe-paso-acc,.lpf-fila.sec-cond .lpe-paso-acc{grid-row:auto}",
    "  .lpf-fila .lpf-srd,.lpf-fila .lpf-carga{grid-column:1/-1}",
    "  .lpf-srd .lpf-rep,.lpf-srd .lpf-desc{flex:1;width:auto}",
    "  .lpf-ficha{grid-template-columns:1fr}",
    "  .lpf-cabeceras{display:none}",
    "  .lpf-serie .lpe-input{flex:1;width:auto;min-width:0}",
    "}"
  ].join("\n");
  var st = document.createElement("style"); st.id = "lop-fuerza-css"; st.textContent = css;
  document.head.appendChild(st);

  window.LOP_FUERZA = {
    crearEditorEjercicios: crearEditorEjercicios,
    asegurarCatalogo: asegurarCatalogo,
    abrirRegistro: abrirRegistro,
    abrirHistorial: abrirHistorial,
    renderCatalogo: renderCatalogo,
    resumenLargo: resumenLargo,
    resumenCorto: resumenCorto,
    sugerencia: sugerencia,
    slug: slug,
    alCambiar: function (f) { oyentes.push(f); },
    iniciar: suscribir
  };
})();
