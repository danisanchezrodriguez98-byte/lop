/*
 * LØP · pestaña "Salud"
 * Muestra sueño, VFC, pulso en reposo y forma/aptitud/fatiga por periodos
 * (semana, mes, 3 meses, 6 meses, año), con resumen y gráficas.
 * Lee la colección "bienestar" que rellena js/lop-intervals.js desde intervals.icu.
 */
(function () {
  "use strict";

  var PERIODOS = [
    { id: "semana", nombre: "Semana" },
    { id: "mes", nombre: "Mes" },
    { id: "tri", nombre: "3 meses", meses: 3 },
    { id: "sem", nombre: "6 meses", meses: 6 },
    { id: "anio", nombre: "Año", meses: 12 }
  ];
  var MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  var MESES_L = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

  var periodo = "semana";
  var offset = 0;
  var porFecha = {};
  var visible = false;
  try { var g = localStorage.getItem("lop-salud-periodo"); if (PERIODOS.some(function (p) { return p.id === g; })) periodo = g; } catch (e) {}

  // ---------- fechas ----------
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function iso(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function dia(y, m, d) { return new Date(y, m, d); }
  function hoy() { var d = new Date(); return dia(d.getFullYear(), d.getMonth(), d.getDate()); }
  function sumarDias(d, n) { return dia(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function sumarMeses(d, n) {
    var y = d.getFullYear(), m = d.getMonth() + n, ult = new Date(y, m + 1, 0).getDate();
    return dia(y, m, Math.min(d.getDate(), ult));
  }
  function corta(d) { return d.getDate() + " " + MESES[d.getMonth()]; }

  function rango(p, off) {
    var h = hoy(), ini, fin, etiqueta;
    if (p === "semana") {
      var lunes = sumarDias(h, -((h.getDay() + 6) % 7) - 7 * off);
      ini = lunes; fin = sumarDias(lunes, 6);
      etiqueta = corta(ini) + " – " + corta(fin);
    } else if (p === "mes") {
      ini = dia(h.getFullYear(), h.getMonth() - off, 1);
      fin = dia(ini.getFullYear(), ini.getMonth() + 1, 0);
      etiqueta = MESES_L[ini.getMonth()] + " " + ini.getFullYear();
    } else {
      var k = PERIODOS.filter(function (x) { return x.id === p; })[0].meses;
      fin = sumarMeses(h, -k * off);
      ini = sumarDias(sumarMeses(fin, -k), 1);
      etiqueta = corta(ini) + " " + ini.getFullYear() + " – " + corta(fin) + " " + fin.getFullYear();
    }
    var dias = [];
    for (var d = ini; d <= fin; d = sumarDias(d, 1)) dias.push(iso(d));
    return { ini: ini, fin: fin, dias: dias, etiqueta: etiqueta };
  }

  // ---------- cálculos ----------
  function valores(dias, campo) {
    return dias.map(function (f) { var b = porFecha[f]; return b && b[campo] != null ? Number(b[campo]) : null; });
  }
  function media(vs) { var v = vs.filter(function (x) { return x != null; }); return v.length ? v.reduce(function (a, b) { return a + b; }, 0) / v.length : null; }
  function ultimoValor(vs) { for (var i = vs.length - 1; i >= 0; i--) if (vs[i] != null) return vs[i]; return null; }
  function primerValor(vs) { for (var i = 0; i < vs.length; i++) if (vs[i] != null) return vs[i]; return null; }

  function resumen(r) {
    var sueno = valores(r.dias, "sueno_s");
    var conSueno = sueno.filter(function (x) { return x != null; });
    var apt = valores(r.dias, "aptitud");
    return {
      sueno: media(sueno),
      notaSueno: media(valores(r.dias, "sueno_puntos")),
      cortas: conSueno.filter(function (s) { return s < 7 * 3600; }).length,
      noches: conSueno.length,
      vfc: media(valores(r.dias, "vfc")),
      fcr: media(valores(r.dias, "fc_reposo")),
      aptFin: ultimoValor(apt),
      aptIni: primerValor(apt),
      fatiga: media(valores(r.dias, "fatiga")),
      forma: media(valores(r.dias, "forma"))
    };
  }

  // ---------- formato ----------
  function hm(s) { if (s == null) return "-"; var m = Math.round(s / 60); return Math.floor(m / 60) + "h" + pad(m % 60); }
  function r0(v) { return v == null ? "-" : String(Math.round(v)); }
  function conSigno(v) { return (v > 0 ? "+" : v < 0 ? "−" : "±") + Math.abs(Math.round(v)); }
  function delta(act, ant, opciones) {
    if (act == null || ant == null) return "";
    var d = act - ant;
    var txt = opciones.fmt ? opciones.fmt(d) : conSigno(d) + (opciones.u || "");
    var bueno = opciones.mejorSube === undefined ? null : (opciones.mejorSube ? d > 0 : d < 0);
    if (Math.abs(d) < (opciones.umbral || 0.5)) { bueno = null; if (!opciones.fmt) txt = "igual"; }
    var cls = bueno === null ? "" : bueno ? "sl-bien" : "sl-mal";
    return '<span class="' + cls + '">' + txt + "</span> vs anterior";
  }
  function deltaMin(d) { var m = Math.round(Math.abs(d) / 60); return (d >= 0 ? "+" : "−") + (m >= 60 ? Math.floor(m / 60) + "h" + pad(m % 60) : m + " min"); }

  // ---------- gráficas ----------
  // Para periodos largos agrupa por semanas para que se lea bien.
  function serie(r, campo, agrupar) {
    if (!agrupar) return r.dias.map(function (f) { var b = porFecha[f]; return { f: f, v: b && b[campo] != null ? Number(b[campo]) : null }; });
    var out = [];
    for (var i = 0; i < r.dias.length; i += 7) {
      var trozo = r.dias.slice(i, i + 7);
      out.push({ f: trozo[0], f2: trozo[trozo.length - 1], v: media(valores(trozo, campo)) });
    }
    return out;
  }

  function etiquetaPunto(p) {
    var a = p.f.split("-"), t = +a[2] + " " + MESES[+a[1] - 1];
    if (p.f2) { var b = p.f2.split("-"); t = "sem. " + t; }
    return t;
  }

  function grafica(cont, conf) {
    var ancho = Math.max(280, cont.clientWidth || 600), alto = 170, iz = 34, de = 10, ar = 12, ab = 22;
    var n = conf.series[0].puntos.length;
    var todos = [];
    conf.series.forEach(function (s) { s.puntos.forEach(function (p) { if (p.v != null) todos.push(p.v); }); });
    if (!todos.length) { cont.innerHTML = '<p class="feedback-vacio">Sin datos en este periodo.</p>'; return; }
    var min = conf.cero ? Math.min(0, Math.min.apply(null, todos)) : Math.min.apply(null, todos);
    var max = Math.max.apply(null, todos);
    if (conf.barras) min = 0;
    if (conf.minSpan && max - min < conf.minSpan) { var cen = (max + min) / 2; max = cen + conf.minSpan / 2; min = cen - conf.minSpan / 2; }
    if (max === min) { max += 1; min -= conf.barras ? 0 : 1; }
    var marg = (max - min) * 0.1; max += marg; if (!conf.barras && !conf.cero) min -= marg;
    var w = ancho - iz - de, h = alto - ar - ab, paso = w / Math.max(n, 1);
    function x(i) { return iz + paso * i + paso / 2; }
    function y(v) { return ar + h - (v - min) / (max - min) * h; }
    var svg = '<svg width="' + ancho + '" height="' + alto + '" viewBox="0 0 ' + ancho + " " + alto + '" role="img" aria-label="' + conf.titulo + '">';
    // rejilla
    for (var k = 0; k <= 3; k++) {
      var vv = min + (max - min) * k / 3, yy = y(vv);
      svg += '<line x1="' + iz + '" x2="' + (ancho - de) + '" y1="' + yy + '" y2="' + yy + '" style="stroke:var(--grid)"/>';
      svg += '<text x="' + (iz - 6) + '" y="' + (yy + 3) + '" text-anchor="end" class="g-sem">' + (conf.fmtEje ? conf.fmtEje(vv) : Math.round(vv)) + "</text>";
    }
    if (conf.cero && min < 0) svg += '<line x1="' + iz + '" x2="' + (ancho - de) + '" y1="' + y(0) + '" y2="' + y(0) + '" style="stroke:var(--text-muted)" stroke-dasharray="3 3"/>';
    if (conf.referencia != null && conf.referencia > min && conf.referencia < max) {
      svg += '<line x1="' + iz + '" x2="' + (ancho - de) + '" y1="' + y(conf.referencia) + '" y2="' + y(conf.referencia) + '" style="stroke:var(--text-muted)" stroke-dasharray="4 4"/>';
    }
    // etiquetas del eje X (como mucho 7)
    var cada = Math.max(1, Math.ceil(n / 7));
    conf.series[0].puntos.forEach(function (p, i) {
      if (i % cada === 0) svg += '<text x="' + x(i) + '" y="' + (alto - 6) + '" text-anchor="middle" class="g-sem">' + etiquetaPunto(p).replace("sem. ", "") + "</text>";
    });
    conf.series.forEach(function (s) {
      if (conf.barras) {
        var bw = Math.max(2, Math.min(18, paso * 0.65));
        s.puntos.forEach(function (p, i) {
          if (p.v == null) return;
          var yv = y(p.v), col = s.colorFn ? s.colorFn(p.v) : s.color;
          svg += '<rect x="' + (x(i) - bw / 2) + '" y="' + yv + '" width="' + bw + '" height="' + Math.max(1, ar + h - yv) + '" rx="2" style="fill:' + col + '"/>';
        });
      } else {
        var d = "", abierto = false;
        s.puntos.forEach(function (p, i) {
          if (p.v == null) { abierto = false; return; }
          d += (abierto ? "L" : "M") + x(i).toFixed(1) + " " + y(p.v).toFixed(1);
          abierto = true;
        });
        svg += '<path d="' + d + '" fill="none" style="stroke:' + s.color + '" stroke-width="' + (s.fino ? 1.5 : 2.2) + '" stroke-linejoin="round" stroke-linecap="round"' + (s.discontinua ? ' stroke-dasharray="4 3"' : "") + "/>";
        if (n <= 31 && !s.fino) s.puntos.forEach(function (p, i) { if (p.v != null) svg += '<circle cx="' + x(i) + '" cy="' + y(p.v) + '" r="2.6" style="fill:' + s.color + '"/>'; });
      }
    });
    svg += '<line class="sl-cursor" x1="0" x2="0" y1="' + ar + '" y2="' + (ar + h) + '" style="stroke:var(--text-muted)" opacity="0"/>';
    svg += "</svg>";
    cont.innerHTML = svg;

    // tooltip al pasar el dedo / ratón
    var el = cont.querySelector("svg"), cursor = el.querySelector(".sl-cursor"), tip = document.getElementById("tooltip");
    function mover(ev) {
      var rect = el.getBoundingClientRect();
      var i = Math.floor((ev.clientX - rect.left - iz) / paso);
      if (i < 0 || i >= n) { ocultar(); return; }
      cursor.setAttribute("x1", x(i)); cursor.setAttribute("x2", x(i)); cursor.setAttribute("opacity", "0.6");
      var partes = conf.series.map(function (s) {
        var v = s.puntos[i].v;
        return (conf.series.length > 1 ? s.nombre + " " : "") + (v == null ? "-" : conf.fmt ? conf.fmt(v) : Math.round(v));
      });
      if (tip) {
        tip.textContent = etiquetaPunto(conf.series[0].puntos[i]) + " · " + partes.join(" · ");
        tip.style.left = ev.clientX + "px"; tip.style.top = (rect.top + ar) + "px"; tip.style.opacity = "1";
      }
    }
    function ocultar() { cursor.setAttribute("opacity", "0"); if (tip) tip.style.opacity = "0"; }
    el.addEventListener("pointermove", mover);
    el.addEventListener("pointerdown", mover);
    el.addEventListener("pointerleave", ocultar);
  }

  function leyenda(items) {
    return '<div class="leyenda">' + items.map(function (it) {
      return '<span><i class="sl-sw" style="background:' + it[1] + '"></i>' + it[0] + "</span>";
    }).join("") + "</div>";
  }

  // ---------- pintar la vista ----------
  var CSS = "" +
    ".sl-cab{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}" +
    ".sl-cab .filtros{margin-bottom:0}" +
    ".sl-sub{font-size:11px;color:var(--text-muted);margin-top:3px}" +
    ".sl-bien{color:var(--good)}.sl-mal{color:var(--critical)}" +
    ".sl-graficas{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}" +
    "@media (max-width:760px){.sl-graficas{grid-template-columns:minmax(0,1fr)}}" +
    ".sl-graficas .grafica-card{overflow:hidden}" +
    ".sl-graficas svg{display:block;touch-action:pan-y}" +
    ".sl-tit{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:8px}" +
    ".sl-tit h3{margin:0}" +
    ".sl-sw{display:inline-block;width:12px;height:3px;border-radius:2px;margin-right:5px;vertical-align:middle}" +
    ".sl-nota{font-size:12px;color:var(--text-muted);margin-top:12px;line-height:1.5}";

  function montar() {
    if (document.getElementById("sl-estilos")) return;
    var st = document.createElement("style"); st.id = "sl-estilos"; st.textContent = CSS; document.head.appendChild(st);
    var v = document.getElementById("vista-salud");
    if (!v) return;
    v.innerHTML =
      '<section>' +
        '<div class="seccion-titulo"><h2>Salud</h2></div>' +
        '<div class="sl-cab">' +
          '<div class="filtros" id="sl-periodos">' + PERIODOS.map(function (p) { return '<button type="button" data-p="' + p.id + '">' + p.nombre + "</button>"; }).join("") + "</div>" +
          '<div class="nav-semana"><button type="button" id="sl-prev" aria-label="Periodo anterior">&larr;</button>' +
          '<span class="rango" id="sl-rango"></span>' +
          '<button type="button" id="sl-next" aria-label="Periodo siguiente">&rarr;</button></div>' +
        "</div>" +
        '<div class="stats-grid" id="sl-tiles"></div>' +
      "</section>" +
      '<section><div class="sl-graficas">' +
        '<div class="grafica-card"><div class="sl-tit"><h3>Sueño por noche</h3><span class="feedback-rango" id="sl-g-sueno-sub"></span></div><div id="sl-g-sueno"></div></div>' +
        '<div class="grafica-card"><div class="sl-tit"><h3>VFC (variabilidad cardíaca)</h3><span id="sl-g-vfc-ley"></span></div><div id="sl-g-vfc"></div></div>' +
        '<div class="grafica-card"><div class="sl-tit"><h3>Pulso en reposo</h3></div><div id="sl-g-fcr"></div></div>' +
        '<div class="grafica-card"><div class="sl-tit"><h3>Aptitud, fatiga y forma</h3><span id="sl-g-carga-ley"></span></div><div id="sl-g-carga"></div></div>' +
      "</div>" +
      '<p class="sl-nota">VFC más alta y pulso en reposo más bajo de lo habitual suelen indicar buena recuperación. Forma muy negativa (por debajo de −30) indica mucha fatiga acumulada. Datos de tu Suunto vía intervals.icu.</p>' +
      "</section>";

    document.getElementById("sl-periodos").addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      periodo = b.dataset.p; offset = 0;
      try { localStorage.setItem("lop-salud-periodo", periodo); } catch (er) {}
      pintar();
    });
    document.getElementById("sl-prev").addEventListener("click", function () { offset++; pintar(); });
    document.getElementById("sl-next").addEventListener("click", function () { if (offset > 0) { offset--; pintar(); } });
    var t = null;
    window.addEventListener("resize", function () { clearTimeout(t); t = setTimeout(function () { if (visible) pintar(); }, 200); });
  }

  function pintar() {
    if (!visible || !document.getElementById("sl-tiles")) return;
    document.querySelectorAll("#sl-periodos button").forEach(function (b) { b.classList.toggle("activo", b.dataset.p === periodo); });
    var r = rango(periodo, offset), ant = rango(periodo, offset + 1);
    document.getElementById("sl-rango").textContent = r.etiqueta;
    document.getElementById("sl-next").disabled = offset === 0;

    var a = resumen(r), b = resumen(ant);
    var tiles = [
      ["Sueño medio", hm(a.sueno), delta(a.sueno, b.sueno, { fmt: deltaMin, mejorSube: true, umbral: 300 })],
      ["Nota de sueño", r0(a.notaSueno), delta(a.notaSueno, b.notaSueno, { mejorSube: true })],
      ["Noches < 7 h", a.noches ? a.cortas + " de " + a.noches : "-", ""],
      ["VFC media", a.vfc != null ? r0(a.vfc) + " ms" : "-", delta(a.vfc, b.vfc, { u: " ms", mejorSube: true })],
      ["Pulso en reposo", a.fcr != null ? r0(a.fcr) + " ppm" : "-", delta(a.fcr, b.fcr, { u: " ppm", mejorSube: false })],
      ["Aptitud", r0(a.aptFin), a.aptFin != null && a.aptIni != null ? '<span class="' + (a.aptFin - a.aptIni >= 0.5 ? "sl-bien" : a.aptFin - a.aptIni <= -0.5 ? "sl-mal" : "") + '">' + conSigno(a.aptFin - a.aptIni) + "</span> en el periodo" : ""],
      ["Fatiga media", r0(a.fatiga), delta(a.fatiga, b.fatiga, {})],
      ["Forma media", a.forma != null ? conSigno(a.forma).replace("±", "") : "-", a.forma == null ? "" : a.forma > 5 ? "fresco" : a.forma >= -10 ? "neutro" : a.forma >= -30 ? "cargando bien" : "mucha fatiga"]
    ];
    document.getElementById("sl-tiles").innerHTML = tiles.map(function (t) {
      return '<div class="stat-tile"><div class="etiqueta">' + t[0] + '</div><div class="valor mono">' + t[1] + "</div>" + (t[2] ? '<div class="sl-sub">' + t[2] + "</div>" : "") + "</div>";
    }).join("");

    var agrupar = r.dias.length > 100;
    var sueno = serie(r, "sueno_s", agrupar);
    document.getElementById("sl-g-sueno-sub").textContent = agrupar ? "media semanal · línea = 7 h" : "línea = 7 h";
    grafica(document.getElementById("sl-g-sueno"), {
      titulo: "Sueño", barras: true, referencia: 7 * 3600,
      series: [{ puntos: sueno, colorFn: function (v) { return v < 7 * 3600 ? "var(--warning)" : "var(--accent-2)"; } }],
      fmt: hm, fmtEje: function (v) { return Math.round(v / 3600) + "h"; }
    });

    var vfc = serie(r, "vfc", agrupar);
    var vfcSeries = [{ nombre: "VFC", puntos: vfc, color: "var(--good)" }];
    if (!agrupar && r.dias.length > 7) {
      var todos = r.dias.map(function (f) { return f; });
      var movil = todos.map(function (f, i) {
        var ventana = [];
        for (var j = 0; j < 7; j++) ventana.push(iso(sumarDias(r.ini, i - j)));
        return { f: f, v: media(valores(ventana, "vfc")) };
      });
      vfcSeries.push({ nombre: "Media 7 d", puntos: movil, color: "var(--text-secondary)", fino: true, discontinua: true });
      document.getElementById("sl-g-vfc-ley").innerHTML = leyenda([["Diaria", "var(--good)"], ["Media 7 días", "var(--text-secondary)"]]);
    } else {
      document.getElementById("sl-g-vfc-ley").innerHTML = agrupar ? '<span class="feedback-rango">media semanal</span>' : "";
    }
    grafica(document.getElementById("sl-g-vfc"), { titulo: "VFC", minSpan: 12, series: vfcSeries, fmt: function (v) { return Math.round(v) + " ms"; } });

    grafica(document.getElementById("sl-g-fcr"), {
      titulo: "Pulso en reposo", minSpan: 8,
      series: [{ nombre: "Pulso", puntos: serie(r, "fc_reposo", agrupar), color: "var(--accent)" }],
      fmt: function (v) { return Math.round(v) + " ppm"; }
    });

    document.getElementById("sl-g-carga-ley").innerHTML = leyenda([["Aptitud", "var(--slate)"], ["Fatiga", "var(--warning)"], ["Forma", "var(--good)"]]);
    grafica(document.getElementById("sl-g-carga"), {
      titulo: "Aptitud, fatiga y forma", cero: true, minSpan: 30,
      series: [
        { nombre: "Aptitud", puntos: serie(r, "aptitud", agrupar), color: "var(--slate)" },
        { nombre: "Fatiga", puntos: serie(r, "fatiga", agrupar), color: "var(--warning)", fino: true },
        { nombre: "Forma", puntos: serie(r, "forma", agrupar), color: "var(--good)" }
      ]
    });
  }

  // ---------- arranque ----------
  document.addEventListener("lop-vista", function (e) {
    visible = e.detail === "salud";
    if (visible) { montar(); pintar(); }
  });

  document.addEventListener("DOMContentLoaded", function () {
    if (!window.claude || typeof window.claude.use !== "function") return;
    window.claude.use("db").then(function (db) {
      if (!db) return;
      montar();
      db.collection("bienestar").orderBy("fecha", "desc").limit(800).onSnapshot(function (snap) {
        var nuevo = {};
        snap.docs.forEach(function (d) { var x = d.data(); if (x && x.fecha) nuevo[x.fecha] = x; });
        porFecha = nuevo;
        pintar();
      });
    });
  });
})();
