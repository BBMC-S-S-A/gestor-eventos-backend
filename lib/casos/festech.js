'use strict';

/* FESTECH: el festival de ciencia, tecnología e innovación del Tolima que
 * GESTEK acompañó con su plataforma en Ibagué y El Espinal.
 *
 * Todo sale de la página pública https://festech.co/ (programación, Pijaotech,
 * Demo Day, noticias del 21 y el 24 de septiembre), usada de forma informativa
 * con permiso de los socios. Reglas con las que se escribió:
 *   · Las cifras NUNCA van exactas: se redondean hacia abajo a «Más de X».
 *   · Lo que el sitio no dice no está aquí (juego del torneo gamer, premios de
 *     robótica, ponentes sin nombrar, boletas inscritas, montos en dólares).
 *   · «Qué hizo GESTEK» describe las funciones de la plataforma; que se usaron
 *     lo confirmó el equipo de GESTEK, no festech.co (salvo registro gratuito
 *     con boleta QR, que sí aparece en festech.co/registro).
 * Nombres de personas: sólo los de las charlas públicas, tal como el sitio los
 * publica en su programación. */

const SLUG = 'festech';

const EVENTO = {
  slug: SLUG,
  titulo: 'FESTECH',
  descripcion:
    'Festival de ciencia, tecnología e innovación del Tolima — «Conecta, crea, conquista». '
    + 'Lo organiza la Alianza Innovación Tecnológica y reúne cuatro ejes: Marketing Digital, '
    + 'Smart Cities, TechVenture y Tecnologías Cuánticas. Tuvo sede en Ibagué (17 al 19 de '
    + 'septiembre de 2026) y cierre en El Espinal (23 de septiembre).',
  estado: 'finalizado',
  modalidad: 'presencial',
  fecha_inicio: '2026-09-17T08:00:00-05:00',
  fecha_fin: '2026-09-23T20:00:00-05:00',
  timezone: 'America/Bogota',
  location_nombre: 'Centro de Convenciones – Gobernación del Tolima',
  location_direccion: 'Centro de Convenciones – Gobernación del Tolima, Ibagué',
};

const CASO_EXITO = {
  publicado: true,
  orden: 0,
  titulo: 'FESTECH: un festival del Tolima, organizado de punta a punta',
  ciudad: 'Ibagué y El Espinal',
  resumen:
    'FESTECH juntó en una semana a empresas, universidades, startups, comunidades gamer y de '
    + 'robótica, en dos ciudades y varias sedes. GESTEK puso la plataforma para que todo eso '
    + 'tuviera una sola puerta de entrada y una sola agenda.',
  necesidad:
    'Un festival con más de 70 actividades, torneos, rueda de negocios, Demo Day y charlas '
    + 'repartidas entre Ibagué y El Espinal, con registro gratuito y miles de personas por '
    + 'atender, no se maneja con una hoja de cálculo: había que saber quién venía, a qué sede, '
    + 'a qué actividad, y dejarlo entrar rápido el día del evento.',
  ayuda: [
    'Registro gratuito en línea: cada persona recibió su boleta con código QR.',
    'Boletería: un solo portal de boletas para las dos ciudades.',
    'Control de puerta: lectura del QR en el ingreso de cada sede.',
    'Agenda pública con todas las charlas, talleres y competencias, por día y por sede.',
    'Torneos y competencias alojados en la misma plataforma.',
    'Un equipo de trabajo con accesos propios para quienes operaron el evento.',
  ],
  cifras: [
    { valor: 'Más de 7.000', etiqueta: 'asistentes en Ibagué y El Espinal' },
    { valor: 'Más de 70', etiqueta: 'actividades en la programación' },
    { valor: 'Más de 30', etiqueta: 'ponentes' },
    { valor: 'Más de 100', etiqueta: 'citas de negocios en NegociaTech' },
    { valor: 'Más de 1.000', etiqueta: 'personas en la jornada de cierre en El Espinal' },
  ],
  secciones: [
    {
      titulo: 'Torneos y competencias',
      items: [
        'Torneo Gamer (Universidad Cooperativa de Colombia)',
        'Game JAM',
        'Torneos de robótica Tecnobot: Robot Bumperbot, Velocista Persecución y Robot Fútbol',
        'Torneo de robótica relámpago en El Espinal',
        'Tolima Drone Racing, quinta versión',
        'PIJAOTECH: competencia de startups con tres premios de $1.000.000',
        'Premiación conjunta de robótica, gamer, Game JAM, Demo Day y Pijaotech',
      ],
    },
    {
      titulo: 'Subeventos',
      items: [
        'PIJAOTECH',
        'Demo Day del Pijao Hub',
        'NegociaTech (rueda de negocios)',
        'EmpleaTIC',
        'Maratón Cine Tolimense',
        'Mujeres que transforman (conversatorios)',
        'Encuentro de mujeres en la ciencia',
        'Encuentro interclúster tech',
      ],
    },
    {
      titulo: 'Charlas y talleres',
      items: [
        'IA con impacto: cómo convertir tecnología en resultados de negocio — Franco Landoni',
        'Ibagué 3.000 — José Manuel Zamora Ortiz',
        'Foro «Luz, Cámara, Algoritmo»',
        'Gemelos Digitales transversales — Néstor Caro',
        'Cómo la IA puede cambiar tu organización — Gerardo Miranda, Sebastián Gutiérrez y Lina Varón',
        'Taller «Desarrollo de videojuegos con IA» — Arturo Nereu',
        'Foro «Tecnología y Empresa en el Tolima» (El Espinal)',
        'Taller «Conectadas con la empleabilidad» (El Espinal)',
      ],
    },
  ],
  destacar: [
    'Dos ciudades, una sola plataforma',
    'Registro gratuito con boleta QR',
    'Agenda por día y por sede',
    'Torneos, rueda de negocios y Demo Day en un mismo sitio',
  ],
};

module.exports = { SLUG, EVENTO, CASO_EXITO };
