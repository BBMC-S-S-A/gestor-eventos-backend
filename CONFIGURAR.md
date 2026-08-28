# GESTEK · Encender la identidad propia — pasos en cPanel

Todo el código está escrito y probado. Lo que queda es **configuración**, y es
lo que hay aquí: en orden, con lo que hay que pulsar y lo que hay que pegar.

**Nada de esto cambia el comportamiento hasta el paso 8.** Mientras
`AUTH_PROPIA_ACTIVA` no sea `true`, el backend no monta `/auth` y el login lo
sigue atendiendo Supabase exactamente como hoy. Se puede hacer todo lo demás sin
prisa y sin riesgo.

Referencias: el porqué de cada decisión está en `INDEPENDENCIA.md` (repo del
frontend). Esto es sólo el «cómo».

---

## Antes de empezar: qué hace falta

| | |
|---|---|
| Acceso a cPanel | usuario `gestek` |
| Acceso a Google Cloud Console | del proyecto que usa Supabase **hoy** |
| Cadena de conexión de Supabase | Settings → Database → Connection string |
| Un rato tranquilo | ninguno de los pasos es largo, pero el 6 no se deshace fácil |

**No lo hagas en septiembre.** El evento es a mediados de mes y sigue en pie lo
de `TRASPASO.md`: en el mes del evento no se migra nada.

---

## 1 · Crear la base de datos

cPanel → **Bases de datos → Manage My Databases** (o *Database Wizard*).

1. Crear una base. cPanel le pone el prefijo de la cuenta: quedará algo como
   `gestek_app`.
2. Crear un usuario y **darle todos los permisos** sobre esa base.
3. Guardar la contraseña: hace falta en el paso 3.

> **Ojo con el juego de caracteres.** El servidor viene configurado en
> `utf8mb3`, que **no guarda emojis** — y hay nombres de eventos y mensajes de
> chat con emoji. Si cPanel no deja elegirlo al crear la base, se arregla en el
> paso siguiente.

En **phpMyAdmin** → pestaña **SQL**, pegar esto cambiando el nombre por el real:

```sql
ALTER DATABASE `gestek_app` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
```

Sólo tienes 2 bases disponibles en el plan, así que no gastes la otra en pruebas
salvo que quieras un entorno de ensayo — que para el paso 6 no es mala idea.

---

## 2 · Generar el secreto de las sesiones

En el **Terminal** de cPanel (Avanzada → Terminal):

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Copia lo que salga. Es lo que firma las sesiones: **no lo compartas, no lo
subas al repo, y no reutilices el de los QR ni ninguno de Supabase.** Si algún
día se filtra, cambiarlo invalida todas las sesiones abiertas — que es
justamente lo que querrías.

---

## 3 · Rellenar el `.env` del backend

En la carpeta de la aplicación (`/home/gestek/gestek-api`), editar `.env` y
añadir lo nuevo. La lista completa y comentada está en `.env.example`.

```
DB_HOST=localhost
DB_NAME=gestek_app
DB_USER=gestek_app
DB_PASSWORD=la-que-pusiste-en-el-paso-1

AUTH_JWT_SECRET=lo-que-salio-en-el-paso-2
AUTH_PROPIA_ACTIVA=false
```

`AUTH_PROPIA_ACTIVA` se queda en `false` hasta el paso 8. Es el interruptor.

---

## 4 · Crear las tablas

Terminal, dentro de la carpeta de la aplicación:

```bash
npm install && npm run migrar
```

Debe decir `ok` en `001-auth.sql`. Si avisa de que la base no está en `utf8mb4`,
vuelve al paso 1 y lanza el `ALTER DATABASE` — no sigas sin arreglarlo.

Se puede volver a lanzar las veces que haga falta: lo ya aplicado se salta.

---

## 5 · Comprobar que la base está bien

```bash
npm run probar:mysql
```

Comprueba lo que de verdad se rompe: que conecta, que está en `utf8mb4`, que un
emoji entra y sale igual, que las tablas están, que son InnoDB y que las
transacciones deshacen. Al final te dice qué falta por configurar.

**No sigas si algo sale con ✗.**

---

## 6 · Traer las cuentas de Supabase

Este es el paso que conviene ensayar antes contra una base de pruebas.

Añadir temporalmente al `.env` la cadena de conexión de Supabase
(Settings → Database → Connection string, la de tipo *URI*):

```
SUPABASE_DB_URL=postgresql://postgres:...@db.yopontbwgdybfsniqawz.supabase.co:5432/postgres
```

Primero mirar sin escribir nada:

```bash
npm run migrar:usuarios -- --ver
```

Debe decir algo parecido a `29 cuentas · 10 con contraseña · 22 identidades`.
Si avisa de cuentas «sin contraseña y sin identidad externa», anótalas: esas
personas no podrán entrar y habrá que mandarles recuperación.

Cuando cuadre:

```bash
npm run migrar:usuarios
```

Al final compara los conteos con el origen y avisa si no cuadran. **Si no
cuadran, no sigas.**

Se puede repetir cuantas veces quieras: actualiza en vez de duplicar. Eso es lo
que permite ensayar ahora y volver a lanzarlo el día del corte para arrastrar lo
que haya cambiado.

**Cuando termine, quita `SUPABASE_DB_URL` del `.env`.** Es la llave maestra de la
base de producción y no tiene por qué quedarse ahí.

---

## 7 · Entrar con Google

**Este es el paso delicado, y no por difícil.** Si el `client_id` cambia, las 22
cuentas que entran por Google dejan de reconocerse aunque sus datos estén
intactos. Son tres de cada cuatro usuarios.

En **Google Cloud Console** → APIs y servicios → Credenciales → el **mismo**
cliente OAuth que usa Supabase hoy:

1. En *URI de redireccionamiento autorizados*, **añadir** (no reemplazar):
   ```
   https://api.gestekeventost.dpdns.org/auth/google/callback
   ```
2. Dejar la de Supabase donde está. Las dos pueden convivir, y es lo que permite
   volver atrás.
3. Copiar el **ID de cliente** y el **secreto**.

Al `.env`:

```
GOOGLE_CLIENT_ID=el-mismo-que-usa-supabase.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=...
GOOGLE_LOGIN_REDIRECT=https://api.gestekeventost.dpdns.org/auth/google/callback
```

---

## 8 · Encender

Primero **el backend**, que sabe atender las dos clases de token a la vez:

```
AUTH_PROPIA_ACTIVA=true
```

Y reiniciar la aplicación: cPanel → **Application Manager** → `gestek-backend` →
*Editar* → **Restart**.

Comprobar que responde:

```bash
curl -i https://api.gestekeventost.dpdns.org/auth/google
```

Debe contestar `200` con una URL de Google. Si contesta `404`, el módulo no se
montó: revisa `AUTH_PROPIA_ACTIVA` y `AUTH_JWT_SECRET` en el `.env`.

**Después el frontend.** En las variables de entorno de Vercel:

```
VITE_AUTH_PROPIA=true
```

y volver a desplegar.

> **El orden importa y no es simétrico.** El backend acepta tokens de los dos
> mientras dure la convivencia; el frontend, no. Si enciendes el frontend contra
> un backend que aún no monta `/auth`, no entra nadie.

---

## 9 · Probar que funciona de verdad

Con la service key todo funciona siempre. Estas cuatro pruebas son las que dicen
algo:

1. **Entrar con contraseña**, con una de las 10 cuentas que la tienen. Si entra
   sin restablecer nada, los hashes se migraron bien.
2. **Entrar con Google**, con una de las 22. Si entra y es *la misma cuenta de
   siempre* —con sus eventos, no una vacía— las identidades se migraron bien.
3. **Recuperar contraseña**: pedirlo, abrir el correo, cambiarla, y comprobar que
   **las sesiones abiertas antes dejan de valer**.
4. **Que un QR ya emitido siga validando.** `QR_JWT_SECRET` tiene que ser el
   mismo de siempre.

---

## 10 · Si algo sale mal

Volver atrás son dos líneas y un reinicio:

```
AUTH_PROPIA_ACTIVA=false     # backend, y reiniciar la app
VITE_AUTH_PROPIA=false       # frontend, y redesplegar
```

Todo vuelve a Supabase. Las cuentas migradas se quedan en MySQL sin estorbar, y
`migrar:usuarios` se puede volver a lanzar para ponerlas al día cuando se
reintente.

Lo único que se pierde son las sesiones que se hubieran abierto con la auth
propia: esa gente vuelve a entrar. Molesto, no grave.

---

## Lo que NO cubre este documento

Sigue pendiente y está en `INDEPENDENCIA.md`:

- **Las tablas del negocio** (las 71) siguen en Supabase. Esto migra la
  identidad, no los datos.
- **Los archivos** (80 MB, 107 objetos) siguen en Supabase Storage — §6.
- **Mover el backend de Render a cPanel** — §2.0.a. Es lo que quita los 21
  segundos de arranque en frío.
- **`node-cron` bajo Passenger**: el proceso se duerme sin tráfico y el cron se
  duerme con él. Los recordatorios tienen que pasar a los *Trabajos de cron* de
  cPanel antes de mover el backend, o dejan de enviarse sin avisar.
- **Cerrar `profiles` en Supabase**: sigue abierta a internet mientras la base
  viva ahí — §1.1.
