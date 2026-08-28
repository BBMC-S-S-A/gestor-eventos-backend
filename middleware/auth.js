/* Middleware: valida el token que manda el front en Authorization: Bearer.
   Si es válido, deja req.user = { id, email, ... } y sigue.

   ── Por qué cambió ────────────────────────────────────────────────────────

   Antes esto llamaba a `supabase.auth.getUser(token)` en CADA petición: una
   ida y vuelta por red contra Supabase para atender cualquier cosa. Con las
   pantallas de aforo pidiendo datos cada cinco segundos, cada refresco costaba
   dos viajes en vez de uno.

   Ahora un token propio se verifica con la firma, en local, sin salir a la red.

   ── La convivencia ────────────────────────────────────────────────────────

   Durante la migración circulan tokens de los dos tipos, así que se intenta
   primero el nuestro —que es gratis— y sólo si no valida se pregunta a
   Supabase. Así:

   · Las 21 sesiones abiertas hoy no se cortan.
   · Los 38 archivos de rutas y los 312 usos de `req.user` no se tocan: el
     objeto que se deja tiene la misma forma de siempre, `user_metadata`
     incluido, que routes/me.js lee.
   · Cuando ya no queden sesiones de Supabase, se borra la segunda rama y con
     ella la dependencia.

   El orden importa y no es arbitrario: si se preguntara primero a Supabase, la
   llamada de red seguiría ocurriendo en todas las peticiones y no se habría
   ganado nada. */

const supabase = require('../lib/supabase.js');
const { verificarAcceso } = require('../modules/auth/index.js');

function tokenDe(req) {
  const header = req.headers['authorization'] || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}

/* Da al resto del backend la misma forma que devolvía Supabase.
   `user_metadata` se conserva porque routes/me.js:21 lo lee para rescatar la
   foto de quien entró por Google. */
function comoUsuario(datos) {
  return {
    id           : datos.sub,
    email        : datos.email || null,
    user_metadata: datos.user_metadata || {},
    /* Marca de dónde salió. Útil para depurar durante la convivencia y para
       saber cuándo ya no queda nadie con sesión de Supabase. */
    _origen      : 'propio',
  };
}

/* Resuelve el usuario a partir del token. Devuelve null si no vale.
   Es la única función que sabe que hay dos emisores; todo lo demás la usa. */
async function resolverUsuario(token) {
  if (!token) return null;

  /* 1 · Token propio: firma local, sin red. */
  const propio = verificarAcceso(token);
  if (propio) return comoUsuario(propio);

  /* 2 · Token de Supabase, mientras queden sesiones suyas vivas. */
  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) return null;
    return { ...data.user, _origen: 'supabase' };
  } catch {
    /* Si Supabase no contesta, es un token que no podemos validar: no se
       inventa una sesión. */
    return null;
  }
}

async function verifySupabaseJWT(req, res, next) {
  const token = tokenDe(req);
  if (!token) return res.status(401).json({ error: 'Token requerido.' });

  const usuario = await resolverUsuario(token);
  if (!usuario) return res.status(401).json({ error: 'Token inválido o expirado.' });

  req.user = usuario;
  next();
}

/* Igual al anterior pero no bloquea si no hay token (rutas mixtas). */
async function verifySupabaseJWTOptional(req, _res, next) {
  const token = tokenDe(req);
  req.user = token ? await resolverUsuario(token) : null;
  next();
}

module.exports = {
  verifySupabaseJWT,
  verifySupabaseJWTOptional,
  /* Nombres nuevos, sin la marca de Supabase. Los dos apuntan a lo mismo: las
     rutas se pueden ir renombrando sin prisa y sin romper nada. */
  verificarSesion        : verifySupabaseJWT,
  verificarSesionOpcional: verifySupabaseJWTOptional,
  resolverUsuario,
};
