# LØP · app para ordenador y móvil

## Qué hay en esta carpeta

| Archivo | Para qué sirve |
|---|---|
| `index.html` | La app: Inicio, Semana, Programación, Biblioteca y Salud |
| `migrar.html` | Página para cargar en tu cuenta los datos del LØP antiguo (solo se usa una vez) |
| `js/config.js` | Los dos datos de conexión con Supabase |
| `js/lop-datos.js` | La conexión con Supabase: cuentas, datos y fotos |
| `js/lop-editor.js` | Editor de entrenos por pasos, biblioteca de sesiones, mover/copiar días, editar el bloque y previsto vs realizado |
| `js/lop-fuerza.js` | Fuerza: ejercicios por bloques, catálogo de ejercicios, registro de pesos serie a serie, sugerencia de carga e histórico |
| `supabase/schema.sql` | Lo que hay que ejecutar una vez en Supabase para crear la base de datos |
| `manifest.webmanifest`, `sw.js`, `icons/` | Lo que permite instalarla en el móvil como una app |
| `../migracion/` | Copia de tus datos actuales y tus fotos |

## Puesta en marcha (una sola vez)

1. **Supabase → SQL Editor → New query**: pega todo `supabase/schema.sql` y pulsa **Run**.
2. Pon la Project URL y la clave pública en `js/config.js` (Claude lo hace por ti).
3. **Publicar**: sube la carpeta `app` a GitHub y conéctala a Vercel (Claude te guía).
4. Entra en la dirección de Vercel, pulsa **"¿Primera vez? Crear cuenta"** y regístrate.
5. Abre `/migrar.html`, elige `migracion/lop_export.json`, tu foto de perfil y tu portada, y pulsa **Cargar en mi cuenta**.
6. Cuando tu amigo haya creado su cuenta, en **Supabase → Authentication → Sign In / Providers** desactiva **"Allow new users to sign up"** para que nadie más pueda registrarse.

## Instalarla en el móvil

- **iPhone (Safari)**: abre la dirección → botón Compartir → **Añadir a pantalla de inicio**.
- **Android (Chrome)**: abre la dirección → menú ⋮ → **Instalar app** o **Añadir a pantalla de inicio**.

## Seguridad

- Cada uno solo puede ver y cambiar sus propios datos y fotos (reglas en `schema.sql`).
- La clave de `config.js` es pública y puede ir en la app. La **service_role / secret key** no debe ponerse nunca en ningún archivo.
