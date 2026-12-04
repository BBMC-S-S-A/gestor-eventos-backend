# GESTEK: plan de trabajo priorizado

Fecha: 2026-12-02. Base: informes `datos`, `flujos`, `ui_panel`, `ui_publico`, `externos` y `login` (origin/main de los dos repos), con los veredictos del verificador. Ningún repo se modificó durante la auditoría.

Rutas: `be/` = gestor-eventos-backend, `fe/` = gestor-eventos-frontend.


> **Estado al 3-dic-2026 (actualizado tras los despliegues)**
>
> - **Fase 0 terminada, fusionada y desplegada en cPanel** (backend `7428131`, frontend `deploy` desde `6f43416`):
>   - Backend: #135 (página con IA por MCP), #136 (D-03), #137 (D-05), #139 (FL-05), #140 (L4), #141 (FL-03), #138 (D-01, D-02, D-04, D-08, D-12 y las fugas por código en sub-eventos, panel del capitán y /acreditar), #142 (este plan).
>   - Frontend: #145 (página con IA), #146 (FL-03), #147, #148 (marca con enlaces seguros), #149 (L1-A, sistema visual base).
> - **Hecho fuera del plan original:**
>   - **Tema de la página pública** (backend #143, frontend #150): el diseño que no son datos (barra, aviso «Ver mi entrada», logo, fondo, animaciones, boletas, pie, escarapelas) es un JSON validado en el servidor, editable en Modo desarrollador y por MCP (`ver_catalogo_diseno`, `ver_tema_pagina`, `editar_tema_pagina`, `publicar_tema_pagina`). Esquema para IAs en `docs/TEMA-PAGINA.md`. Sin migración (`page_json.tema`).
>   - **Casos de éxito y piezas del inicio** salen de una sola lista curada por GESTEK (backend #144/#145, frontend #151/#153) y el caso FESTECH.
>   - **Hotfix de login** (frontend #152): el build de producción llevaba `VITE_AUTH_PROPIA=true` (de #131, nunca desplegado) y el backend de cPanel no tiene `AUTH_PROPIA` ni `JWT_SECRET`, así que «Continuar con Google» pedía `/auth/google` y respondía 401. Se apagó; el login vuelve a ir por Supabase.
> - **Pendiente inmediato (acciones que bloquean):**
>   - **Encender la identidad propia** (quita el «Ir a … supabase.co» de la pantalla de Google, sección 2): (1) comprobar que las cuentas están migradas a MySQL, (2) añadir en Google Cloud la URI `https://api.gestekeventost.dpdns.org/auth/google/callback` al cliente OAuth sin quitar la de Supabase, (3) poner `JWT_SECRET` (64 caracteres al azar) y `AUTH_PROPIA=true` en Application Manager de cPanel y reiniciar, (4) comprobar `/health`, (5) `VITE_AUTH_PROPIA=true` en `.env.production` y desplegar. Volver atrás: apagar el del frontend.
>   - **Sembrar FESTECH en producción:** `scripts/sembrar-festech.js` (escribe en la base real; no corre al desplegar). Hoy `/eventos/publicos/casos` devuelve vacío.
>   - **Rotar `GEMINI_API_KEY`**: se mostró en una sesión de trabajo al revisar las variables de cPanel.
> - **Encontrado en la revisión y pendiente** (se suma a la Fase 2):
>   - [MEDIA] El panel del capitán devuelve sin tapar los campos `documento` de `equipo.respuestas` (`routes/equipoTorneo.js`); al taparlo, `PUT /:codigo/ficha` debe ignorar el documento enmascarado (como `/acreditar`).
>   - [BAJA] `/acreditar/:codigo` devuelve sin tapar `email` y `telefono` de la cuadrilla.
>   - [BAJA] El límite de reenvíos de boleta vive en memoria de cada proceso.
>   - [BAJA] `InscripcionSesionModal` pide el prellenado en cada tecla: añadir debounce.
>   - [BAJA] Tema v2: el diseño de la agenda y del calendario no está en el esquema porque ninguna pantalla de agenda lee el tema; la barra fija de compra del móvil toma el texto del botón pero no su forma.
> - **Siguiente:** L1-B (Configuración / Organización) y el resto de la Fase 1 en paralelo.

## 0. Resumen ejecutivo

1. **Lo primero de todo (Fase 0):** cuatro fugas de datos altas confirmadas: enumeración del padrón (D-01), `page_json` completo en la landing pública (D-02), IDOR de torneos (D-03) y robo de boletas en `/reservar` (D-04). Son cuatro arreglos S en el backend que se pueden hacer en paralelo en un día.
2. **Hotfix recomendado en Fase 0:** en producción hay dos flujos rotos que bloquean el alta de usuarios. Los usuarios nuevos no tienen fila en `profiles`, así que su primer «Crear evento» falla (FL-05/L1). Y Completar perfil escribe en Supabase con una anon key inválida (FL-03). Los incluyo junto a las fugas porque no tocan los mismos archivos y sin ellos nadie nuevo puede usar el producto. Si el cliente prefiere su orden estricto, se pueden pasar al inicio de la Fase 1.
3. **Fase 1 (orden del cliente):** UI del panel, de la landing GESTEK y de la app móvil (PWA). Incluye el flujo de Configuración/Organización, que es a la vez UI y datos: ahí está la confusión que reporta el cliente («al crear un correo piensan que están creando el proyecto desde ese usuario»).
4. **Fase 2:** fugas medias y bajas, Habeas Data, invitaciones y errores crudos de la base.
5. **Fase 3:** quitar Supabase, Vercel, Neon y terceros, y adaptar todo a cPanel. Depende de que termine la migración de cuentas y de acciones del usuario en cPanel y Google Cloud.

Neon no aparece en ningún sitio del código. De Vercel solo quedan comentarios y documentación. Supabase sigue activo en el frontend (perfil, marca, subidas de archivos) y en el backend (variables obligatorias, tokens de Supabase aceptados, scripts).

## 1. Ajustes tras la verificación

No se refutó ningún hallazgo. Severidades corregidas según los veredictos:

| ID | Informe | Nueva | Motivo |
|---|---|---|---|
| D-01 | alta | alta en `/prellenar`; media en `/invitacion-pendiente` y `/prellenar-boleta` | `/invitaciones` no está afectado (un 404 sí cuenta) |
| FL-02 | alta | media | El registro sí detecta la invitación si se usa el mismo correo. El fallo está en Google, en otro correo y en el texto del correo |
| FL-06 | alta | media | Confunde, pero no hay fuga ni cobro indebido |
| UI-02 | alta | media | La pantalla ya dice que los equipos son por evento. Es una mejora de UX y de modelo |
| UI-04 | alta | media | El incumplimiento AA es real, pero las cifras exactas no coinciden y no rompe ningún flujo |
| P02, P03, P05 | alta | media | Casos límite o de presentación |
| EXT-02 | alta | media, pero **bloqueante** de EXT-01 | Está latente porque el router está apagado. Además falta un `ARCHIVOS_URL_BASE` absoluto |
| EXT-04 | alta | media | Es una hipótesis. El bundle publicado ya usa `/auth/google` |
| EXT-05 | alta | media | Hoy la API arranca. Al arreglarlo hay que quitar también `porSupabase` |
| L4 | alta | media | `/health` ya expone las banderas. Solo falta `google_login` |
| L3 | — | alta | La parte de «subida anónima pública» la confirma EXT-01 (política 0077 de `form-uploads`), no L3 |

Hallazgos que hablan de lo mismo y se tratan juntos:
- Marca y perfil en Supabase: FL-03 = EXT-03 = L2 = D-06.
- Subidas a Supabase Storage: EXT-01 = L3 (+ D-06).
- Perfiles inexistentes: FL-05 = L1.
- Google vuelve siempre a `/inicio`: EXT-10 = L5.
- Errores crudos de la base: D-12 = FL-13.
- CSP: P01, EXT-12, P26, D-11.
- Supabase en el bundle: P04 = EXT-09 = L7.

## 2. El problema del login con «Ir a … supabase.co»

**Qué es esa pantalla.** Es la pantalla de elección de cuenta de Google. Cuando la marca de la app OAuth no está verificada, Google muestra el dominio del `redirect_uri`. En el flujo viejo (Supabase Auth) el redirect era `https://yopontbwgdybfsniqawz.supabase.co/auth/v1/callback`, y por eso salía «ir a yopontbwgdybfsniqawz.supabase.co».

**Qué hay hoy en el código.** `VITE_AUTH_PROPIA=true` entró el 2-dic en `fe42c64`. El bundle de la rama `deploy` (compilado hoy a las 04:27 UTC desde `16658be`, `index-TaxQ-Lcb.js`) ya usa la identidad propia: el botón de Google llama a `GET /auth/google?destino=…` del backend, que arma la URL de Google con `GOOGLE_AUTH_REDIRECT`. Supabase no debería aparecer en ese camino.

**Por qué puede seguir apareciendo (en orden de probabilidad):**
1. **La PWA o la pestaña tienen el bundle viejo.** `fe/vite.config.js:33` usa `registerType: 'prompt'` y `fe/src/sw.js` precachea `index.html`. La app instalada sigue con el bundle de Supabase hasta que el usuario pulse «Actualizar» (L8, EXT-04).
2. **cPanel todavía no desplegó** el último commit de la rama `deploy`.
3. **Configuración del backend o de Google:** `GOOGLE_AUTH_REDIRECT` en cPanel apunta a Supabase, o `GOOGLE_CLIENT_ID` es el cliente viejo de Supabase. `be/CONFIGURAR.md:105` dice, por error, que debe ser «el de Supabase, idéntico» (L11).
4. **Ya con el flujo nuevo** Google mostrará «ir a api.gestekeventost.dpdns.org» hasta que la pantalla de consentimiento del cliente «GESTEK backend» tenga el nombre GESTEK, el logo y el dominio autorizado verificados.

**Cómo comprobarlo (5 minutos, lo hace el usuario o un agente con red):**
- `curl -s https://api.gestekeventost.dpdns.org/health`: debe traer `banderas.AUTH_PROPIA=true`.
- `curl -s 'https://api.gestekeventost.dpdns.org/auth/google?destino=/inicio'`:
  - 404: `AUTH_PROPIA` está apagado en el backend.
  - 503: faltan `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` o `GOOGLE_AUTH_REDIRECT`.
  - 200 `{url}`: revisar que el `redirect_uri` sea `https://api.gestekeventost.dpdns.org/auth/google/callback`.
- `curl -s https://gestekeventost.dpdns.org/ | grep -o 'assets/index-[^"]*'`: debe ser `index-TaxQ-Lcb.js` o uno más nuevo.
- En el móvil: abrir la PWA y pulsar «Actualizar», o borrar los datos del sitio, y volver a probar.

**Arreglo:** lote L0-E (diagnóstico en `/health`), lote L1-F1 (forzar la actualización del SW una vez), acciones del usuario U-1 y U-2, y lote L3-C (quitar Supabase del bundle).

**MCP:** el conector `https://api.gestekeventost.dpdns.org/mcp` funciona: `ver_mi_perfil` respondió en vivo. Su OAuth usa el dominio propio y no pasa por Supabase. `listar_eventos` encuentra «Legends Never Die — Tributo a Juice WRLD» (id `a7ada108-3a07-4fd3-8582-23102c68a084`, publicado). Hay que corregir el flujo de conexión del MCP con Google (L5, lote L1-H) y fijar `BACKEND_URL` (L10).

## 3. Reglas para todos los lotes

- Una rama y un PR por lote. Nada de cambios fuera de la lista de archivos del lote; si hace falta tocar otro archivo, se coordina antes.
- Backend: `npm test` (`node --test "test/**/*.test.js"`), con un test nuevo por cada arreglo de seguridad que cubra el caso de ataque.
- Frontend: `npm test`, `npm run build` sin errores y capturas con Playwright a 390 px y 1280 px, modo claro y oscuro, `deviceScaleFactor: 1`. Los scripts de captura viven fuera del repo y usan un mock de la API.
- Textos en español con tuteo, sin voseo ni anglicismos (glosario: Boleta, Asistente, Dueño, Analítica, Página del evento).
- Ningún lote pone `error.message` de la base en una respuesta nueva.
- Los lotes marcados **[PARALELO]** dentro de una fase no comparten archivos. Los marcados **[DESPUÉS DE X]** esperan a que X esté mergeado.

## 4. Fase 0: fugas altas y bloqueos de alta (primero de todo)

### L0-A: Endpoints públicos sin fugas [PARALELO] (S-M)
Hallazgos: D-01, D-02, D-04, D-08 (y D-12 solo en este archivo).
Archivos: `be/config/security.js`, `be/routes/eventos.publicos.js`, `be/lib/yaEstabaRegistrado.js`, `be/lib/eventoSitio.js` (o un helper nuevo `be/lib/pageJsonPublico.js`), tests nuevos en `be/test/`.
Cambios:
- Crear `enumLimiter` **sin** `skipSuccessfulRequests` (10 cada 15 min por IP+slug) y aplicarlo a `/slug/:slug/prellenar`, `/prellenar-boleta`, `/invitacion-pendiente` y `/ticket/:codigo`. Pedir Turnstile en `/prellenar`. Corregir el comentario de las líneas 573-590.
- `pageJsonPublico(page_json)`: lista blanca (branding, pages/blocks, navbar, mapa, checkout, pasaporte, puntos, tarjeta_contacto). Usarla en `/slug/:slug` (línea 1804) y en `/ticket/:codigo` (línea 383). No deben salir `documentos`, `padron`, `automatizaciones`, `emails` ni `accesos`.
- `/reservar` con `ya_estaba` en un evento gratuito: no devolver `codigo` ni `id`. Reenviar la boleta al correo registrado y responder `{ya_estaba:true, mensaje:'Te reenviamos tu boleta a tu correo'}`. Devolver el código solo si `req.user.email` coincide y está confirmado.
- `/ticket/:codigo`: enmascarar las respuestas de los campos sensibles y responder errores genéricos.
Aceptación: 11 POST `/prellenar` con cédulas inexistentes desde la misma IP dan 429 en el 11.º. `GET /slug/:slug` no trae ninguna clave fuera de la lista blanca. Repetir `/reservar` con el nombre y el correo de otra persona no devuelve el código.
Pruebas: tests con supertest para los tres casos. Revisar en el frontend que la landing pública y `/mi-ticket` siguen funcionando (vite con mock).

### L0-B: IDOR de torneos [PARALELO] (S)
Hallazgo: D-03.
Archivos: `be/routes/torneos.js`, `be/routes/torneoJurado.js`, test nuevo.
Cambios: en las lecturas de panel, cambiar `sesion()` por `exige(PERMS_TORNEO)` o `assertMiembroActivo`. El jurado sigue entrando por `assertEsJurado`. `cargarTorneo` debe seleccionar columnas explícitas (sin `contacto_email`, `respuestas` ni `ticket_id` para quien no gestiona el torneo).
Aceptación: una cuenta ajena al evento recibe 403 o 404 en `GET /eventos/:id/torneos/:torneoId`. El jurado y los miembros con permiso siguen viendo lo suyo.

### L0-C: IDOR de horarios de la rueda de negocios [PARALELO] (S) — media, pero trivial y del mismo tipo
Hallazgo: D-05.
Archivos: `be/routes/networking.js`, test nuevo.
Cambios: cargar el horario con `networking_expositores!expositor_id(evento_id)` y responder 404 si no pertenece a `:eventoId`, tanto en DELETE como en PATCH.
Aceptación: un DELETE o PATCH sobre el horario de otro evento da 404 y no cambia nada.

### L0-D: Hotfix de alta de usuarios (perfiles) [PARALELO] (S)
Hallazgo: FL-05/L1.
Archivos: `be/modules/auth/servicio.js`, `be/modules/auth/google.js`, `be/modules/perfiles/index.js`, `be/routes/eventos.js` (solo una red de seguridad en POST /eventos), test nuevo.
Cambios: `INSERT IGNORE INTO profiles (id,email,nombre,avatar_url)` en `bd('datos')` al registrarse y al crear una cuenta con Google. Añadir un `asegurarPerfilPropio` memorizado que se llame antes del insert de POST `/eventos` para las cuentas que ya existen sin perfil. Corregir el comentario falso de `perfiles/index.js`.
Aceptación: el test registro → login → POST `/eventos` responde 201.
**Acción del usuario:** ejecutar en MariaDB `SELECT u.id,u.email FROM usuarios u LEFT JOIN profiles p ON p.id=u.id WHERE p.id IS NULL;` antes y después del despliegue. Después debe dar 0 filas, o rellenarlas con el script que entregue el lote.

### L0-E: Diagnóstico de login en /health [PARALELO] (S)
Hallazgos: L4 (media) y diagnóstico de §2.
Archivos: `be/index.js` (solo el bloque de `/health`), `be/test/elHealthDiceQueBanderas.test.js`.
Cambios: añadir `google_login: google.configurado()` y `google_redirect_host` (solo el host) a `/health`.
Aceptación: `/health` trae las dos claves. El usuario corre los `curl` de §2 y comparte el resultado.

### L0-F: Hotfix del frontend de perfil [DESPUÉS DE L0-D] (S)
Hallazgo: FL-03, solo la parte que bloquea el alta (CompletarPerfil).
Archivos: `fe/src/pages/CompletarPerfilPage.jsx`, `be/routes/me.js` (añadir a `allowed`: `empresa`, `empresa_logo_url` validada con `esUrlImagenSegura`, y `branding` con claves permitidas).
Cambios: CompletarPerfil usa `client.patch('/me')` y deja de usar `supabase.from('profiles')`.
Aceptación: un usuario nuevo completa el perfil sin error y los datos aparecen en `profiles` de MariaDB.
Nota: el resto de SettingsPage y MercadoPago va en L1-B, que reutiliza este `PATCH /me` ampliado.

## 5. Fase 1: UI del panel, de la landing GESTEK y de la app móvil

Orden interno: primero L1-A (base visual). Luego, en paralelo: L1-B, L1-C, L1-D1, L1-D2, L1-E, L1-F1, L1-F2 y L1-G. L1-H va al final porque depende de L1-B.

### L1-A: Sistema visual base (M) — primero
Hallazgos: UI-04, UI-10, UI-16 y la base de P03.
Archivos: `fe/src/index.css`, `fe/src/components/ui/Badge.jsx`, componentes nuevos en `fe/src/components/ui/` (`PageHeader.jsx`, `IconButton.jsx`, `StatusBadge.jsx`, `EmptyState.jsx`, `ErrorState.jsx`, `Skeleton.jsx`, `SaveBar.jsx`, `Tabs.jsx` con máscara de desborde y `scrollIntoView` de la pestaña activa), `fe/src/lib/fechas.js` (formateo con `timeZone: evento.timezone || 'America/Bogota'`), `fe/src/lib/formato.js` (`fmtMoneda` y `fmtNumero` con `Intl.NumberFormat('es-CO')`).
Cambios: token `--accent-text` (se puede reutilizar `--color-primary` #7D6316, 4,63:1). Texto oscuro `#15171C` sobre `bg-accent`. `--color-text-3` pasa a ≈#6B675E. Mínimo de 12 px para texto informativo. En `@media (pointer:coarse)`, `min-height: 44px` para `.btn`, `.btn-sm`, `.btn-icon`, `select` e `.input`. Tokens semánticos de estado (info, progreso, ok, alerta, error, neutro); `badge-blue` y `badge-purple` dejan de ser dorados.
Aceptación: contraste AA (≥4,5:1) en el ítem activo del sidebar, en los enlaces dorados y en text-3. En el móvil, la métrica de objetivos táctiles de `panel/metricas.json` baja a menos del 10 % por debajo de 44 px en Clientes y en Mi Espacio. Existe una página de muestra interna o capturas de cada componente.

### L1-B: Configuración / Organización: rediseño y datos reales (L) [DESPUÉS DE L0-F, L1-A] — el caso del cliente
Hallazgos: FL-01 (textos), FL-03/EXT-03/L2/D-06 (resto de escrituras), FL-04, FL-07, FL-08, FL-09, FL-10, FL-15, FL-16, FL-17, UI-01, UI-02.
Archivos: `fe/src/pages/ajustes/AjustesPage.jsx`, `fe/src/pages/settings/SettingsPage.jsx` (partirlo en `ajustes/PerfilSeccion.jsx`, `ajustes/MarcaSeccion.jsx` y `ajustes/SeguridadSeccion.jsx`), `fe/src/components/ui/MercadoPagoConnect.jsx`, `fe/src/hooks/useBranding.js`, `fe/src/context/AuthContext.jsx` (`updatePassword` con `password_actual` y control de `r.ok`; borrar la clave de marca al cerrar sesión; firma `signInWithGoogle(destino)` para L1-H), `be/routes/me.js` (añadir `GET /me/mercadopago` sin secretos), `fe/src/pages/espacio/PerfilOrganizador.jsx` (misma fuente: `profiles`).
Cambios:
- Ninguna llamada `supabase.from(...)` en estos archivos: todo pasa por `PATCH /me` y `GET /me/mercadopago`. El mensaje «guardado» solo sale si la respuesta es correcta.
- Renombrar «Organización» a «Mi cuenta de organizador» con el texto «Esta marca y estas pasarelas se aplican solo a los eventos que tú creas». Si el usuario solo es miembro de eventos ajenos: «Trabajas en N evento(s) de {dueño}; su marca y sus cobros los gestiona {dueño}» (FL-16).
- La marca va primero. El equipo pasa a una lista de solo lectura con el texto «Invitar no crea una cuenta ni una empresa: la persona entra a TU evento con el rol que elijas».
- Campo editable «Nombre de la organización». El texto lateral pasa a «La marca de cuenta es la de por defecto; cada evento puede sobrescribirla en Página → Marca».
- «Mi perfil» se ve en la barra de Ajustes, sin segundo H1 ni segunda navegación. Logros va a Recompensas e Integraciones a Conexiones. Un único formulario de contraseña con «Contraseña actual». `ResetPasswordPage` sigue sin pedirla. Quitar la tarjeta de 2FA.
- Maquetación: sin tarjeta dentro de tarjeta. `PanelInfo` solo desde 2xl. `WhiteLabelTab` con container queries y la vista previa debajo si el contenedor mide menos de 720 px. En el móvil, la barra de apartados con degradado o un `select`.
- `useBranding`: aplicar la marca al panel de verdad, o quitar las frases «Aplicado en tu panel». La clave de localStorage va por `usuario.id`.
Aceptación: guardar el color y el logo y abrir `/explorar/<slug>` de un evento sin marca propia muestra la marca nueva. Cambiar la contraseña con la actual incorrecta da un error visible, y con la correcta permite entrar con la nueva. A 1280×800 y a 390 px no hay desbordes (capturas antes y después de `ajustes-org-desk.png`). La pestaña Red no muestra ninguna petición a `*.supabase.co` desde Ajustes.
Script de datos (incluido en el lote, lo ejecuta el usuario en cPanel): copiar `usuarios.metadata.branding` y `empresa_logo_url` a `profiles` cuando estén vacíos en `profiles`.
Fuera de alcance: el modelo `organizaciones` (FL-01, L). Es una decisión de producto que el cliente tiene que tomar y se planifica aparte.

### L1-C: Lista de eventos, Inicio y Crear evento [PARALELO tras L1-A] (M)
Hallazgos: UI-03, UI-08, UI-11, FL-12, FL-01 (confirmación al crear).
Archivos: `fe/src/pages/events/EventsListPage.jsx`, `fe/src/pages/inicio/InicioPage.jsx`, `fe/src/components/widgets/items/EventosActivosWidget.jsx`, `fe/src/lib/eventoEstado.js` (nuevo, `esActivo()`), `fe/src/pages/events/EventCreatePage.jsx`, `be/routes/eventos.js` (GET `/eventos`: exponer `owner.nombre` y `mi_rol`; no toca POST, que es de L0-D, así que esperar a que L0-D esté mergeado).
Cambios: buscador en su propia fila hasta 2xl; modalidad y categoría en un popover «Filtros (n)». Chip «Tuyo» o «De {dueño} · {rol}» en cada tarjeta. Una sola definición de «activo»; el widget pasa a llamarse «Próximos eventos» y las vendidas no suman eventos cancelados. Crear evento: h1, tres caminos (desde cero, importar PDF, plantilla), ayuda «Escribe el título para continuar» y aviso «Este evento quedará a tu nombre ({email})» si el usuario es miembro de eventos ajenos.
Aceptación: a 1280 px el buscador mide 280 px o más. El saludo y el widget de Inicio dan la misma cifra. Las capturas están en orden.

### L1-D1: Navegación del espacio del evento [PARALELO tras L1-A] (M)
Hallazgos: UI-05, UI-06, UI-07, UI-13, UI-17.
Archivos: `fe/src/pages/events/workspace/EventWorkspace.jsx`, `fe/src/components/layout/TopBar.jsx`, `fe/src/pages/events/workspace/ResumenSection.jsx`, `fe/src/pages/events/tabs/AnalyticsTab.jsx`.
Cambios: tarjeta del evento compacta; Gestbot como botón de 40 px con popover; máscara en el nav cuando hay desborde. Un solo breadcrumb en la barra superior («Mis eventos › {título} › {sección}»). Pestañas con el componente `Tabs` de L1-A. Analítica en español con `fmtNumero`, `ErrorState` con Reintentar y tooltip. Hero compacto sin portada con «Subir portada»; el 5.º KPI ocupa 2 columnas en el móvil.
Aceptación: a 1280×800 se ven todas las secciones del menú o hay un indicador de desborde. Sin breadcrumb doble. Con la API cortada, Analítica muestra Reintentar.

### L1-D2: Pestañas de gestión [PARALELO tras L1-A] (M)
Hallazgos: UI-09, UI-14, UI-15, UI-18, FL-06, UI-02 (modal de invitar).
Archivos: `fe/src/pages/events/tabs/TicketsTab.jsx`, `EquipoTab.jsx`, `StandsTab.jsx`, `ClientesTab.jsx`, `fe/src/pages/events/workspace/comercial/PagosSection.jsx`, `fe/src/components/ui/WompiConnect.jsx`.
Cambios: acciones siempre visibles (botón «Editar» o menú ⋯ de 44 px) y la tarjeta entera clicable. Glosario aplicado. Valores por defecto `?? 0` y `fmtMoneda`. Fila de cliente en el móvil con una segunda línea «General · GT-1000». Si `!soyOwner`, ocultar Wompi y Mercado Pago y mostrar «Las pasarelas de cobro son de la cuenta de {dueño}». En el modal de invitar: evento, rol y permisos, más el texto «no crea una cuenta ni una empresa».
Aceptación: sin «$NaN» ni «undefined». Un colaborador no ve «Conectar Wompi». Capturas a 390 px y 1280 px.

### L1-E: Editor de evento [PARALELO tras L1-A] (M)
Hallazgo: UI-12.
Archivos: `fe/src/pages/events/EventEditPage.jsx`, `fe/src/pages/events/editor/templates.jsx`.
Cambios: índice fijo de secciones; `SaveBar` con «cambios sin guardar» y `beforeunload`; ruta correcta («Entradas y dinero → Pagos»); tuteo.
Aceptación: salir con cambios pide confirmación. `grep -E "pegás|subís|conectá|Cambiá"` en esos archivos no devuelve nada.

### L1-F1: App móvil / PWA: estructura [PARALELO tras L1-A] (M)
Hallazgos: P01 (alta), P05, P08, P09, P12, P14, P22, P27, L8/EXT-04 (forzar la actualización).
Archivos: `fe/index.html`, `fe/public/manifest.webmanifest`, iconos PNG nuevos en `fe/public/` (180, 192, 512, maskable 512, `og.png` de 1200×630), `fe/src/components/layout/AppLayout.jsx`, `fe/src/components/layout/BottomNav.jsx` (nuevo), `fe/src/main.jsx`, `fe/vite.config.js`, `fe/src/hooks/useTitulo.js` (nuevo; las páginas lo adoptan en sus propios lotes).
Cambios:
- **Quitar la meta CSP de `index.html`** (P01) para que solo mande `.htaccess`, que ya permite YouTube, Vimeo y Google Maps. Esto desbloquea los vídeos y mapas de las landings de evento (Legends Never Die).
- `og:image` con URL absoluta; iconos PNG; `start_url: '/inicio?source=pwa'`; sin `orientation`; `theme-color` con media para claro y oscuro.
- Barra inferior `lg:hidden` (Inicio, Eventos, Escanear, Chat, Yo) con `safe-area-inset-bottom`; aviso «Instalar GESTEK» después del 2.º login; `h-dvh`.
- Partir `vendor-qr` en `vendor-qrcode` y `vendor-scanner`. Fuentes: solo Inter y Space Grotesk alojadas en el servidor; las demás bajo demanda en el editor y en la landing del evento.
- Forzar `updateSW(true)` una sola vez con una constante `VERSION_AUTH` comparada con localStorage (solo si no hay escaneos pendientes en la cola). Así la PWA vieja deja de mostrar el login de Supabase.
Aceptación: un iframe de YouTube y uno de Maps cargan en `vite preview` sin `securitypolicyviolation`. Lighthouse PWA reconoce los iconos instalables. Una PWA con el bundle viejo se actualiza sola al abrirse.
Nota: `public/.htaccess` no se toca aquí. Su limpieza va en L3-C.

### L1-F2: Mi boleta y check-in [PARALELO tras L1-A] (M)
Hallazgos: P02, P03, P10, P11.
Archivos: `fe/src/pages/public/MiTicketPage.jsx`, `fe/src/components/public/WalletCard.jsx`, `fe/src/pages/events/tabs/CheckinTab.jsx`, `fe/src/components/ui/QrScanner.jsx`, `fe/src/sw.js` (solo la regla de caché de `/eventos/publicos/ticket/`).
Cambios: guardar la última boleta (localStorage o SWR en el SW) y mostrarla sin conexión con «guardada a las HH:MM». Un solo QR con pantalla completa sobre fondo blanco. Fechas con `lib/fechas.js`. Ocultar los puntos si son null. En el check-in: vibración y sonido distintos para válida e inválida, `wakeLock` mientras el escáner está abierto y botón de linterna.
Aceptación: en modo avión, `/mi-ticket/<código>` muestra el QR guardado. Con el navegador en UTC, un evento a las 20:00 de Bogotá muestra 20:00.
Dependencia: L0-A cambia la respuesta de `/ticket/:codigo` (respuestas sensibles enmascaradas). Probar contra esa versión.

### L1-G: Landing pública de GESTEK [PARALELO tras L1-A] (M-L)
Hallazgos: P06 (Precios y FAQ), P07, P13, P16, P17, P18, P19, P21, P23, P24, P25, P03 (Explorar).
Archivos: `fe/src/pages/public/LandingHomePage.jsx`, `fe/src/components/landing/*` (Secciones, CadenaEslabones, MarcoDispositivo, CierrePublico), `fe/src/pages/public/ComoFuncionaPage.jsx`, `PreciosPage.jsx`, `FAQPage.jsx`, `CotizarPage.jsx`, `ExplorarPage.jsx`, `fe/src/components/layout/PublicNavbar.jsx`, `PublicLayout.jsx`, `fe/src/lib/enlacesPublicos.js`, `fe/src/lib/cotizar.js`.
Cambios: hero visible sin esperar a JS (sin fade de opacidad); el resto empieza visible y solo se anima lo que está bajo el pliegue. CTA principal «Empieza gratis» y secundaria «Hablar con ventas»; sin vacantes en los cierres. Mensaje de precio unificado: «Gratis hasta 100 entradas por evento». Número de pasos unificado. Capturas `*-cel.webp` con `<picture>` en el móvil. Menú móvil con `inert`, `aria-expanded` y cierre con Escape. El botón flotante pasa al pie. Explorar con buscador, chips (ciudad, fecha, gratis o de pago), ciudad, fecha y «Desde $», y un placeholder compacto. Cotizar con chips en 2 columnas, barra fija y labels visibles. Correo de contacto del dominio y botón de WhatsApp (dato del usuario, U-5). Títulos con `useTitulo` (cuando L1-F1 esté mergeado).
Aceptación: LCP móvil de inicio menor de 2,5 s en `vite preview` (hoy 3,2 s). Una captura de página completa de `/como-funciona` sin scroll no tiene bloques en blanco. Ningún enlace oculto recibe foco. `gestek02@gmail.com` desaparece del bundle.

### L1-H: Acceso y registro [DESPUÉS DE L1-B y L0-D] (M)
Hallazgos: FL-02 (formulario), FL-18, P06 (registro), P15, P20, L5/EXT-10, L6.
Archivos: `fe/src/pages/AuthPage.jsx`, `fe/src/lib/authPropia.js` (destino con `pathname + search`), `fe/src/pages/conectar/AutorizarPage.jsx`, `be/modules/auth/google.js` (solo `urlDeError` → `/login?error=`).
Cambios: tercera opción en el paso 0: «Me invitaron a un equipo». «Tu correo» y «Empresa donde trabajas (opcional)». El paso 1 solo pide nombre, correo y contraseña; el resto pasa a un checklist en `/inicio`. Labels con `htmlFor` y placeholder «Tu contraseña». «Crear cuenta» conserva `state.from`. Google vuelve a `state.from` (arregla la conexión del MCP desde Claude). `/login?error=` muestra un mensaje por cada código.
Aceptación: con la sesión cerrada, `/conectar/autorizar?...` → Google → vuelve a «Autorizar a Claude». Cancelar en Google muestra un mensaje en `/login`.

## 6. Fase 2: fugas medias, flujos y cumplimiento

### L2-A: Invitaciones y equipo (M) [DESPUÉS DE L1-B y L1-D2]
Hallazgos: FL-02 (correo y enlace), FL-11, D-10.
Archivos: `be/lib/emailPlantillas.js`, `be/lib/email.js`, `be/lib/recordatorios.js`, `be/routes/equipo.js`, `be/routes/me.js` (quitar la auto-aceptación de GET /me), `fe/src/pages/InvitacionPage.jsx` (nueva, `/invitacion/:token`), `fe/src/App.jsx` (solo la ruta).
Cambios: asunto «{organizador} te invitó a trabajar en {evento}»; cuerpo «El evento es de {organizador}… entra o crea tu cuenta con {email}»; botón «Aceptar invitación» con el correo bloqueado. La invitación queda en `invited` hasta aceptarla, con Aceptar y Rechazar (`POST /eventos/invitaciones/:id/aceptar|rechazar`). En los logs, correos enmascarados (`a***@dominio`).
Aceptación: invitar a una cuenta existente la deja en «pendiente». Aceptar con Google y otro correo vincula la invitación porque se acepta por token, no por coincidencia de correo. Los logs no contienen correos en claro.

### L2-B: Habeas Data (Ley 1581) (M) [DESPUÉS DE L2-A, comparte `be/routes/me.js`]
Hallazgo: D-09.
Archivos: `be/routes/me.js` (`DELETE /me`, `GET /me/datos`), `be/scripts/purgar-padron.js` (nuevo, lo corre un cron de cPanel), el lugar donde se importa el padrón (guardar solo las columnas mapeadas), `fe/src/pages/ajustes/` (sección nueva «Privacidad y datos»; coordinar con quien sea dueño de AjustesPage tras L1-B), `fe/src/pages/public/PrivacidadPage.jsx` (procedimiento de supresión).
Aceptación: un usuario exporta su JSON y elimina su cuenta; sus boletas quedan anonimizadas. El cron borra `padron_previo` N días después de `fecha_fin`.
**Acción del usuario:** crear el cron en cPanel (U-4) y decidir el valor de N.

### L2-C: Errores genéricos (M) [cuando no haya otro lote de backend abierto]
Hallazgos: D-12/FL-13.
Archivos: `be/middleware/errores.js` (nuevo), `be/index.js` (registrarlo), codemod sobre `be/routes/*.js` (263 sitios), `fe/src/api/client.js`.
Cambios: se registra el detalle con un id de correlación y se responde «No pudimos guardar. Reintenta; si sigue, escríbenos (código X)». Los códigos 1452 y 23503 se traducen a mensajes de negocio.
Aceptación: `grep -rn "error: error.message" be/routes` no devuelve nada. Un error forzado no expone SQL.
Nota: toca muchos archivos. Hay que hacerlo en una ventana sin otros PR de backend abiertos, o rebasar los que haya.

### L2-D: OAuth del MCP (S) [PARALELO]
Hallazgos: L9, L10.
Archivos: `be/routes/oauth.js`, `be/lib/oauth.js`, `be/config/env.js` (solo `BACKEND_URL` obligatoria; si L3-D está en curso, coordinar porque toca el mismo archivo).
Aceptación: `/.well-known/openid-configuration` responde 404. Un `Host` falso no cambia el `issuer`. El conector de Claude sigue funcionando (`ver_mi_perfil`).
**Acción del usuario:** `BACKEND_URL=https://api.gestekeventost.dpdns.org` en cPanel.

## 7. Fase 3: quitar Supabase, Vercel, Neon y terceros (adaptar a cPanel)

Requisitos previos: Fase 1 mergeada (L0-F y L1-B ya no escriben en Supabase) y las acciones del usuario U-1 a U-3.

### L3-A: Almacén de archivos propio completo (M) [PARALELO]
Hallazgos: EXT-02, EXT-07, D-07.
Archivos: `be/modules/archivos/rutas.js`, `servicio.js`, `tipos.js`, `be/core/config/index.js` (`ARCHIVOS_URL_BASE` absoluta por defecto en producción), `be/lib/archivoDeFormulario.js`, `be/routes/clientes.js` (solo el enlace firmado, línea 2234), tests.
Cambios: `GET /archivos/:carpeta/*ruta` solo para carpetas `publico:true`, con la ficha validada con `repo.porRuta`, `nosniff` y caché inmutable, sin `express.static`. Carpeta privada `formularios`. Los campos de archivo nacen privados (`sensible=true`). `clientes.js` usa `enlaceFirmado()` del módulo propio.
Aceptación: con `node scripts/.../probar-archivos.js`, un archivo público da 200 y uno privado sin firma da 403. «Ver archivo» de un adjunto privado funciona con `DATOS_PROPIOS`.

### L3-B: Migración de archivos Supabase → disco de cPanel (M) [DESPUÉS DE L3-A]
Hallazgo: EXT-08.
Archivos: `be/scripts/migrar-archivos-mariadb.js` (nuevo); borrar `be/scripts/copiar-storage.js`, `copiar-storage-pg.js`, `_origen-supabase.js` y `be/db/migraciones/postgres/`.
Cambios: inventario con `information_schema` y `LIKE '%supabase.co/storage/v1/object/%'` en todas las columnas de texto y JSON (incluidas `sponsors.logo_url`, `ticket_puestos.foto_url`, `zona_cortes.foto_url`, `evento_email_plantillas.imagen`, `perfil_talento.cv_url` y `profiles.branding`). Descarga, `almacen.guardar` y registro en la tabla de archivos. `REPLACE` dentro de una transacción. Modo `--simular`.
Aceptación: en modo simulación da un conteo. Tras la ejecución, el conteo de URLs `supabase.co` es 0 y las imágenes de las landings se ven.
**Acción del usuario:** ejecutarlo en cPanel en una ventana de mantenimiento, con copia de seguridad de MariaDB.

### L3-C: Frontend sin Supabase (M) [DESPUÉS DE L3-A desplegado y U-3]
Hallazgos: EXT-01/L3, EXT-09/P04/L7, EXT-12, P26, D-11 (parte de la CSP).
Archivos: `fe/.env.production` (añadir `VITE_ARCHIVOS_PROPIOS=true`, quitar `VITE_SUPABASE_*`), `fe/.env.example`, `fe/src/lib/subirArchivo.js`, `fe/src/components/ui/FormFileUploader.jsx`, borrar `fe/src/lib/supabase.js`, `fe/src/lib/sesion.js`, `fe/src/pages/ConfirmarPage.jsx`, `fe/src/pages/ResetPasswordPage.jsx`, `fe/src/context/AuthContext.jsx` (rama Supabase de las líneas 149-160 y `exchangeCodeForSession`), `fe/vite.config.js` (regla `vendor-supabase`), `fe/package.json`, `fe/public/.htaccess` (CSP `connect-src 'self' https://api.gestekeventost.dpdns.org https://api.mercadopago.com` más Turnstile; sin `*.supabase.co`, túneles, `localhost` ni `unsafe-eval`), borrar `fe/public/_headers`, `.github/workflows/publicar.yml` (fallar si el bundle contiene `supabase.co`).
Aceptación: `grep -r "supabase" dist/` no devuelve nada. Las subidas de avatar, logo, portada y adjuntos funcionan contra `/archivos`. El vendor inicial pesa unos 54 KB gz menos.

### L3-D: Backend sin Supabase ni terceros (M) [DESPUÉS DE la migración de cuentas, U-6]
Hallazgos: EXT-05, EXT-06, EXT-11 (archivos), EXT-13, EXT-14, L11.
Archivos: `be/config/env.js` (obligatorias: `QR_JWT_SECRET`, `JWT_SECRET`, `MYSQL_HOST`, `MYSQL_USER`, `MYSQL_DATABASE`), `be/middleware/auth.js` (sin `porSupabase` ni `verifySupabaseJWT`; un token no propio da 401 `{codigo:'sesion_antigua'}`; mientras dure la transición, bandera `ACEPTAR_TOKENS_SUPABASE`), borrar `be/lib/supabaseCliente.js`, `be/db/supabase.js`, `be/supabase/`, `be/db/migrations/_cron_send_reminders.sql`, `be/deploy/`, `be/Dockerfile`, `be/frontend/`; `be/package.json` (sin `@sentry/node`, `concurrently` ni scripts muertos), borrar `be/instrument.js` y ajustar `be/index.js`; quitar la rama de Resend de `be/lib/email.js` (si L2-A ya está mergeado) y `be/lib/truora.js` (si no está en el roadmap); documentación (`CONFIGURAR.md` y las de Supabase/Vercel a `docs/historia/`).
Aceptación: la API arranca sin variables `SUPABASE_*`. `Bearer x.y.z` en `/me` da 401, no 500. `grep -ri "supabase\|vercel\|neon" be --exclude-dir=docs` solo encuentra la fachada `lib/supabase.js` (sobre MySQL; renombrarla a `lib/db.js` es opcional y aparte).
Nota: la fachada `be/lib/supabase.js` + `core/db/postgrest.js` es código propio sobre MariaDB. Su nombre engaña, pero no es un tercero.

### L3-E: Política de privacidad (S) [DESPUÉS DE L3-C y L3-D]
Hallazgo: EXT-15 (texto).
Archivos: `fe/src/pages/public/PrivacidadPage.jsx` (si L2-B ya la tocó, ir después).
Cambios: subprocesadores reales: cPanel/hosting, Mercado Pago, Wompi, Google, Anthropic y SMTP propio. Sin Supabase.

### L3-F: Seguridad de sesión (M) [opcional, después de L3-C]
Hallazgo: D-11.
Archivos: `fe/src/lib/authPropia.js`, `be/modules/auth/rutas.js`, `servicio.js`.
Cambios: el refresh token pasa a una cookie HttpOnly SameSite=Lax del dominio de la API; el access token vive en memoria.

## 8. Acciones del usuario (bloquean lotes)

| # | Dónde | Qué | Desbloquea |
|---|---|---|---|
| U-1 | cPanel (variables de la app Node) | Comprobar `AUTH_PROPIA=true`, `GOOGLE_CLIENT_ID` (cliente «GESTEK backend»), `GOOGLE_CLIENT_SECRET`, `GOOGLE_AUTH_REDIRECT=https://api.gestekeventost.dpdns.org/auth/google/callback`, `BACKEND_URL`. Confirmar que se desplegó el último commit de `deploy`. Correr los `curl` de §2 | Login con Google, L0-E, L2-D |
| U-2 | Google Cloud Console | En el cliente OAuth «GESTEK backend»: redirect URI propia; pantalla de consentimiento con nombre GESTEK, logo y dominio autorizado `gestekeventost.dpdns.org` (pedir verificación de marca); **quitar** la redirect URI de Supabase al final de la migración | Que no aparezca un dominio técnico en Google |
| U-3 | cPanel | Crear `/home/<cuenta>/gestek-archivos` fuera de `public_html`; variables `ARCHIVOS_PROPIOS=true`, `ARCHIVOS_RAIZ`, `ARCHIVOS_URL_BASE=https://api.gestekeventost.dpdns.org/archivos`; aplicar `db/migraciones/002_archivos.sql` | L3-B, L3-C |
| U-4 | cPanel Cron | Crons de `purgar-padron.js` y de recordatorios (verificar que no esté duplicado) | L2-B, EXT-11 |
| U-5 | Negocio | Correo `contacto@` y `ventas@` del dominio y número de WhatsApp | L1-G (P07) |
| U-6 | Producto | Fecha de fin de la migración de cuentas (ventana de 30 días según `middleware/auth.js:28`) | L3-D |
| U-7 | Panel de Supabase | `select jobname from cron.job;` y `cron.unschedule`; borrar la Edge Function `send-reminders`; desactivar los proveedores Google y Email; borrar la política `form_uploads_insert_publico`. Al final: `pg_dump` cifrado fuera de línea, borrar buckets y proyecto, rotar las llaves | EXT-11, EXT-15, cierre de L3 |
| U-8 | MariaDB | SQL de `profiles` huérfanos (L0-D) y script de marca (L1-B) | L0-D, L1-B |
| U-9 | Producto | Decidir si se crea la entidad «organización» (tablas `organizaciones` y `organizacion_miembros`, `eventos.organizacion_id`) | Solución de fondo de FL-01 |

## 9. Calendario y paralelismo sugeridos

```
Día 1   Fase 0: L0-A | L0-B | L0-C | L0-D | L0-E   (paralelo) → L0-F
        Usuario: U-1, U-8 (SQL), curl de §2
Sem 1   L1-A
Sem 1-2 L1-B | L1-C* | L1-D1 | L1-D2 | L1-E | L1-F1 | L1-F2 | L1-G (paralelo)
        (*L1-C toca be/routes/eventos.js: después de L0-D)
Sem 2   L1-H
Sem 3   L2-A → L2-B ; L2-D (paralelo) ; L2-C en una ventana sin otros PR de backend
Sem 3-4 Usuario: U-2, U-3 → L3-A → L3-B → L3-C ; L3-E
Al cerrar la migración de cuentas (U-6): L3-D, U-7, L3-F
```

Archivos compartidos que obligan a serializar: `be/routes/me.js` (L0-F → L1-B → L2-A → L2-B), `fe/src/context/AuthContext.jsx` (L1-B → L3-C), `be/modules/auth/google.js` (L0-D → L1-H), `be/routes/eventos.js` (L0-D → L1-C), `be/config/env.js` (L2-D ↔ L3-D), `be/lib/email.js` (L2-A → L3-D), `AjustesPage.jsx` (L1-B → L2-B), `PrivacidadPage.jsx` (L2-B → L3-E), `fe/src/sw.js` (L1-F2: solo la regla de caché; L1-F1 no lo toca).

## 10. Landing de «Legends Never Die — Tributo a Juice WRLD»

No es un hallazgo de auditoría, pero el cliente la pidió. El evento existe en la cuenta (id `a7ada108-3a07-4fd3-8582-23102c68a084`, publicado) y se puede editar por MCP (`ver_landing`, `catalogo_bloques_landing`, `guardar_landing`). Es un trabajo independiente de los lotes de código y puede ir en paralelo desde el día 1. Si lleva bloques de vídeo (YouTube o Vimeo) o mapa, **depende de L1-F1 (P01)** para verse en producción. Además, mientras L0-A no esté desplegado, no hay que subir documentos internos al `page_json` del evento, porque hoy salen en la API pública.
