# El tema de la página pública

GESTEK aporta la **información** del evento (título, fechas, boletas, agenda, ponentes). El **diseño** —barra de
navegación, aviso «Ver mi entrada», logo, fondo, animaciones, tarjetas de boletas, pie, escarapelas— lo
decide quien organiza: a mano en *Modo desarrollador → Tema* o con su IA por MCP. Es **un JSON con claves
cerradas y valores acotados**; no hay CSS ni HTML libre. Se guarda en `eventos.page_json.tema` (sin migración).

Fuente única: `lib/temaPagina.js` (`ESQUEMA`). De ahí salen la validación, los valores por defecto y la tabla de
abajo. El frontend recibe los defectos y los rangos de `src/lib/temaEsquema.js`, que se regenera con:

```
node scripts/generarEsquemaTema.js ../gestor-eventos-frontend/src/lib/temaEsquema.js
```

## Reglas del JSON

- **Disperso.** Se guarda sólo lo que se cambia; lo demás cae al defecto al pintar. Con `{}` la página se ve como siempre.
- **Parche.** Los objetos se mezclan por clave; las **listas se reemplazan enteras**; `null` devuelve un campo a su defecto.
- **Estricto.** Una clave que no existe, un valor fuera de rango, un color que no sea `#hex`/`rgb()`/`hsl()`/`transparent`/`var(--brand-primary|accent|boton)`
  o un enlace que no pase `enlaceSeguro` (https, http, mailto, tel, `#ancla`, ruta propia) **rechaza todo el parche** y no guarda nada. El error dice qué campo.
- **Imágenes** (`fondo.imagen.url`, `logo.imagen_url`): https o ruta propia, sin espacios, comillas ni paréntesis.
- **Tope:** 24 KB por tema. Máximo 8 enlaces propios en la barra.
- El frontend **vuelve a sanear** al pintar (segunda barrera): lo inválido cae al defecto, nunca llega a CSS.
- El `eventos.navbar` anterior al tema (alineación, mostrar_explorar, enlaces, secciones) sigue mandando donde el tema no dice nada.
- Una sección con `_anim` propio (editor visual) conserva su animación; el tema cambia la de las demás. Igual el título y el texto del botón de boletas: gana el tema **si lo cambiaste**; si no, el valor del bloque.

## Flujo (el mismo que la página hecha por IA)

1. `ver_tema_pagina { evento_id, esquema: true }` — tema publicado, borrador, pendiente, tema efectivo y esta documentación.
2. `editar_tema_pagina { evento_id, parche }` — valida y guarda un **BORRADOR**. Devuelve `hash` y `url_vista_previa`
   (`/explorar/<slug>?vista_tema=borrador`; sólo la ve el dueño con su sesión de GESTEK). Itera cuantas veces quieras.
3. Con el **OK explícito** del usuario: `publicar_tema_pagina { evento_id, hash }`. **No publica**: deja una publicación
   *pendiente* y el dueño la confirma (o rechaza) en GESTEK → Modo desarrollador → Tema. Hasta entonces el público ve el tema anterior.
   Si el borrador cambia después de pedir publicar, la pendiente se anula.
4. `descartar_borrador_tema { evento_id }` — vuelve a lo publicado.

Alcances del token: `ver_*` → leer; `editar_tema_pagina` / `descartar_borrador_tema` → «Diseñar la página» (`pagina`) o «Crear y editar»;
`publicar_tema_pagina` → «Publicar y cancelar». Rutas del panel: `GET/PUT/DELETE /eventos/:id/tema(/borrador)`, `POST …/tema/validar`,
`POST …/tema/publicar`, `POST …/tema/pendiente/{confirmar,rechazar}` (publicar y confirmar piden `publicar_evento`).

El borrador y la pendiente **no salen en la lectura pública** del evento, y el `PATCH /eventos/:id` genérico no puede escribir `tema*`.

## Ejemplo

```json
{
  "version": 1,
  "navbar": {
    "estilo": "transparente",
    "forma_botones": "cuadrado",
    "fija": false,
    "explorar": {
      "texto": "Inicio",
      "icono": "ninguno"
    },
    "panel": {
      "visible": false
    },
    "compartir": {
      "texto": "Compartir 999"
    },
    "colores": {
      "texto": "#F5F5F5",
      "borde": "rgba(255,255,255,.25)"
    },
    "enlaces": [
      {
        "texto": "Música",
        "url": "https://example.com/musica",
        "icono": "show",
        "nueva_pestana": true
      }
    ]
  },
  "fondo": {
    "tipo": "degradado",
    "degradado": {
      "angulo": 160,
      "colores": [
        "#05010F",
        "#2A0B4D"
      ]
    },
    "patron": {
      "tipo": "puntos",
      "opacidad": 0.1
    }
  },
  "logo": {
    "tamano_barra": 40,
    "forma_barra": "redondeado"
  },
  "animaciones": {
    "entrada": "subir",
    "duracion": 0.7,
    "escalonado": 0.08,
    "al_scroll": true
  },
  "boletas": {
    "encabezado": "Tu entrada",
    "boton": {
      "texto": "Quiero ir",
      "estilo": "contorno"
    }
  },
  "pie": {
    "texto": "Hecho con amor por la comunidad"
  }
}
```

Animaciones de entrada: `ninguna`, `predeterminada`, `aparecer`, `subir`, `bajar`, `zoom`, `izq`, `der`, `rebote`, `girar`, `voltear`, `desenfoque`.
Iconos: `ninguno`, `por_defecto` y los de GESTEK (`flecha`, `compartir`, `panel`, `show`, `estrella`, `trofeo`, `pin`, `calendario`, `entrada`, `megafono`…; la lista completa la devuelve `ver_tema_pagina`).

## Consejos de diseño para una IA

- `navbar.estilo: "transparente"` con `fija: true` deja pasar el contenido por debajo al hacer scroll; para barras fijas prefiere `difuminada` o `solida`.
- Con fondo de imagen usa `fondo.imagen.oscurecer` (0.3–0.6) para que el texto se lea.
- Deja `animaciones.respetar_movimiento_reducido` en `true`: apaga el movimiento a quien lo pidió en su sistema.
- Cambia poco y enseña el borrador: es más fácil aprobar cinco campos que cincuenta.

## Campos

| Campo | Tipo | Defecto | Qué hace |
|---|---|---|---|
| `version` | version | `1` | Versión del esquema. Siempre 1. |
| `navbar.visible` | bool | `true` | false oculta TODA la barra superior. |
| `navbar.fija` | bool | `true` | true: se queda pegada arriba al hacer scroll. |
| `navbar.estilo` | difuminada / solida / transparente / linea | `difuminada` | Aspecto del fondo de la barra. |
| `navbar.distribucion` | entre / inicio / centro / fin | `entre` | Cómo se reparten los grupos: `entre` = extremos opuestos. |
| `navbar.forma_botones` | pildora / redondeado / cuadrado | `pildora` | Forma de los botones de la barra. |
| `navbar.colores.fondo` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Color de fondo de la barra (null = el de la página). |
| `navbar.colores.texto` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Color del texto de los botones. |
| `navbar.colores.borde` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Color del borde de la barra y de los botones. |
| `navbar.colores.activo` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Color de fondo del botón de la página actual. |
| `navbar.orden` | orden de explorar, paginas, panel, enlaces, secciones, compartir | `["explorar","paginas","panel","enlaces","secciones","compartir"]` | Orden de los grupos. Los que no nombres se añaden al final en su orden normal. |
| `navbar.explorar.visible` | bool | `true` | Botón «Explorar eventos» (no sale en modo embebido). |
| `navbar.explorar.texto` | texto ≤40 | `Explorar eventos` | Texto. |
| `navbar.explorar.icono` | icono (ver iconos) | `flecha` | Icono. |
| `navbar.explorar.url` | enlace seguro / imagen | — | Destino. null = la vitrina de GESTEK. |
| `navbar.panel.visible` | bool | `true` | Botón «Mi panel» (sólo lo ve quien tiene sesión). |
| `navbar.panel.texto` | texto ≤40 | `Mi panel` | Texto. |
| `navbar.panel.icono` | icono (ver iconos) | `panel` | Icono. |
| `navbar.compartir.visible` | bool | `true` | Botón «Compartir». |
| `navbar.compartir.texto` | texto ≤40 | `Compartir` | Texto. |
| `navbar.compartir.icono` | icono (ver iconos) | `por_defecto` | Icono. `por_defecto` = el de compartir. |
| `navbar.paginas.visible` | bool | `true` | Las pestañas de las páginas del evento (cuando hay más de una). |
| `navbar.paginas.estilo` | pildoras / texto / subrayado | `pildoras` | Cómo se marca la página actual. |
| `navbar.secciones.visible` | bool | `true` | false oculta TODOS los botones de secciones (torneo, mapa…). |
| `navbar.secciones.networking.modo` | auto / si / no | `auto` | `auto` sale si la sección existe; `si` siempre; `no` nunca. |
| `navbar.secciones.networking.texto` | texto ≤40 | `Rueda de negocios` | Texto del botón. |
| `navbar.secciones.networking.icono` | icono (ver iconos) | `por_defecto` | Icono del botón. `por_defecto` = el de la sección; `ninguno` lo quita. |
| `navbar.secciones.torneo.modo` | auto / si / no | `auto` | `auto` sale si la sección existe; `si` siempre; `no` nunca. |
| `navbar.secciones.torneo.texto` | texto ≤40 | `Torneo` | Texto del botón. |
| `navbar.secciones.torneo.icono` | icono (ver iconos) | `por_defecto` | Icono del botón. `por_defecto` = el de la sección; `ninguno` lo quita. |
| `navbar.secciones.espacio.modo` | auto / si / no | `auto` | `auto` sale si la sección existe; `si` siempre; `no` nunca. |
| `navbar.secciones.espacio.texto` | texto ≤40 | `Espacio del evento` | Texto del botón. |
| `navbar.secciones.espacio.icono` | icono (ver iconos) | `por_defecto` | Icono del botón. `por_defecto` = el de la sección; `ninguno` lo quita. |
| `navbar.secciones.ranking.modo` | auto / si / no | `auto` | `auto` sale si la sección existe; `si` siempre; `no` nunca. |
| `navbar.secciones.ranking.texto` | texto ≤40 | `Ranking` | Texto del botón. |
| `navbar.secciones.ranking.icono` | icono (ver iconos) | `por_defecto` | Icono del botón. `por_defecto` = el de la sección; `ninguno` lo quita. |
| `navbar.secciones.mapa.modo` | auto / si / no | `auto` | `auto` sale si la sección existe; `si` siempre; `no` nunca. |
| `navbar.secciones.mapa.texto` | texto ≤40 | `Mapa del evento` | Texto del botón. |
| `navbar.secciones.mapa.icono` | icono (ver iconos) | `por_defecto` | Icono del botón. `por_defecto` = el de la sección; `ninguno` lo quita. |
| `navbar.enlaces` | lista (máx 8) de objetos |  | Enlaces propios de la barra. |
| `navbar.enlaces[].texto` | texto ≤40 | `` | Texto (obligatorio). |
| `navbar.enlaces[].url` | enlace seguro / imagen | `` | Destino (obligatorio): https, mailto, tel, #ancla o ruta. |
| `navbar.enlaces[].icono` | icono (ver iconos) | `ninguno` | Icono. |
| `navbar.enlaces[].nueva_pestana` | bool | `false` | Abrir en pestaña nueva (sólo http/https). |
| `aviso_entrada.visible` | bool | `true` | La línea «¿Ya te registraste? Ver mi entrada». |
| `aviso_entrada.texto` | texto ≤80 | `¿Ya te registraste?` | Texto antes del enlace. |
| `aviso_entrada.texto_enlace` | texto ≤40 | `Ver mi entrada` | Texto del enlace/botón. |
| `aviso_entrada.estilo` | texto / boton / tarjeta | `texto` | Cómo se pinta. |
| `aviso_entrada.alineacion` | izquierda / centro / derecha | `izquierda` | Alineación. |
| `aviso_entrada.formulario.titulo` | texto ≤80 | `Escribe el código de tu entrada` | Título del campo. |
| `aviso_entrada.formulario.ayuda` | texto ≤140 | `Está en el correo de confirmación y en tu entrada.` | Ayuda bajo el título. |
| `aviso_entrada.formulario.boton` | texto ≤24 | `Buscar` | Botón de buscar. |
| `aviso_entrada.conocida.titulo` | texto ≤100 | `Ya tienes tu boleta para este evento` | Título cuando ya la reconoció. |
| `aviso_entrada.conocida.boton_boleta` | texto ≤30 | `Ver mi boleta` | Botón a la boleta. |
| `aviso_entrada.conocida.boton_actividades` | texto ≤30 | `Ver actividades` | Botón a las actividades. |
| `aviso_entrada.conocida.mostrar_actividades` | bool | `true` | Mostrar el botón de actividades. |
| `logo.visible_en_barra` | bool | `true` | Logo dentro de la barra. |
| `logo.visible_en_encabezado` | bool | `true` | Logo grande arriba cuando no hay portada. |
| `logo.imagen_url` | enlace seguro / imagen | — | Imagen propia que sustituye al logo de la marca (https o ruta). |
| `logo.tamano_barra` | número 16–96 px | `32` | Lado del logo en la barra. |
| `logo.tamano_encabezado` | número 48–240 px | `96` | Lado del logo grande. |
| `logo.forma_barra` | circulo / redondeado / cuadrado / libre | `circulo` | `libre` = sin recorte. |
| `logo.forma_encabezado` | circulo / redondeado / cuadrado / libre | `redondeado` | `libre` = sin recorte. |
| `fondo.tipo` | marca / color / degradado / imagen | `marca` | `marca` = el color de fondo de la marca de siempre. |
| `fondo.color` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | `#070C18` | Color (tipo `color`, y base de patrones). |
| `fondo.degradado.angulo` | número 0–360 grados | `160` | Ángulo. |
| `fondo.degradado.colores` | lista de 2–5 colores | `["#070C18","#1B1240"]` | De 2 a 5 colores. |
| `fondo.imagen.url` | enlace seguro / imagen | — | Imagen de fondo (https o ruta). Obligatoria con tipo `imagen`. |
| `fondo.imagen.ajuste` | cubrir / contener / mosaico | `cubrir` | Cómo ocupa la pantalla. |
| `fondo.imagen.posicion` | centro / arriba / abajo / izquierda / derecha | `centro` | Qué parte se ve. |
| `fondo.imagen.fija` | bool | `true` | Se queda quieta al hacer scroll. |
| `fondo.imagen.oscurecer` | número 0–0.9 0–0.9 | `0.45` | Velo oscuro encima para que se lea el texto. |
| `fondo.patron.tipo` | ninguno / puntos / rejilla / lineas / diagonal | `ninguno` | Dibujo repetido encima del fondo. |
| `fondo.patron.color` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | `#FFFFFF` | Color del dibujo. |
| `fondo.patron.opacidad` | número 0–0.5 0–0.5 | `0.08` | Opacidad. |
| `fondo.patron.tamano` | número 8–120 px | `24` | Separación. |
| `animaciones.activas` | bool | `true` | false apaga TODAS las animaciones de entrada. |
| `animaciones.entrada` | ninguna / predeterminada / aparecer / subir / bajar / zoom / izq / der / rebote / girar / voltear / desenfoque | `predeterminada` | Animación de cada sección. Una sección con `_anim` propio la conserva. |
| `animaciones.duracion` | número 0.1–3 s | `0.4` | Duración. |
| `animaciones.escalonado` | número 0–0.6 s | `0` | Retraso extra acumulado entre secciones sucesivas. |
| `animaciones.al_scroll` | bool | `false` | true: cada sección anima al entrar en pantalla en vez de al cargar. |
| `animaciones.respetar_movimiento_reducido` | bool | `true` | Apaga las animaciones a quien pidió menos movimiento. Déjalo en true. |
| `boletas.encabezado` | texto ≤60 | `Boletas disponibles` | Título de la tarjeta de boletas. |
| `boletas.mostrar_encabezado` | bool | `true` | Mostrar el título. |
| `boletas.estilo` | predeterminada / plana / borde / elevada / cristal | `predeterminada` | Aspecto de la tarjeta contenedora y de cada boleta. |
| `boletas.radio` | ninguno / sm / md / lg / xl | `xl` | Redondeo de las tarjetas. |
| `boletas.columnas` | auto / 1 / 2 | `auto` | Boletas por fila. |
| `boletas.mostrar_precio` | bool | `true` | Mostrar el precio. |
| `boletas.boton.texto` | texto ≤30 | `Comprar` | Texto del botón de boletas de pago. |
| `boletas.boton.texto_gratis` | texto ≤30 | `Regístrate` | Texto en boletas gratuitas. |
| `boletas.boton.estilo` | predeterminado / marca / contorno / suave | `predeterminado` | Aspecto. |
| `boletas.boton.forma` | pildora / redondeado / cuadrado | `pildora` | Forma. |
| `boletas.boton.color` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Color de fondo (null = el de la marca). |
| `boletas.boton.color_texto` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Color del texto del botón. |
| `pie.visible` | bool | `true` | Todo el pie de la página. |
| `pie.mostrar_volver` | bool | `true` | El enlace «Volver a explorar». |
| `pie.texto_volver` | texto ≤40 | `Volver a explorar` | Texto del enlace. |
| `pie.texto` | texto ≤160 | — | Línea propia encima de la firma. |
| `pie.mostrar_firma` | bool | `true` | «Eventos gestionados con GESTEK». Aun con true, la marca blanca del evento la sigue ocultando. |
| `pie.alineacion` | izquierda / centro / derecha | `centro` | Alineación. |
| `escarapelas.mostrar_en_boletas` | bool | `true` | Enseñar el diseño de la escarapela dentro de cada boleta. |
| `escarapelas.posicion` | izquierda / arriba | `izquierda` | Dónde va respecto a los datos. |
| `escarapelas.tamano` | sin / pequena / normal / grande | `normal` | Tamaño (`sin` la quita). |

## Lo que el tema NO controla (todavía)

- La **estructura de las secciones** (qué bloques hay y su orden) y su contenido: es el editor visual / `guardar_landing`.
- Los colores y la tipografía **de marca** (`branding`: primary, accent, bg, font, radius) siguen en la marca; el tema añade colores sólo para la barra, los botones de boletas, el fondo y el patrón.
- El **diseño de la agenda y del calendario** (lista, tarjetas, línea de tiempo…): no está en el esquema v1 a propósito — una opción que se guarda y no cambia nada es peor que no tenerla. Entra en una v2 cuando las pantallas de agenda lean del tema.
- La **barra fija de compra del móvil** toma el texto del botón del tema, pero no su forma ni su estilo.
- Los **modales** (registro, pago, lista de espera) y las pantallas internas (`/mi-ticket`, verificación) siguen siendo de GESTEK.
- **Fuentes propias, CSS, HTML o JS: no existen a propósito.** Para una página 100 % a medida está la «página hecha por IA» (HTML en iframe con sandbox).
