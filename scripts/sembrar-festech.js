'use strict';

/* Siembra el evento FESTECH (finalizado) y su caso de éxito.
 *
 *   OWNER_ID=<uuid de la cuenta de GESTEK> node scripts/sembrar-festech.js
 *
 * Es idempotente: si el evento ya existe (por slug) sólo actualiza sus datos y
 * su `caso_exito`; no crea otro. Los datos viven en lib/casos/festech.js.
 * No toca boletas, agenda ni personas: las cifras del caso van como texto
 * curado y redondeado, no como filas inventadas. */

const supabase = require('../lib/supabase.js');
const { EVENTO, CASO_EXITO, SLUG } = require('../lib/casos/festech.js');
const { sanearCaso } = require('../lib/casoExito.js');

async function main() {
  const owner = process.env.OWNER_ID;
  if (!owner) throw new Error('Falta OWNER_ID (el uuid de la cuenta de GESTEK que será dueña del evento).');

  const { data: previo, error: e1 } = await supabase
    .from('eventos').select('id, page_json').eq('slug', SLUG).is('deleted_at', null).maybeSingle();
  if (e1) throw new Error(e1.message);

  const base = previo?.page_json && typeof previo.page_json === 'object' ? previo.page_json : {};
  const page_json = { ...base, caso_exito: sanearCaso(CASO_EXITO) };

  if (previo) {
    const { error } = await supabase.from('eventos').update({ ...EVENTO, page_json }).eq('id', previo.id);
    if (error) throw new Error(error.message);
    console.log(`FESTECH actualizado (${previo.id}).`);
  } else {
    const { data, error } = await supabase.from('eventos')
      .insert({ ...EVENTO, owner_id: owner, page_json }).select('id').single();
    if (error) throw new Error(error.message);
    console.log(`FESTECH creado (${data.id}).`);
  }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { main };
