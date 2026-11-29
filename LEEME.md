# LØP · app para ordenador y móvil

Web: https://danisanchezrodriguez98-byte.github.io/lop/

## Qué hay en esta carpeta
| Archivo | Para qué sirve |
|---|---|
| `index.html` | La app: Inicio, Semana, Programación, Biblioteca y Salud |
| `js/config.js` | Los dos datos públicos de conexión con Supabase |
| `js/lop-datos.js` | Conexión con Supabase: cuentas, datos y fotos |
| `js/lop-intervals.js` | Trae entrenos y bienestar de intervals.icu |
| `js/lop-reloj.js` | Manda los entrenos de los próximos 7 días a intervals.icu (y de ahí al reloj) |
| `js/lop-editor.js` | Editor de entrenos por pasos, biblioteca, mover/copiar días, bloque y previsto vs realizado |
| `js/lop-fuerza.js` | Fuerza: ejercicios por bloques, registro de pesos e histórico |
| `js/lop-salud.js` | Pestaña Salud: periodos y gráficas |
| `supabase/schema.sql` | Estructura de la base de datos (ya creada en Supabase) |
| `manifest.webmanifest`, `sw.js`, `icons/` | Lo que permite instalarla en el móvil como una app |

## Publicar
Se publica sola con GitHub Pages al subir los cambios a la rama `main` del repositorio.

## Instalarla en el móvil
- **iPhone (Safari)**: abre la web → Compartir → **Añadir a pantalla de inicio**.
- **Android (Chrome)**: abre la web → menú ⋮ → **Instalar app**.

## Seguridad
- Cada uno solo puede ver y cambiar sus propios datos (reglas en `schema.sql`).
- La clave de `config.js` es pública y puede ir en la app. La **service_role / secret key** nunca va en ningún archivo.
- Este repositorio es público: no subir claves ni datos personales.
