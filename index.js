require('./instrument.js');
require('dotenv').config();

const express = require('express');
const Sentry  = require('@sentry/node');
const env     = require('./config/env.js');
const { applySecurity, authLimiter } = require('./config/security.js');
const { publica } = require('./core/permisos');
const { iniciarCronRecordatorios } = require('./lib/recordatorios.js');

const app = express();

/* Body parsers ANTES de applySecurity para que sanitizeBody tenga req.body */
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

/* Security stack: helmet + CORS + rate limit + sanitize */
applySecurity(app);

/* DEBUG: log de cada request entrante */
app.use((req, _res, next) => {
  console.log(`[REQ] ${req.method} ${req.originalUrl}`);
  next();
});

/* ── Rutas públicas SIN auth — deben ir PRIMERO de todo,
   antes de cualquier router montado en '/' con auth global ── */
app.get('/', publica('Portada de la API: dice qué es esto y qué endpoints hay. Sin datos de nadie.'), (_req, res) => {
  res.json({
    producto: 'GESTEK Event OS',
    version : '0.2.0-fase-a',
    estado  : 'operativo',
    endpoints: {
      privados: [
        'GET    /me',
        'PATCH  /me',
        'GET    /eventos',
        'GET    /eventos/:id',
        'POST   /eventos',
        'PATCH  /eventos/:id',
        'DELETE /eventos/:id',
        'POST   /eventos/:id/estado',
      ],
      publicos: [
        'GET /categorias',
        'GET /eventos/publicos',
        'GET /eventos/publicos/slug/:slug',
      ],
    },
  });
});

/* Se declara aquí arriba porque `/health` y los dos interruptores de abajo
   lo miran, y leerlo dos veces invita a que uno de los dos se quede viejo. */
const configPropia = require('./core/config');

/* Sólo el host de una URL, o `null` si no hay o no se entiende. */
function hostDe(url) {
  if (!url) return null;
  try { return new URL(url).host || null; } catch { return null; }
}

app.get('/health', publica('Latido del servidor: lo consultan el panel de cPanel y cualquier vigilante externo. Trae el commit desplegado para poder comparar Render contra cPanel sin entrar a mirar archivos.'), async (_req, res) => {
  const { commitDesplegado, commitCorto } = require('./lib/version.js');
  const cuerpo = {
    status: 'ok',
    timestamp: new Date().toISOString(),
    commit: commitDesplegado(),
    commit_corto: commitCorto(),

    /* ── Para qué sirven estas dos ────────────────────────────────────────
     *
     * Las banderas se encienden poniendo una variable en el panel del cPanel
     * y reiniciando. Passenger las lee al reiniciar, no al guardarlas, y ahí
     * está el problema: un reinicio que no ocurrió se ve exactamente igual
     * que uno que sí, porque la aplicación responde en los dos casos.
     *
     * La única señal que había era una línea en el log del arranque, y en
     * Application Manager los logs no siempre están a mano. Así que se
     * preguntaba a ciegas.
     *
     * `uptime_s` dice hace cuántos segundos arrancó este proceso: si es un
     * número chiquito, el reinicio ocurrió. `banderas` dice qué está leyendo
     * de verdad, que es lo que se quería saber.
     *
     * Son dos booleanos y un número, no dicen nada de nadie, y esta ruta ya
     * era pública. */
    uptime_s: Math.round(process.uptime()),
    banderas: {
      AUTH_PROPIA     : configPropia.AUTH_PROPIA,
      ARCHIVOS_PROPIOS: configPropia.ARCHIVOS_PROPIOS,
      DATOS_PROPIOS   : configPropia.DATOS_PROPIOS,
    },
  };

  /* ── ¿Entrar con Google puede funcionar? ────────────────────────────────
   *
   * Con `AUTH_PROPIA` encendida, el botón de Google llama a `/auth/google`,
   * y si falta una de las tres variables de Google ese botón contesta 503.
   * El 85 % de las cuentas entra sólo con Google, así que eso deja fuera a
   * casi todo el mundo, y desde fuera no había forma de verlo sin probar.
   *
   * `google_redirect_host` es para el otro fallo: que `GOOGLE_AUTH_REDIRECT`
   * siga apuntando a Supabase (o a otro sitio), que es lo que hace que Google
   * muestre «ir a ….supabase.co». Va SÓLO el host —ni la ruta, ni el
   * esquema, ni el `client_id`—: es el mismo dato que Google enseña en su
   * pantalla a cualquiera que pulse el botón, así que no publica nada nuevo.
   * Si la variable no está o no es una URL, sale `null`. */
  const google = require('./modules/auth/google.js');
  cuerpo.google_login = google.configurado();
  cuerpo.google_redirect_host = hostDe(configPropia.GOOGLE_AUTH_REDIRECT);

  /* ── ¿MySQL contesta? ───────────────────────────────────────────────────
   *
   * Encender `DATOS_PROPIOS` manda TODAS las consultas a MySQL de golpe. Si
   * una de las cinco variables quedó con un error de dedo, eso no se nota al
   * guardarla ni al reiniciar: se nota en la primera petición de un usuario,
   * y para entonces el sitio está caído.
   *
   * Esto deja comprobarlo ANTES, con la bandera todavía apagada: si
   * `responde` es true, las credenciales sirven y el salto es seguro.
   *
   * Van sólo dos booleanos y unos milisegundos — ni el host, ni el usuario,
   * ni el nombre de la base. Esta ruta es pública.
   *
   * No cambia el `status` ni tumba la respuesta: mientras `DATOS_PROPIOS`
   * esté apagada, que MySQL no conteste no es un fallo de nada. */
  const t0 = Date.now();
  try {
    const bdDatos = require('./core/db/mysql.js').bd('datos');
    if (!bdDatos.configurada()) {
      cuerpo.mysql = { configurada: false, responde: false };
    } else {
      await bdDatos.consultar('SELECT 1');
      cuerpo.mysql = { configurada: true, responde: true, ms: Date.now() - t0 };
    }
  } catch (e) {
    cuerpo.mysql = { configurada: true, responde: false, error: e.code || 'ERROR' };
  }

  /* Los correos que no salieron, sólo con la identidad propia encendida.
   *
   * Va aquí porque `/health` es lo que se mira desde fuera, y un correo que no
   * sale no se nota por ningún otro lado: la pantalla contesta «te llegará un
   * enlace» aunque no haya salido —contestar distinto delataría qué
   * direcciones tienen cuenta—. Si este número sube, hay gente esperando un
   * enlace que no va a llegar.
   *
   * No cambia el `status`: la aplicación sigue viva y tirarla por esto dejaría
   * fuera a todo el mundo para proteger a unos pocos. */
  if (configPropia.AUTH_PROPIA) {
    cuerpo.correos_fallidos = require('./modules/auth').fallosDeCorreo();
  }

  res.json(cuerpo);
});

/* ── Identidad propia ──────────────────────────────────────────────────────
   Detrás de un interruptor (`AUTH_PROPIA`) y montada antes que nada: son rutas
   públicas por definición —quien va a entrar todavía no tiene sesión— y varios
   de los routers de abajo se montan en '/' con un guardia global que las
   interceptaría.

   Con el interruptor apagado, el backend se comporta exactamente como hoy: ni
   se carga el módulo, ni se abre conexión a MySQL. El mismo interruptor existe
   en el frontend (`VITE_AUTH_PROPIA`) y los dos tienen que moverse a la vez.
   Ver CONFIGURAR.md. */
if (configPropia.AUTH_PROPIA) {
  const auth = require('./modules/auth');
  app.use('/auth', auth.rutas);
  console.log('[auth] identidad propia montada en /auth');

  /* Comprobar que se puede MANDAR CORREO ahora, y no cuando alguien olvide su
     contraseña — igual que el almacén se comprueba al arrancar y no cuando
     alguien sube una foto.
     Con la identidad propia, el correo deja de ser un adorno: es el único
     camino de vuelta para quien entra con contraseña. Si esto falla, esa gente
     se queda fuera y la pantalla les dice que el enlace va en camino. */
  auth.comprobarCorreo()
    .then((r) => { if (r.ok) console.log(`[auth] el correo sale: ${r.mensaje}`); })
    .catch((e) => console.error(`[auth] no se pudo comprobar el correo: ${e.message}`));
}

/* ── Almacén propio ────────────────────────────────────────────────────────
   Interruptor aparte del de la identidad: se encienden en días distintos y se
   vuelve atrás por separado. Apagado, el navegador sigue subiendo directo a
   Supabase como hasta hoy.

   Necesita la identidad encendida: quien sube tiene que poder ser reconocido, y
   eso lo resuelve `modules/auth`. */
if (configPropia.ARCHIVOS_PROPIOS) {
  const archivos = require('./modules/archivos');
  app.use('/archivos', archivos.rutas);
  /* Comprobar que el almacén se puede escribir AHORA y no cuando el primer
     usuario suba una foto: un permiso mal puesto se ve en el log del arranque
     o no se ve hasta que alguien se queja. */
  archivos.comprobarAlmacen()
    .then((raiz) => console.log(`[archivos] almacén propio montado en /archivos → ${raiz}`))
    .catch((e) => console.error(`[archivos] NO se puede escribir en el almacén: ${e.message}`));
}

/* Rutas */
app.use('/api/v1',           require('./routes/api.js'));
/* Conector MCP: GESTEK dentro de Claude. Mismo token gtk_live_ que la API
   pública, mismas herramientas que el asistente del panel. */
/* OAuth del conector: los metadatos y el registro son publicos a proposito
   — un cliente MCP los lee antes de tener credenciales. */
app.use('/',                 require('./routes/oauth.js'));
app.use('/',                 require('./routes/mcp.js'));
app.use('/',                 require('./routes/conexiones.js'));
/* PÚBLICOS primero: estos routers no requieren auth. Deben ir ANTES de
   los routers montados en '/' que aplican router.use(verifySupabaseJWT),
   porque al estar montados en '/' interceptan TODA petición (incluida
   /eventos/publicos y /categorias) y devolverían 401 sin token. */
app.use('/categorias',       require('./routes/categorias.js'));
/* Solicitud de reunión del asistente «Cotiza tu evento» (público). */
app.use('/',                 require('./routes/cotizacion.js'));
/* Panel del expositor (público, auth por código de su boleta-Stand). Antes de
   eventos.publicos para que /expositor/:codigo/* tenga prioridad. */
app.use('/eventos/publicos/expositor', require('./routes/expositor.js'));
/* El enlace del anfitrión (0118/0127): quien tiene el código de una boleta
   pone los nombres de quienes entran con ella —la mesa de cuatro, la cuadrilla
   de montaje—. Sin sesión a propósito: esa gente no tiene cuenta. */
app.use('/acreditar',        require('./routes/acreditados.js').publico);
/* Portal del capitán de un equipo de torneo. Mismo caso y mismo sitio que el
   del expositor: alguien sin cuenta que edita UNA ficha, identificado por el
   código de su boleta. Va antes de eventos.publicos por lo mismo. */
app.use('/eventos/publicos/equipo', require('./routes/equipoTorneo.js'));
/* Inscripción a sub-eventos: va ANTES del router general de publicos para que
   /slug/:slug/sesiones no lo capture la ruta de /slug/:slug. */
app.use('/eventos/publicos', require('./routes/sesiones.js').publico);
app.use('/eventos/publicos', require('./routes/legal.js').publico);
app.use('/eventos/publicos', require('./routes/eventos.publicos.js'));
app.use('/me',               require('./routes/me.js'));
app.use('/me',               require('./routes/integraciones.js'));
app.use('/me',               require('./routes/sugerencias.js'));
/* Pagos y Push usan auth POR RUTA (no router.use global) y tienen rutas
   públicas (compra anónima, webhook MP, vapid-key) → van antes del bloque
   con auth global para que esas rutas públicas no sean interceptadas. */
app.use('/', authLimiter,    require('./routes/pagos.js'));
app.use('/',                 require('./routes/wompi.js'));
app.use('/',                 require('./routes/google.js'));
app.use('/',                 require('./routes/webhooks.js'));
app.use('/',                 require('./routes/push.js'));
/* Promociones aplica auth POR RUTA y expone la validación pública de cupón
   (checkout anónimo) → debe ir aquí, antes del grupo con auth global.

   `emails.js` NO usa auth por ruta: hace `router.use(verifySupabaseJWT)` en su
   línea 36. El comentario que decía lo contrario llevaba tiempo aquí y es lo
   que lo dejó dentro del bloque «público», por delante de rutas públicas de
   verdad. No tiene ninguna ruta pública, así que su sitio es el bloque del
   final; se queda aquí porque moverlo no arregla nada y tocar el orden sin
   necesidad es cómo se rompen estas cosas. Lo que sí importa es que nada
   público se monte por detrás de él. */
app.use('/',                 require('./routes/promociones.js'));
/* La bolsa de empleo. Va aquí: la última de las que tienen rutas PÚBLICAS, y
 * por delante de `emails.js`, que no tiene ninguna.
 *
 * Es un router mixto: declara tres rutas públicas —ver vacantes sin cuenta— y
 * DESPUÉS hace `router.use(verifySupabaseJWT)` para las otras 21. Dentro del
 * archivo el orden es correcto: lo declarado antes del guardia no pasa por él.
 *
 * Lo que no puede es ir por delante de otro router con rutas públicas, porque
 * un `router.use` corre para TODA petición que entra al router, case o no con
 * sus rutas. Estaba montado detrás de seis routers con auth global y le pasaba
 * justo eso, al revés:
 *
 * Medido en producción: `GET /vacantes` y `/vacantes/roles` contestaban «Token
 * requerido». Su propio comentario dice «una bolsa que exige registrarse para
 * MIRAR no la encuentra nadie», y era exactamente lo que estaba pasando. */
app.use('/',                 require('./routes/vacantes.js'));
app.use('/',                 require('./routes/emails.js'));
/* Routers con router.use(verifySupabaseJWT) GLOBAL montados en '/':
   van AL FINAL del grupo '/' para no bloquear lo público de arriba. */
/* Los recintos guardados. Van en la raíz y no bajo `/eventos` porque un recinto
   no es de un evento: es de la cuenta, y se usa desde eventos que todavía no
   existen.
 *
 * Estaba 16 líneas más arriba, detrás de `/eventos/publicos` y por delante de
 * `pagos.js`. Parecía bien —«después de las rutas públicas»— y no lo era: hay
 * rutas públicas montadas en `/` DESPUÉS, dentro de `pagos`, `wompi`, `google`,
 * `webhooks` y `push`. Este router autentica con `router.use`, así que se las
 * tragaba todas.
 *
 * Medido contra producción: `POST /eventos/publicos/ticket/:codigo/reanudar-pago`
 * —pública, del 5-sep— contestaba «Token requerido». Parecía un despliegue
 * viejo y era esto: la ruta estaba desplegada y no se podía alcanzar. */
app.use('/',                 require('./routes/recintos.js'));
app.use('/',                 require('./routes/agente.js'));
app.use('/',                 require('./routes/notificaciones.js'));
app.use('/',                 require('./routes/solicitudes.js'));
app.use('/',                 require('./routes/recompensas.js'));
app.use('/',                 require('./routes/loyalty.js'));
/* Buzon de sugerencias de dinamicas. Autentica POR RUTA, nunca con
   router.use: montado en '/', un guardia global aqui autenticaria toda
   peticion que pase por el router y dejaria la web publica en 401. */
app.use('/',                 require('./routes/sugerencias.js'));
/* Estos routers se montan en /eventos y definen sus paths con :eventoId
   internamente (evita issues con path-to-regexp v6 al usar param en mount
   path). Van ANTES del router general de /eventos para que sus rutas más
   específicas matcheen primero. */
app.use('/eventos',          require('./routes/equipo.js'));
app.use('/eventos',          require('./routes/roles.js'));
app.use('/eventos',          require('./routes/tickets.js'));
app.use('/eventos',          require('./routes/espacios.js'));
app.use('/eventos',          require('./routes/clientes.js'));
app.use('/eventos',          require('./routes/derechos.js'));
app.use('/eventos',          require('./routes/acreditados.js').panel);
app.use('/eventos',          require('./routes/chat.js'));
app.use('/eventos',          require('./routes/agenda.js'));
app.use('/eventos',          require('./routes/sesiones.js').panel);
app.use('/eventos',          require('./routes/legal.js').panel);
app.use('/eventos',          require('./routes/tareas.js'));
app.use('/eventos',          require('./routes/waitlist.js'));
app.use('/eventos',          require('./routes/auditoria.js'));
app.use('/eventos',          require('./routes/analytics.js'));
app.use('/eventos',          require('./routes/networking.js'));
app.use('/eventos',          require('./routes/torneos.js'));
app.use('/eventos',          require('./routes/torneoJurado.js'));
app.use('/eventos',          require('./routes/interacciones.js'));
app.use('/eventos',          require('./routes/eventos.js'));

if (process.env.NODE_ENV !== 'production') {
  app.get('/debug-sentry', require('./core/permisos').publica('Comprobante de que Sentry recibe los errores. No lee ni escribe nada: revienta a propósito. Sólo existe fuera de producción.'), () => { throw new Error('Prueba Sentry'); });
}

// ── 7. Sentry error handler ──────────────────────────────────
Sentry.setupExpressErrorHandler(app);

app.use((req, res) => {
  console.log(`[404] ${req.method} ${req.originalUrl} — NINGUNA RUTA MATCHEA`);
  res.status(404).json({ error: `Ruta no encontrada: ${req.method} ${req.path}` });
});

/* El censo de rutas vive en core/rutas.js: lo necesita también la prueba de
   permisos, y una copia a mano se queda vieja a la semana. */
const { comoTexto } = require('./core/rutas.js');

/* Arrancar sólo si a este archivo se le llama directamente. Al requerirlo
   desde una prueba —que es lo que hace la de permisos, para poder preguntarle
   a Express qué rutas tiene— no debe abrir un puerto ni encender el cron. */
if (require.main === module) {
  iniciarCronRecordatorios();

  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
  console.log(`\n┌──────────────────────────────────────────────────────────┐`);
  console.log(`│  GESTEK API  v0.10.0-mp                                  │`);
  console.log(`│  http://localhost:${PORT}                                    │`);
  console.log(`├──────────────────────────────────────────────────────────┤`);
  console.log(`│  Rutas montadas:                                         │`);
  console.log(`│    GET    /  /health  /categorias                        │`);
  console.log(`│    GET    /me  ·  PATCH /me                              │`);
  console.log(`│    GET    /eventos/publicos                              │`);
  console.log(`│    GET    /eventos/publicos/slug/:slug                   │`);
  console.log(`│    CRUD   /eventos  ·  /eventos/:id  ·  /:id/estado      │`);
  console.log(`│    CRUD   /eventos/:id/equipo  (invitar, listar, etc)    │`);
  console.log(`│    CRUD   /eventos/:id/roles   (definir roles)           │`);
  console.log(`│    CRUD   /eventos/:id/tickets (tipos de boleta)         │`);
  console.log(`│    GET    /eventos/:id/clientes (tickets emitidos)       │`);
  console.log(`│    POST   /eventos/publicos/slug/:slug/reservar          │`);
  console.log(`│    CHAT   /eventos/:id/chat/channels(/messages)          │`);
  console.log(`└──────────────────────────────────────────────────────────┘\n`);

    console.log('[DEBUG] Rutas REALES registradas en Express:');
    const rutas = comoTexto(app);
    rutas.forEach(r => console.log('  ' + r));
    console.log(`  Total: ${rutas.length}\n`);
  });
}

module.exports = app;
