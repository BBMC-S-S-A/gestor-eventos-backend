-- FESTECH (finalizado) y su caso de éxito. Generado por scripts/festech-sql.js.
-- Se puede correr varias veces: crea el evento si no existe y siempre deja el
-- caso al día. Cifras redondeadas («Más de X») de https://festech.co/.

SET @caso = '{"publicado":true,"titulo":"FESTECH: un festival del Tolima, organizado de punta a punta","resumen":"FESTECH juntó en una semana a empresas, universidades, startups, comunidades gamer y de robótica, en dos ciudades y varias sedes. GESTEK puso la plataforma para que todo eso tuviera una sola puerta de entrada y una sola agenda.","testimonio":"","testimonio_autor":"","ciudad":"Ibagué y El Espinal","mostrar_ingresos":false,"destacar":["Dos ciudades, una sola plataforma","Registro gratuito con boleta QR","Agenda por día y por sede","Torneos, rueda de negocios y Demo Day en un mismo sitio"],"necesidad":"Un festival con más de 70 actividades, torneos, rueda de negocios, Demo Day y charlas repartidas entre Ibagué y El Espinal, con registro gratuito y miles de personas por atender, no se maneja con una hoja de cálculo: había que saber quién venía, a qué sede, a qué actividad, y dejarlo entrar rápido el día del evento.","ayuda":["Registro gratuito en línea: cada persona recibió su boleta con código QR.","Boletería: un solo portal de boletas para las dos ciudades.","Control de puerta: lectura del QR en el ingreso de cada sede.","Agenda pública con todas las charlas, talleres y competencias, por día y por sede.","Torneos y competencias alojados en la misma plataforma.","Un equipo de trabajo con accesos propios para quienes operaron el evento."],"cifras":[{"valor":"Más de 7.000","etiqueta":"asistentes en Ibagué y El Espinal"},{"valor":"Más de 70","etiqueta":"actividades en la programación"},{"valor":"Más de 30","etiqueta":"ponentes"},{"valor":"Más de 100","etiqueta":"citas de negocios en NegociaTech"},{"valor":"Más de 1.000","etiqueta":"personas en la jornada de cierre en El Espinal"}],"secciones":[{"titulo":"Torneos y competencias","items":["Torneo Gamer (Universidad Cooperativa de Colombia)","Game JAM","Torneos de robótica Tecnobot: Robot Bumperbot, Velocista Persecución y Robot Fútbol","Torneo de robótica relámpago en El Espinal","Tolima Drone Racing, quinta versión","PIJAOTECH: competencia de startups con tres premios de $1.000.000","Premiación conjunta de robótica, gamer, Game JAM, Demo Day y Pijaotech"]},{"titulo":"Subeventos","items":["PIJAOTECH","Demo Day del Pijao Hub","NegociaTech (rueda de negocios)","EmpleaTIC","Maratón Cine Tolimense","Mujeres que transforman (conversatorios)","Encuentro de mujeres en la ciencia","Encuentro interclúster tech"]},{"titulo":"Charlas y talleres","items":["IA con impacto: cómo convertir tecnología en resultados de negocio — Franco Landoni","Ibagué 3.000 — José Manuel Zamora Ortiz","Foro «Luz, Cámara, Algoritmo»","Gemelos Digitales transversales — Néstor Caro","Cómo la IA puede cambiar tu organización — Gerardo Miranda, Sebastián Gutiérrez y Lina Varón","Taller «Desarrollo de videojuegos con IA» — Arturo Nereu","Foro «Tecnología y Empresa en el Tolima» (El Espinal)","Taller «Conectadas con la empleabilidad» (El Espinal)"]}],"orden":0}';

INSERT INTO `eventos`
  (`id`, `owner_id`, `slug`, `titulo`, `descripcion`, `estado`, `modalidad`,
   `fecha_inicio`, `fecha_fin`, `timezone`, `location_nombre`, `location_direccion`, `page_json`)
SELECT UUID(), (SELECT `id` FROM `profiles` ORDER BY `created_at` LIMIT 1), 'festech', 'FESTECH',
  'Festival de ciencia, tecnología e innovación del Tolima — «Conecta, crea, conquista». Lo organiza la Alianza Innovación Tecnológica y reúne cuatro ejes: Marketing Digital, Smart Cities, TechVenture y Tecnologías Cuánticas. Tuvo sede en Ibagué (17 al 19 de septiembre de 2026) y cierre en El Espinal (23 de septiembre).', 'finalizado', 'presencial', '2026-09-17 13:00:00.000', '2026-09-24 01:00:00.000',
  'America/Bogota', 'Centro de Convenciones – Gobernación del Tolima', 'Centro de Convenciones – Gobernación del Tolima, Ibagué', JSON_OBJECT()
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `eventos` WHERE `slug` = 'festech' AND `deleted_at` IS NULL);

UPDATE `eventos`
SET `estado` = 'finalizado',
    `page_json` = JSON_SET(COALESCE(`page_json`, JSON_OBJECT()), '$.caso_exito', CAST(@caso AS JSON))
WHERE `slug` = 'festech' AND `deleted_at` IS NULL;

-- Comprobación: debe devolver una fila con estado «finalizado» y publicado = true.
SELECT `id`, `slug`, `estado`, JSON_EXTRACT(`page_json`, '$.caso_exito.publicado') AS publicado
FROM `eventos` WHERE `slug` = 'festech';
