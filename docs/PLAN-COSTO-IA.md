# GESTEK: que la IA se pague sola

Fecha: 2026-12-08. Decisión del dueño: **modelo `claude-sonnet-5`** y **tope de
USD 0.50 por organizador** en la prueba gratuita.

Todo lo medido aquí sale del código de `lib/agente.js` en `origin/main` el
8-dic-2026, no de estimaciones de catálogo.

---

## 0. El problema, en una línea

Cuando un organizador no conecta su propia llave, Gestbot cae a la llave de la
plataforma y **el consumo lo paga GESTEK**. Hoy no hay ni medidor ni tope: no
se sabe cuánto se gasta ni quién lo gasta.

### Lo que YA protege (y es bastante)

Cinco techos que ya están puestos y que hay que conservar:

| Tope | Dónde | Qué evita |
|---|---|---|
| 26 de 96 herramientas | `seleccionarTools()` | mandar el catálogo entero |
| 16 mensajes de historial | `lib/agente.js:3942` | que una charla larga crezca sin fin |
| 6 vueltas de bucle | `GUARD_MAX` | que el agente se enrede llamando tools |
| 2.048 tokens de salida | `max_tokens` | respuestas kilométricas |
| topes dentro de cada tool | 60 asistentes, 25 eventos, 100 de auditoría | el reventón de verdad |

Por eso **una sola petición no puede vaciar la bolsa**: el techo absoluto de un
turno ronda los USD 0.70 con el modelo de hoy. Lo que sí puede vaciarla es el
goteo de muchas cuentas sin llave propia.

### Lo que ya existe y hay que reusar

- **`lib/conexionIA.js`** — el organizador conecta su llave (cifrada,
  verificada) y paga su consumo. **Ésta es la autosuficiencia de verdad**; el
  cobro es la segunda puerta, no la primera.
- **`profiles.plan`, `plan_expires_at`, `plan_payment_id`** — siguen en la base.
- **`payment_transactions`** con `kind = 'plan'` y `user_id`, con su RLS.
- **`/me/agente/estado`** ya devuelve `requierePro: false` y el frontend ya lo lee.

> **La lección del Plan Pro.** Se construyó y se retiró. `routes/pagos.js` lo
> explica: *«ciento treinta y cinco líneas que ningún cliente llamaba —el
> frontend no tenía pantalla de plan—»*. Se levantó el muro antes que la
> pantalla. **Este plan no vuelve a separarlos: el corte y la pantalla salen en
> la misma entrega.**

---

## 1. Los números que sostienen la decisión

Costo por turno, medido sobre el prefijo real (system 849 tokens, selección de
26 herramientas 4.448 tokens):

| Modelo | Turno típico | Turno de diseño (6 vueltas) |
|---|---|---|
| `claude-opus-5` (hoy) | 0.0595 | 0.3292 |
| **`claude-sonnet-5` (elegido)** | **0.0233** | **0.1317** |
| `claude-haiku-5-5` | 0.0012 | 0.0066 |

Con el tope de USD 0.50 y Sonnet 5, cada organizador recibe de prueba
**≈ 21 turnos típicos o 3 páginas diseñadas**, y los USD 100 cubren
**200 cuentas**.

> Estos números son una **estimación** (3,5 caracteres por token). La Fase 2
> existe precisamente para reemplazarlos por medidas reales antes de que el
> tope empiece a morder.

---

## Fase 0 — Hoy, sin tocar código

**Poner un límite de gasto a la llave de plataforma en console.anthropic.com.**

Es el único tope que no depende de que nuestro código esté bien, y son tres
clics. Mientras las fases 1-3 no estén desplegadas, es la única red que hay.

- [ ] Límite mensual en la Consola sobre la llave del `.env` de cPanel.
- [ ] Alerta de correo al 50 % y al 80 %.

---

## Fase 1 — El modelo

**Riesgo: bajo. Dos líneas. Vuelta atrás con una variable de entorno.**

| Archivo | Hoy | Queda |
|---|---|---|
| `lib/conexionIA.js:20` | `MODELO_DEFECTO = 'claude-opus-5'` | `'claude-sonnet-5'` |
| `lib/agente.js:62` | `ANTHROPIC_MODEL \|\| 'claude-opus-5'` | `\|\| 'claude-sonnet-5'` |

### Por qué Sonnet 5 y no Sonnet 5.5

Los dos cuestan lo mismo (USD 2 / 10 por millón). La diferencia que decide:

- **Sonnet 5 acepta `thinking: { type: 'disabled' }`**, que es lo que manda
  `chatAnthropic` hoy. **Sonnet 5.5 y Opus 5.5 devuelven 400 con eso.** Es
  decir: Sonnet 5 entra sin tocar nada más; los otros dos exigirían cambiar el
  `thinking` en el mismo commit o el chat muere entero.
- Sonnet 5.5 tiene lectura de caché más barata (0.10 contra 0.20 por millón).
  Si algún día se quiere ese ahorro, **el cambio de modelo y el de `thinking`
  van juntos o no van**.

### Lo que NO cambia

`verConexion()` lee `data.opciones?.modelo || MODELO_DEFECTO`. Quien ya eligió
modelo en Ajustes → Conexiones **conserva el suyo**: paga con su llave y no es
nuestro cambiarle la decisión. La constante sólo afecta a quien no eligió.

### Verificación

- [ ] `npm test` en verde.
- [ ] Una conversación real contra la API: crear un evento de prueba, pedir el
      resumen, llenar un formulario.
- [ ] Una petición que toque `guardar_pagina_html`, que es lo más duro.
- [ ] `/health` con el commit nuevo.

**Vuelta atrás:** `ANTHROPIC_MODEL=claude-opus-5` en cPanel y reiniciar.

---

## Fase 2 — El medidor (no cambia ningún comportamiento)

**Esta fase no pone ningún tope.** Sólo mide, durante dos semanas, para que el
0.50 se decida con datos propios en vez de con la estimación de arriba.

### Migración 0143

Tres sitios, porque `DATOS_PROPIOS` está encendido y los datos viven en MySQL:

1. `db/migrations/0143_consumo_del_agente.sql` — dialecto Postgres, como las 142 anteriores.
2. `db/esquema/01_tablas.sql` — el `CREATE TABLE` de MySQL.
3. `db/orden-de-carga.json` — después de `profiles`.

```
agente_consumo
  id            uuid pk
  owner_id      uuid -> profiles(id) on delete cascade
  modelo        text          -- qué modelo corrió de verdad
  llave         text          -- 'plataforma' | 'propia'  ← la columna que importa
  via           text          -- 'chat' | 'mcp' | 'crear_con_ia'
  vueltas       int           -- cuántas llamadas gastó el turno (1..6)
  tok_entrada   int
  tok_salida    int
  tok_cache_r   int
  tok_cache_w   int
  costo_usd     numeric(10,6)
  created_at    timestamptz default now()

índice (owner_id, created_at) y (llave, created_at)
```

`llave` es la columna clave: **sólo el consumo con llave de plataforma sale del
bolsillo de GESTEK**. El de la llave propia se registra para poder enseñárselo
al organizador, pero no cuenta contra ninguna cuota.

### `lib/costoIA.js` (nuevo)

Tabla de precios por modelo y el cálculo. Un solo sitio donde actualizar
precios cuando cambien.

```js
const PRECIOS = {           // USD por millón: [entrada, salida, lectura caché]
  'claude-sonnet-5'  : [2, 10, 0.20],
  'claude-opus-5'    : [5, 25, 0.50],
  'claude-haiku-5-5' : [0.10, 0.50, 0.01],
};
// la escritura de caché cuesta 1,25 × entrada
```

### `chatAnthropic`

Acumular `response.usage` **dentro del bucle** —un turno son hasta 6 llamadas—
y escribir **una fila por turno** al terminar. Sin `await` que retrase la
respuesta: si la anotación falla, el turno ya ocurrió.

### Verificación

- [ ] Una conversación deja exactamente una fila, con `vueltas` correcto.
- [ ] `tok_entrada` del medidor ≈ lo que reporta la Consola de Anthropic.
- [ ] `llave` dice `propia` cuando el organizador tiene la suya puesta.
- [ ] Con la tabla ausente, Gestbot sigue respondiendo (como `email_cola`).

---

## Fase 3 — El corte y la pantalla, en la misma entrega

**No se separan.** Ése fue el error del Plan Pro.

### `lib/cuotaIA.js` (nuevo)

```
saldoDe(ownerId) -> { gastado, tope, restante, bloqueado }
```

- El tope (`IA_TOPE_USD`, por defecto `0.50`) **sólo aplica a `llave='plataforma'`**.
  Quien conecta su llave no tiene cuota: ya paga lo suyo.
- **De por vida, no mensual.** Mensual convierte la prueba en un costo
  recurrente de GESTEK para siempre.

### El corte va DENTRO del bucle

Mirar el acumulado **antes de cada vuelta**, no una sola vez al entrar. Un turno
de diseño cuesta 0.13: quien esté en 0.46 arrancaría y terminaría en 0.59.
Seis oportunidades de cortar en vez de una.

Si se corta a media conversación, se responde con lo que ya se hizo más el
aviso. Nunca se deja una acción a medias sin decirlo.

### Las dos puertas

El mensaje al toparse ofrece **las dos**, nunca sólo el cobro:

1. **«Conectá tu propia llave»** → Ajustes → Conexiones. Gratis para GESTEK, ya
   construido, y es la salida natural del cliente técnico.
2. **«Comprá el plan»** → de momento, un «escribinos». El checkout es la Fase 5
   y no bloquea nada.

### `/me/agente/estado` y la pantalla

- [ ] El endpoint devuelve `{ saldo: { restante, tope, bloqueado } }`.
- [ ] El chat enseña lo que queda **antes** de topar, no después.
- [ ] La pantalla de bloqueo con las dos puertas.
- [ ] Conservar `requierePro: false`: el frontend lo lee y quitarlo de golpe
      deja la pantalla en un estado indefinido.

---

## Fase 4 — El router (opcional, sólo si el precio molesta)

Enrutar por lo que ya devuelve `seleccionarTools()`: si la selección trae
alguna de las **36 herramientas duras** (23 de diseño + 11 sensibles + 2
generativas), va a Sonnet 5; si no, a Haiku 5.5.

Baja el turno típico de 0.0233 a ≈ 0.0096 — el mismo medio dólar pasa de 21 a
52 turnos de prueba.

**Por qué es opcional:** son dos listas de herramientas que hay que actualizar
cada vez que nazca una nueva, y en este repo nacen seguido. Si una se olvida,
cae al modelo barato **en silencio**. Ése es el costo real, y no se paga en
dólares.

**No arrancar esta fase sin los datos de la Fase 2.**

---

## Fase 5 — El cobro (lo último)

Reconstruir el checkout sobre lo que quedó: `profiles.plan`,
`payment_transactions.kind='plan'` y Mercado Pago. **Con la pantalla primero.**

Decisión pendiente del dueño: si GESTEK quiere ser revendedor de tokens
(márgenes, IVA, devoluciones) o quedarse con la puerta de la llave propia, que
no tiene nada de eso.

---

## Orden y riesgo

| Fase | Riesgo | Cambia el comportamiento | Bloquea a |
|---|---|---|---|
| 0 · Límite en la Consola | ninguno | no | nadie |
| 1 · Modelo | bajo | sí (calidad y precio) | nadie |
| 2 · Medidor | bajo | no | la 3 |
| 3 · Corte + pantalla | **medio** | **sí: puede negar servicio** | la 4 y la 5 |
| 4 · Router | medio | sí | — |
| 5 · Cobro | alto | sí | — |

La Fase 3 es la única que puede dejar a un cliente sin Gestbot. Por eso va
detrás de dos semanas de datos reales.

## Lo que este plan NO hace

- No toca los cinco techos que ya existen. Funcionan.
- No quita la llave de plataforma como respaldo.
- No le cambia el modelo a quien ya eligió el suyo.
- No reconstruye el Plan Pro todavía.

## Convenciones

Rama `bugfix/…` → PR a `develop` → PR a `main` (el CI sólo corre en los PR a
`main`). Prueba de mutación en cada cambio. Despliegue manual en cPanel:
`git reset --hard origin/main` y `touch tmp/restart.txt`.
