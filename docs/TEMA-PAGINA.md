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
| `navbar.explorar.visible` | bool | `true` | Botón «Explorar eventos». INVARIANTE: sólo sale cuando la persona llegó desde el explorador de GESTEK; con un enlace directo, nunca (ni con true). |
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
| `tipografia.titulos` | marca / sistema / serif / elegante / mono / redondeada / condensada / manuscrita | `marca` | Carácter de los títulos. `marca` = la de GESTEK; `serif`/`elegante` con remates, `mono` técnica, `redondeada` amable, `condensada` estrecha, `manuscrita` cursiva. |
| `tipografia.texto` | marca / sistema / serif / elegante / mono / redondeada / condensada / manuscrita | `marca` | Carácter del texto corrido y de los botones. |
| `tipografia.peso_titulos` | normal / medio / negrita / extranegrita | `negrita` | Grosor de los títulos. |
| `tipografia.escala` | número 0.85–1.3 × | `1` | Multiplica el tamaño base del texto de la página (1 = normal). |
| `tipografia.mayusculas_titulos` | bool | `false` | Títulos de sección en MAYÚSCULAS. |
| `disposicion.ancho` | angosto / normal / ancho / completo | `normal` | Ancho máximo del contenido: angosto 42rem, normal 56rem, ancho 72rem, completo sin tope. |
| `disposicion.espaciado` | compacto / normal / amplio | `normal` | Aire vertical entre secciones. |
| `disposicion.orden_bloques` | orden de portada, galeria_evento, titulo, descripcion, info, direccion, links, tickets, hero, texto, speakers, sponsors, mapa, countdown, galeria, programacion_imagenes, video, redes, faq, recompensas, expositores, registrar_stand, agenda, torneos, codigo, mapa_evento, cta, cita, separador, lienzo | `[]` | Tipos de bloque en el orden en que quieres verlos (ej. ["tickets","descripcion"]). Los que no nombres conservan su orden y van DESPUÉS. Lista vacía = el orden del editor. Datos y validación no cambian. |
| `disposicion.ocultar_bloques` | orden de portada, galeria_evento, titulo, descripcion, info, direccion, links, tickets, hero, texto, speakers, sponsors, mapa, countdown, galeria, programacion_imagenes, video, redes, faq, recompensas, expositores, registrar_stand, agenda, torneos, codigo, mapa_evento, cta, cita, separador, lienzo | `[]` | Tipos de bloque que NO se pintan en la página. Nunca esconde la compra de boletas: `tickets` se ignora aquí. |
| `aviso_entrada.visible` | bool | `true` | La línea «¿Ya te registraste? Ver mi entrada». |
| `aviso_entrada.texto` | texto ≤80 | `¿Ya te registraste?` | Texto antes del enlace. |
| `aviso_entrada.texto_enlace` | texto ≤40 | `Ver mi entrada` | Texto del enlace/botón. |
| `aviso_entrada.estilo` | texto / boton / tarjeta | `texto` | Cómo se pinta. |
| `aviso_entrada.alineacion` | izquierda / centro / derecha | `izquierda` | Alineación. |
| `aviso_entrada.formulario.titulo` | texto ≤80 | `Busca tu entrada` | Título del formulario. |
| `aviso_entrada.formulario.ayuda` | texto ≤180 | `Escribe el correo con el que te registraste y el código de tu entrada (está en el correo de confirmación).` | Ayuda bajo el título. |
| `aviso_entrada.formulario.etiqueta_correo` | texto ≤30 | `Correo` | Rótulo del campo de correo. |
| `aviso_entrada.formulario.etiqueta_codigo` | texto ≤30 | `Código` | Rótulo del campo de código. |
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
| `boletas.encabezado` | texto ≤60 | `Boletas disponibles` | Título de la sección de boletas (va suelto, sin caja). |
| `boletas.mostrar_encabezado` | bool | `true` | Mostrar el título. |
| `boletas.contenedor` | bool | `false` | true: envuelve toda la lista en una caja con el `estilo`. Por defecto NO hay caja: cada boleta es su propia tarjeta. |
| `boletas.estilo` | predeterminada / plana / borde / elevada / cristal | `predeterminada` | Aspecto de cada boleta (y de la caja, si `contenedor`). |
| `boletas.radio` | ninguno / sm / md / lg / xl | `xl` | Redondeo de las tarjetas. |
| `boletas.tarjeta.disposicion` | auto / horizontal / vertical | `auto` | `horizontal`: escarapela a un lado de los datos; `vertical`: arriba. `auto` lo decide el ancho. |
| `boletas.tarjeta.alineacion` | izquierda / centro / derecha | `izquierda` | Alineación del texto de la boleta. |
| `boletas.tarjeta.mostrar_descripcion` | bool | `true` | La descripción del tipo de boleta. |
| `boletas.tarjeta.mostrar_avisos` | bool | `true` | Avisos de fecha límite, cierre de venta y «Quedan N». |
| `boletas.tarjeta.etiqueta_gratis` | texto ≤24 | `Gratis` | Lo que se lee en lugar del precio de una boleta sin costo. |
| `boletas.tarjeta.etiqueta_agotado` | texto ≤24 | `Agotado` | Texto del botón cuando no quedan cupos. |
| `boletas.tarjeta.colores.fondo` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Fondo de cada boleta (null = el del `estilo`). |
| `boletas.tarjeta.colores.texto` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Color del nombre y del precio. |
| `boletas.tarjeta.colores.borde` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Color del borde. |
| `boletas.tarjeta.colores.acento` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Color del precio y de los detalles destacados. |
| `boletas.disenos` | lista (máx 6) de objetos |  | Diseños propios por tipo de boleta: hasta 6. Ej.: Platea y Gradería con el mismo diseño y la Mesa VIP con otro. |
| `boletas.disenos[].nombre` | texto ≤40 | `` | Nombre del diseño, para reconocerlo (no se ve en la página). |
| `boletas.disenos[].tipos` | lista de hasta 30 ids de boleta | `[]` | Ids de los tipos de boleta que usan este diseño (`GESTEK.evento.boletas[].id` o los de «Entradas»). Varias boletas pueden compartir diseño; si una boleta aparece en dos, manda el primero. Las que no estén en ninguno usan `boletas.tarjeta`. |
| `boletas.disenos[].etiqueta` | texto ≤32 | `` | Cinta destacada encima de la boleta («VIP», «La experiencia completa»). Vacío: sin cinta. |
| `boletas.disenos[].estilo` | heredar / predeterminada / plana / borde / elevada / cristal | `heredar` | Aspecto de esta boleta. `heredar` = el de `boletas.estilo`. |
| `boletas.disenos[].radio` | heredar / ninguno / sm / md / lg / xl | `heredar` | Redondeo. `heredar` = el de `boletas.radio`. |
| `boletas.disenos[].disposicion` | heredar / auto / horizontal / vertical | `heredar` | Disposición. `heredar` = la de `boletas.tarjeta`. |
| `boletas.disenos[].imagen_fondo` | enlace seguro / imagen | — | Imagen de fondo de la tarjeta (https). Se oscurece para que el texto se lea. |
| `boletas.disenos[].colores` | obj |  |  |
| `boletas.disenos[].formulario` | obj |  | El formulario de reserva / compra de las boletas de este diseño. Lo que quede en null o `heredar` sale de `compra`. Los CAMPOS que se piden y su validación no cambian: son del evento. |
| `boletas.columnas` | auto / 1 / 2 | `auto` | Boletas por fila. |
| `boletas.mostrar_precio` | bool | `true` | Mostrar el precio. |
| `boletas.boton.texto` | texto ≤30 | `Comprar` | Texto del botón de boletas de pago. |
| `boletas.boton.texto_gratis` | texto ≤30 | `Regístrate` | Texto en boletas gratuitas. |
| `boletas.boton.estilo` | predeterminado / marca / contorno / suave | `predeterminado` | Aspecto. |
| `boletas.boton.forma` | pildora / redondeado / cuadrado | `pildora` | Forma. |
| `boletas.boton.color` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Color de fondo (null = el de la marca). |
| `boletas.boton.color_texto` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Color del texto del botón. |
| `pie.visible` | bool | `true` | El pie PROPIO del evento (volver, línea de texto). La marca de agua de GESTEK queda siempre: no depende de esto. |
| `pie.mostrar_volver` | bool | `true` | El enlace «Volver a explorar». INVARIANTE: sólo sale si la persona llegó desde el explorador de GESTEK. |
| `pie.texto_volver` | texto ≤40 | `Volver a explorar` | Texto del enlace. |
| `pie.texto` | texto ≤160 | — | Línea propia encima de la firma. |
| `pie.mostrar_firma` | bool | `true` | OBSOLETO: se acepta y se ignora. La marca de agua «Eventos gestionados con GESTEK» es un invariante: no se puede quitar. |
| `pie.alineacion` | izquierda / centro / derecha | `centro` | Alineación del pie propio. |
| `marca_agua.estilo` | sello / barra / minimo | `sello` | Diseño de la marca de agua de GESTEK al pie de TODAS las páginas públicas: `sello` (insignia con el nudo), `barra` (franja de lado a lado), `minimo` (una línea). El TEXTO y el enlace son de GESTEK y no cambian ni se pueden ocultar. |
| `marca_agua.alineacion` | izquierda / centro / derecha | `centro` | Dónde va la marca de agua. |
| `marca_agua.tono` | auto / claro / oscuro | `auto` | Contraste con tu fondo: `claro` para fondos oscuros, `oscuro` para fondos claros. |
| `compra.ancho` | angosto / normal / ancho | `normal` | Ancho del formulario de compra / registro (modal). |
| `compra.radio` | ninguno / sm / md / lg / xl | `xl` | Redondeo del modal. |
| `compra.estilo` | predeterminado / plano / cristal / elevado | `predeterminado` | Aspecto del modal. |
| `compra.titulo` | texto ≤80 | — | Título del modal (null = el de siempre, con el nombre de la boleta). |
| `compra.texto_boton` | texto ≤30 | — | Texto del botón de confirmar (null = el de siempre). |
| `compra.texto_codigo` | texto ≤40 | `¿Tienes un código?` | Texto del campo de código promocional (tuteo, no voseo). |
| `compra.boton_estilo` | predeterminado / marca / contorno / suave | `predeterminado` | Aspecto del botón principal. |
| `compra.boton_forma` | pildora / redondeado / cuadrado | `pildora` | Forma del botón principal. |
| `compra.texto_cancelar` | texto ≤20 | — | Texto del botón para cerrar (null = «Cancelar»). |
| `compra.nota` | texto ≤160 | — | Línea bajo el precio de la cabecera («Incluye el kit de bienvenida»). |
| `compra.cabecera` | auto / solida / degradado / imagen / ninguna | `auto` | Cabecera con el nombre y el precio de la boleta: `auto` = la de siempre (o la franja de la escarapela si la hay), `solida` = `colores.cabecera`, `degradado` = de `colores.cabecera` a `colores.cabecera_fin` (o al acento), `imagen` = `cabecera_imagen` oscurecida, `ninguna` = sin franja. |
| `compra.cabecera_imagen` | enlace seguro / imagen | — | Imagen de la cabecera si `cabecera` = `imagen` (https). |
| `compra.campos` | relleno / contorno / linea | `relleno` | Estilo de los campos: `relleno` (caja con fondo), `contorno` (sólo borde) o `linea` (sólo la línea de abajo). |
| `compra.columnas` | auto / 1 / 2 | `auto` | Columnas de los campos en pantallas anchas (`auto` = dos). En el móvil siempre una. |
| `compra.mostrar_ya_registrado` | bool | `true` | El recuadro «¿Ya te registraste antes?» que trae los datos de una boleta anterior. |
| `compra.colores.fondo` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Fondo del modal. |
| `compra.colores.texto` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Texto del modal. |
| `compra.colores.acento` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Botón principal y detalles. |
| `compra.colores.borde` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Borde del modal. |
| `compra.colores.cabecera` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Fondo de la cabecera (nombre y precio de la boleta). |
| `compra.colores.cabecera_fin` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Segundo color si la cabecera es `degradado` (null = el acento). |
| `compra.colores.cabecera_texto` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Texto de la cabecera (null = el que se lea sobre su fondo). |
| `compra.colores.campo_fondo` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Fondo de los campos. |
| `compra.colores.campo_texto` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Texto de los campos. |
| `compra.colores.campo_borde` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Borde de los campos. |
| `compra.colores.boton_texto` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Texto del botón principal (null = el que se lea sobre el acento). |
| `espacio.encabezado` | texto ≤80 | — | Título de la página «Espacio del evento» / agenda (null = el de siempre). |
| `espacio.vista` | lista / tarjetas / compacta | `lista` | Cómo se pintan las sesiones: `lista` filas, `tarjetas` rejilla, `compacta` sólo hora y título. |
| `espacio.estilo` | predeterminada / plana / borde / elevada / cristal | `predeterminada` | Aspecto de cada sesión. |
| `espacio.radio` | ninguno / sm / md / lg / xl | `xl` | Redondeo. |
| `espacio.mostrar_cupos` | bool | `true` | El cupo restante de cada sesión. |
| `espacio.mostrar_ponentes` | bool | `true` | Quién la da. |
| `espacio.agrupar_por_dia` | bool | `true` | Un encabezado por día. |
| `espacio.colores.fondo` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Fondo de cada sesión. |
| `espacio.colores.texto` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Texto. |
| `espacio.colores.acento` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Hora y detalles destacados. |
| `espacio.colores.borde` | color (#hex, rgb(), hsl(), transparent, var(--brand-primary)) | — | Borde. |
| `escarapelas.mostrar_en_boletas` | bool | `true` | Enseñar el diseño de la escarapela dentro de cada boleta. |
| `escarapelas.posicion` | izquierda / arriba | `izquierda` | Dónde va respecto a los datos. |
| `escarapelas.tamano` | sin / pequena / normal / grande | `normal` | Tamaño (`sin` la quita). |

## Lo que el tema NO controla

- El **contenido** de las secciones y qué bloques existen: es el editor visual / `guardar_landing` (el tema sí decide su orden con `disposicion.orden_bloques` y puede esconder los que no son la compra).
- Los **campos del formulario de compra** (qué se pregunta): los define el organizador en la pestaña Formulario; el tema sólo viste el modal (`compra`).
- La **barra fija de compra del móvil** toma el texto del botón del tema, pero no su forma ni su estilo.
- **Fuentes propias, CSS, HTML o JS: no existen a propósito.** Las tipografías son caracteres de una lista cerrada de pilas del sistema. Para una página 100 % a medida está la «página hecha por IA» (HTML en iframe con sandbox); sus invariantes (marca de agua, integridad de datos) quedan por fuera del iframe.
