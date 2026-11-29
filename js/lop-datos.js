/*
 * LØP · capa de datos
 * Conecta la página con Supabase: inicio de sesión, base de datos (tabla "docs")
 * y fotos (bucket "fotos"). Ofrece a la página la misma forma de trabajar que tenía
 * en Claude: window.claude.use("db") y window.claude.use("assets").
 */
(function () {
  "use strict";

  var cfg = window.LOP_CONFIG || {};
  var sb = null;
  var usuario = null;
  var arrancado = false;
  var esperando = [];

  function listo() { return new Promise(function (res) { if (usuario) res(); else esperando.push(res); }); }

  // ---------- utilidades ----------
  function congelar(o) {
    if (o && typeof o === "object") { Object.keys(o).forEach(function (k) { congelar(o[k]); }); Object.freeze(o); }
    return o;
  }
  function fusionar(base, cambios) {
    var out = Array.isArray(base) ? base.slice() : Object.assign({}, base || {});
    Object.keys(cambios).forEach(function (k) {
      var v = cambios[k];
      if (v && typeof v === "object" && v.__delete__ === true) { delete out[k]; return; }
      if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) {
        out[k] = fusionar(out[k], v);
      } else {
        out[k] = v;
      }
    });
    return out;
  }
  function campoJson(campo) { return "data->>" + campo; }

  // ---------- avisos en tiempo real (un solo canal, cada consulta se refresca) ----------
  var oyentes = [];
  var canal = null;
  function abrirCanal() {
    if (canal) return;
    canal = sb.channel("docs-" + usuario.id)
      .on("postgres_changes", { event: "*", schema: "public", table: "docs", filter: "user_id=eq." + usuario.id }, function (payload) {
        var col = (payload.new && payload.new.coleccion) || (payload.old && payload.old.coleccion);
        oyentes.forEach(function (o) { if (!col || o.coleccion === col) o.refrescar(); });
      })
      .subscribe();
  }

  // ---------- consultas ----------
  function Consulta(coleccion, filtros, orden, limite) {
    this.coleccion = coleccion; this.filtros = filtros || []; this.orden = orden || null; this.limite = limite || null;
  }
  Consulta.prototype.where = function (campo, op, valor) {
    return new Consulta(this.coleccion, this.filtros.concat([[campo, op, valor]]), this.orden, this.limite);
  };
  Consulta.prototype.orderBy = function (campo, dir) {
    return new Consulta(this.coleccion, this.filtros, { campo: campo, asc: dir !== "desc" }, this.limite);
  };
  Consulta.prototype.limit = function (n) { return new Consulta(this.coleccion, this.filtros, this.orden, n); };
  Consulta.prototype._ejecutar = function () {
    var q = sb.from("docs").select("id,data").eq("user_id", usuario.id).eq("coleccion", this.coleccion);
    this.filtros.forEach(function (f) {
      var c = campoJson(f[0]), v = f[2];
      if (f[1] === ">=") q = q.gte(c, v);
      else if (f[1] === "<=") q = q.lte(c, v);
      else if (f[1] === ">") q = q.gt(c, v);
      else if (f[1] === "<") q = q.lt(c, v);
      else if (f[1] === "==" || f[1] === "eq") q = q.eq(c, v);
      else if (f[1] === "!=") q = q.neq(c, v);
    });
    if (this.orden) q = q.order(campoJson(this.orden.campo), { ascending: this.orden.asc });
    q = q.limit(this.limite || 2000);
    return q.then(function (r) {
      if (r.error) throw r.error;
      return { docs: (r.data || []).map(function (row) { var d = congelar(row.data || {}); return { id: row.id, data: function () { return d; } }; }) };
    });
  };
  Consulta.prototype.get = function () { return this._ejecutar(); };
  Consulta.prototype.onSnapshot = function (cb, err) {
    var self = this, vivo = true, temporizador = null;
    function refrescar() {
      clearTimeout(temporizador);
      temporizador = setTimeout(function () {
        self._ejecutar().then(function (snap) { if (vivo) cb(snap); }).catch(function (e) { if (vivo && err) err(e); });
      }, 120);
    }
    var oyente = { coleccion: this.coleccion, refrescar: refrescar };
    oyentes.push(oyente);
    abrirCanal();
    self._ejecutar().then(function (snap) { if (vivo) cb(snap); }).catch(function (e) { if (vivo && err) err(e); });
    return function () { vivo = false; oyentes = oyentes.filter(function (o) { return o !== oyente; }); };
  };

  // ---------- documentos ----------
  function Documento(ruta) {
    var partes = ruta.split("/");
    this.coleccion = partes[0]; this.id = partes.slice(1).join("/");
  }
  Documento.prototype.get = function () {
    var self = this;
    return sb.from("docs").select("data").eq("user_id", usuario.id).eq("coleccion", this.coleccion).eq("id", this.id).maybeSingle()
      .then(function (r) { if (r.error) throw r.error; var d = r.data ? r.data.data : null; return { exists: !!d, id: self.id, data: function () { return d; } }; });
  };
  Documento.prototype.set = function (data) {
    var self = this;
    return sb.from("docs").upsert({ user_id: usuario.id, coleccion: this.coleccion, id: this.id, data: data, updated_at: new Date().toISOString() })
      .then(function (r) { if (r.error) throw r.error; avisarLocal(self.coleccion); });
  };
  Documento.prototype.update = function (cambios) {
    var self = this;
    return this.get().then(function (snap) {
      if (!snap.exists) { var e = new Error("El documento no existe"); e.code = "invalid_argument"; throw e; }
      return self.set(fusionar(snap.data(), cambios));
    });
  };
  Documento.prototype.delete = function () {
    var self = this;
    return sb.from("docs").delete().eq("user_id", usuario.id).eq("coleccion", this.coleccion).eq("id", this.id)
      .then(function (r) { if (r.error) throw r.error; avisarLocal(self.coleccion); });
  };
  // por si el aviso en tiempo real tarda: refresca ya las vistas de esa colección
  function avisarLocal(col) { oyentes.forEach(function (o) { if (o.coleccion === col) o.refrescar(); }); }

  var dbNs = {
    collection: function (nombre) { return new Consulta(nombre); },
    doc: function (ruta) { return new Documento(ruta); }
  };

  // ---------- fotos (Supabase Storage, bucket "fotos") ----------
  window.LOP_URL_ASSET = function (ruta) {
    if (!ruta) return null;
    return sb.storage.from("fotos").getPublicUrl(ruta).data.publicUrl;
  };
  var assetsNs = {
    upload: function (blob, opciones) {
      var tipo = (opciones && opciones.type) || blob.type || "image/jpeg";
      var ext = tipo === "image/png" ? "png" : tipo === "image/webp" ? "webp" : "jpg";
      var ruta = usuario.id + "/" + Date.now() + "-" + Math.random().toString(36).slice(2, 8) + "." + ext;
      return sb.storage.from("fotos").upload(ruta, blob, { contentType: tipo, upsert: false }).then(function (r) {
        if (r.error) { var e = new Error(r.error.message); e.code = /size|large/i.test(r.error.message) ? "too_large" : "upstream_error"; throw e; }
        return { id: ruta, url: window.LOP_URL_ASSET(ruta), sizeBytes: blob.size, contentType: tipo };
      });
    },
    delete: function (ruta) {
      return sb.storage.from("fotos").remove([ruta]).then(function (r) { if (r.error) throw r.error; return { deleted: true }; });
    },
    list: function () { return Promise.resolve({ assets: [], usage: {} }); }
  };

  // lo que la página pide con window.claude.use(...)
  window.claude = {
    use: function (nombre) {
      return listo().then(function () {
        if (nombre === "db") return dbNs;
        if (nombre === "assets") return assetsNs;
        return null;
      });
    }
  };

  // ---------- perfil inicial para usuarios nuevos ----------
  function asegurarPerfil(nombre) {
    var doc = new Documento("perfil/yo");
    return doc.get().then(function (snap) {
      if (snap.exists) return;
      return doc.set({
        nombre: nombre || (usuario.email || "").split("@")[0],
        lema: "", bio: "",
        zonas: [], ritmos: [], objetivos: [], marcas: [], temporada: [],
        fc_estimada: true
      });
    });
  }

  // ---------- pantalla de acceso ----------
  var modoAlta = false;
  function $(id) { return document.getElementById(id); }
  function mensaje(t, error) { var m = $("login-msg"); m.textContent = t || ""; m.classList.toggle("error", !!error); }
  function mostrarLogin() { $("pantalla-login").hidden = false; }
  function entrar(user, nombreNuevo) {
    usuario = user;
    window.LOP_USUARIO = { id: user.id, email: user.email };
    $("pantalla-login").hidden = true;
    asegurarPerfil(nombreNuevo).catch(function () {}).then(function () {
      esperando.splice(0).forEach(function (r) { r(); });
      if (!arrancado && typeof window.LOP_ARRANCAR === "function") { arrancado = true; window.LOP_ARRANCAR(); }
    });
  }
  window.LOP_SALIR = function () { sb.auth.signOut().then(function () { location.reload(); }); };

  document.addEventListener("DOMContentLoaded", function () {
    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_KEY || /PEGA_AQUI/.test(cfg.SUPABASE_URL)) {
      mostrarLogin();
      mensaje("Falta configurar la conexión (js/config.js).", true);
      $("login-btn").disabled = true;
      return;
    }
    sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

    $("login-modo").addEventListener("click", function () {
      modoAlta = !modoAlta;
      $("login-btn").textContent = modoAlta ? "Crear cuenta" : "Entrar";
      $("login-modo").textContent = modoAlta ? "Ya tengo cuenta" : "¿Primera vez? Crear cuenta";
      $("login-nombre").hidden = !modoAlta; $("login-nombre-lbl").hidden = !modoAlta;
      $("login-pass").setAttribute("autocomplete", modoAlta ? "new-password" : "current-password");
      mensaje("");
    });
    $("login-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var email = $("login-email").value.trim(), pass = $("login-pass").value, nombre = $("login-nombre").value.trim();
      $("login-btn").disabled = true;
      mensaje(modoAlta ? "Creando cuenta…" : "Entrando…");
      var op = modoAlta ? sb.auth.signUp({ email: email, password: pass, options: { data: { nombre: nombre } } })
                        : sb.auth.signInWithPassword({ email: email, password: pass });
      op.then(function (r) {
        if (r.error) throw r.error;
        if (!r.data.session) { mensaje("Te hemos enviado un email para confirmar la cuenta. Ábrelo y luego entra aquí."); return; }
        entrar(r.data.user, nombre);
      }).catch(function (err) {
        var t = (err && err.message) || "";
        if (/Invalid login/i.test(t)) t = "Email o contraseña incorrectos.";
        else if (/already registered/i.test(t)) t = "Ese email ya tiene cuenta. Pulsa \"Ya tengo cuenta\".";
        else if (/Signups not allowed|disabled/i.test(t)) t = "Las altas nuevas están cerradas.";
        mensaje(t || "No se pudo completar. Prueba otra vez.", true);
      }).then(function () { $("login-btn").disabled = false; });
    });

    sb.auth.getSession().then(function (r) {
      var ses = r.data && r.data.session;
      if (ses) entrar(ses.user); else mostrarLogin();
    });
  });
})();
