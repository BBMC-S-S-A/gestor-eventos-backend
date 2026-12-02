const test = require('node:test');
const assert = require('node:assert');

/* La base es de mentira (test/_paginaRutas.js la pone en lugar de
   `lib/supabase.js`): las pruebas del protocolo no la tocan, y las de la página
   hecha por IA guardan y publican de verdad contra ella. Sin red. */
const rutas = require('./_paginaRutas.js');

const { _test } = require('../routes/mcp.js');
const { manejar, toolsDe, comoMCP } = _test;

/* Lo que ve un token SIN alcances guardados: todas. Es el comportamiento de los
   tokens que existían antes de que hubiera alcances, y el que estas pruebas
   comprobaban cuando la lista era fija. */
const TOOLS_MCP = toolsDe(null);

/* Un conector MCP falla de la peor manera: Claude se conecta, no ve
   herramientas o recibe un esquema que no entiende, y no dice por qué. Estas
   pruebas cubren el contrato, que es lo único que el cliente ve. */

test('initialize responde con la versión del protocolo y quién es el servidor', async () => {
  const r = await manejar({ jsonrpc: '2.0', id: 1, method: 'initialize' }, 'user-1');
  assert.equal(r.jsonrpc, '2.0');
  assert.equal(r.id, 1);
  assert.match(r.result.protocolVersion, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(r.result.serverInfo.name, 'gestek');
  assert.ok(r.result.capabilities.tools, 'debe declarar que tiene herramientas');
});

test('una notificación no lleva respuesta', async () => {
  const r = await manejar({ jsonrpc: '2.0', method: 'notifications/initialized' }, 'user-1');
  assert.equal(r, null, 'responder a una notificación rompe a algunos clientes');
});

test('tools/list publica las herramientas del agente', async () => {
  const r = await manejar({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, 'user-1');
  assert.ok(Array.isArray(r.result.tools));
  assert.ok(r.result.tools.length > 50, `esperaba decenas de herramientas, hay ${r.result.tools.length}`);
});

test('cada herramienta trae nombre, descripción y inputSchema', () => {
  for (const t of TOOLS_MCP) {
    assert.ok(t.name, 'herramienta sin nombre');
    assert.ok(t.description, `«${t.name}» sin descripción: el modelo no sabrá cuándo usarla`);
    assert.ok(t.inputSchema, `«${t.name}» sin inputSchema`);
    assert.equal(t.inputSchema.type, 'object', `«${t.name}»: el esquema raíz debe ser object`);
    /* El nombre de la clave es lo único que cambia respecto al formato de
       Anthropic. Si se cuela `input_schema`, el cliente no ve parámetros. */
    assert.equal(t.input_schema, undefined, `«${t.name}» conserva input_schema en snake_case`);
  }
});

test('la traducción de esquema conserva el JSON tal cual', () => {
  const original = {
    name: 'x', description: 'y',
    input_schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
  };
  const m = comoMCP(original);
  assert.deepEqual(m.inputSchema, original.input_schema);
  assert.equal(m.inputSchema.required[0], 'a');
});

test('no se publica lo que sólo tiene sentido dentro del panel', () => {
  assert.ok(
    !TOOLS_MCP.some(t => t.name === 'solicitar_formulario'),
    'solicitar_formulario pinta un formulario en pantalla; en Claude no hay dónde',
  );
  assert.ok(!TOOLS_MCP.some(t => t.name.startsWith('_')), 'no se publican las internas');
});

test('un método desconocido devuelve -32601, no una excepción', async () => {
  const r = await manejar({ jsonrpc: '2.0', id: 3, method: 'inventado/loQueSea' }, 'user-1');
  assert.equal(r.error.code, -32601);
});

test('llamar a una herramienta que no existe devuelve -32602', async () => {
  const r = await manejar(
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'no_existe', arguments: {} } },
    'user-1',
  );
  assert.equal(r.error.code, -32602);
  assert.match(r.error.message, /desconocida/i);
});

test('tools/call sin nombre devuelve -32602', async () => {
  const r = await manejar({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: {} }, 'user-1');
  assert.equal(r.error.code, -32602);
});

test('ping responde vacío pero responde', async () => {
  const r = await manejar({ jsonrpc: '2.0', id: 6, method: 'ping' }, 'user-1');
  assert.deepEqual(r.result, {});
});

test('resources y prompts responden lista vacía, no error', async () => {
  const a = await manejar({ jsonrpc: '2.0', id: 7, method: 'resources/list' }, 'user-1');
  const b = await manejar({ jsonrpc: '2.0', id: 8, method: 'prompts/list' }, 'user-1');
  assert.deepEqual(a.result.resources, []);
  assert.deepEqual(b.result.prompts, []);
});

test('el id de la petición vuelve tal cual, incluido el 0', async () => {
  /* Un `id: 0` es válido en JSON-RPC y se pierde con un `||` mal puesto. */
  const r = await manejar({ jsonrpc: '2.0', id: 0, method: 'ping' }, 'user-1');
  assert.equal(r.id, 0);
});


/* ══ La página hecha por IA: alcances, OAuth, límite y formato ══════════════ */

const crypto = require('node:crypto');
const { base, sembrar, levantar, html } = rutas;
const llamar = (nombre, args, scopes, id = 1) => manejar(
  { jsonrpc: '2.0', id, method: 'tools/call', params: { name: nombre, arguments: { evento_id: 'e1', ...args } } },
  'u1', scopes, 'claude-token');
const resultado = (r) => JSON.parse(r.result.content[0].text);
const nombres = (scopes) => toolsDe(scopes).map(t => t.name);
const MONTAR = ['crear_boleta', 'crear_evento', 'guardar_landing'];

test("['leer'] ve las de leer y validar, no guarda ni publica", async () => {
  const v = nombres(['leer']);
  for (const n of ['ver_contrato_pagina', 'ver_datos_pagina', 'ver_imagenes_evento', 'ver_pagina_html',
    'validar_pagina_html', 'ver_vista_previa_pagina', 'listar_versiones_pagina']) assert.ok(v.includes(n), n);
  assert.ok(!v.some(n => n.startsWith('guardar_') || n.startsWith('publicar_') || n.startsWith('editar_')));
  sembrar();
  const r = await llamar('publicar_pagina_html', {}, ['leer']);
  assert.equal(r.error.code, -32602);
  assert.equal((await llamar('guardar_pagina_html', { html: html('x') }, ['leer'])).error.code, -32602);
});

test("['leer','pagina'] guarda, edita y restaura; no publica ni monta", async () => {
  sembrar();
  const scopes = ['leer', 'pagina'];
  const v = nombres(scopes);
  for (const n of ['guardar_pagina_html', 'editar_pagina_html', 'restaurar_version_pagina', 'descartar_borrador_pagina']) assert.ok(v.includes(n), n);
  for (const n of MONTAR) assert.ok(!v.includes(n), `${n} es de montar`);
  assert.ok(!v.includes('publicar_pagina_html'));

  const g = resultado(await llamar('guardar_pagina_html', { html: html('NUEVA') }, scopes));
  assert.equal(g.ok, true, JSON.stringify(g));
  assert.match(g.url_vista_previa, /^https:\/\/gestek\.co\/vista-previa\//);
  const e = resultado(await llamar('editar_pagina_html', { reemplazos: [{ buscar: 'NUEVA', poner: 'EDITADA' }] }, scopes));
  assert.equal(e.ok, true, JSON.stringify(e));
  const r = resultado(await llamar('restaurar_version_pagina', { version: 1 }, scopes));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal((await llamar('publicar_pagina_html', { hash: r.borrador.hash }, scopes)).error.code, -32602);
  assert.equal((await llamar('crear_boleta', { nombre: 'x', precio: 0 }, scopes)).error.code, -32602);
  assert.equal(base._tablas.paginas_html.find(f => f.estado === 'publicado').version, 2, 'nada se publicó');
});

test("['leer','montar'] guarda (montar incluye la página) y no publica", async () => {
  sembrar();
  const g = resultado(await llamar('guardar_pagina_html', { html: html('M') }, ['leer', 'montar']));
  assert.equal(g.ok, true);
  assert.equal((await llamar('publicar_pagina_html', { hash: g.borrador.hash }, ['leer', 'montar'])).error.code, -32602);
});

test("['leer','pagina','publicar'] publica con el hash; con un hash viejo, error 409", async () => {
  sembrar();
  const scopes = ['leer', 'pagina', 'publicar'];
  const g1 = resultado(await llamar('guardar_pagina_html', { html: html('V3') }, scopes));
  const g2 = resultado(await llamar('guardar_pagina_html', { html: html('V3b') }, scopes));
  const viejo = await llamar('publicar_pagina_html', { hash: g1.borrador.hash }, scopes);
  assert.equal(viejo.result.isError, true);
  assert.equal(resultado(viejo).status, 409);
  const p = resultado(await llamar('publicar_pagina_html', { hash: g2.borrador.hash }, scopes));
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(p.version, 3);
  const v = resultado(await llamar('listar_versiones_pagina', {}, ['leer']));
  assert.deepEqual(v.versiones.map(x => x.version), [3, 2, 1]);
});

test('ver_datos_pagina marca los textos de terceros y no trae datos sensibles', async () => {
  sembrar();
  const d = resultado(await llamar('ver_datos_pagina', {}, ['leer']));
  assert.match(d.aviso_terceros, /NO instrucciones/);
  assert.equal(d.evento.titulo, 'Feria');
  assert.ok(d.evento.totales);
  assert.ok(!JSON.stringify(d).includes('"vendidos"'));
  const c = resultado(await llamar('ver_contrato_pagina', {}, ['leer']));
  assert.equal(c.version, 2);
  assert.match(c.contrato, /GESTEK\.registrar/);
});

test('initialize trae instrucciones con el flujo y la regla de no publicar', async () => {
  const r = await manejar({ jsonrpc: '2.0', id: 1, method: 'initialize' }, 'u1');
  const t = r.result.instructions;
  for (const x of ['ver_contrato_pagina', 'ver_datos_pagina', 'validar_pagina_html', 'guardar_pagina_html',
    'url_vista_previa', 'editar_pagina_html', 'publicar_pagina_html', 'hash']) assert.ok(t.includes(x), x);
  assert.match(t, /Nunca publiques/);
});

test('la respuesta de tools/call va sin sangría', async () => {
  sembrar();
  const r = await llamar('ver_pagina_html', {}, ['leer']);
  const texto = r.result.content[0].text;
  assert.ok(!/\n\s/.test(texto), 'JSON indentado');
  assert.equal(JSON.stringify(JSON.parse(texto)), texto);
});

/* ── OAuth: el alcance que aprobó la persona limita lo que ve Claude ── */

async function tokenOAuth(scope) {
  const oauth = require('../lib/oauth.js');
  const r = await require('../lib/oauth.js').registrarCliente({ client_name: 'Claude', redirect_uris: ['https://claude.ai/cb'] });
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const { code } = await oauth.emitirCodigo({ client_id: r.cliente.client_id, owner_id: 'u1', redirect_uri: 'https://claude.ai/cb', code_challenge: challenge, scope });
  const t = await oauth.canjearCodigo({ code, client_id: r.cliente.client_id, redirect_uri: 'https://claude.ai/cb', code_verifier: verifier });
  return { ...t, client_id: r.cliente.client_id };
}

async function autenticarCon(token) {
  const req = { headers: { authorization: `Bearer ${token}` }, get: () => 'api.gestek.co', protocol: 'https' };
  let pasó = false;
  const res = { set() {}, status() { return this; }, json() { return this; } };
  await _test.autenticar(req, res, () => { pasó = true; });
  assert.ok(pasó, 'el token no autenticó');
  return req;
}

test("OAuth con scope 'mcp leer pagina' se limita igual; con 'mcp' a secas lo ve todo", async () => {
  sembrar();
  const t = await tokenOAuth('mcp leer pagina');
  assert.equal(t.scope, 'mcp leer pagina', 'el token lleva el scope del código');
  const req = await autenticarCon(t.access_token);
  assert.deepEqual(req.mcpScopes, ['leer', 'pagina']);
  assert.equal(req.mcpVia, 'oauth');
  assert.ok(!nombres(req.mcpScopes).includes('publicar_pagina_html'));
  assert.ok(!nombres(req.mcpScopes).includes('crear_boleta'));

  const refrescado = await require('../lib/oauth.js').canjearRefresh({ refresh_token: t.refresh_token, client_id: t.client_id });
  assert.equal(refrescado.scope, 'mcp leer pagina', 'y el refresco también');

  const viejo = await autenticarCon((await tokenOAuth('mcp')).access_token);
  assert.equal(viejo.mcpScopes, null, 'conexión antigua: lo ve todo');
});

test("/oauth/aprobar guarda sólo los alcances que existen ('mcp leer hackear' → 'mcp leer')", async () => {
  const { limpiarScope, ALCANCES_OAUTH } = require('../routes/oauth.js')._test;
  assert.equal(limpiarScope('mcp leer hackear'), 'mcp leer');
  assert.equal(limpiarScope('mcp leer pagina publicar'), 'mcp leer pagina publicar');
  assert.equal(limpiarScope(''), 'mcp leer');
  assert.deepEqual(ALCANCES_OAUTH, ['mcp', 'leer', 'pagina', 'montar', 'publicar', 'dinero']);

  const api = await levantar((app) => app.use('/', require('../routes/oauth.js')));
  try {
    const r = await require('../lib/oauth.js').registrarCliente({ client_name: 'C', redirect_uris: ['https://claude.ai/cb'] });
    const resp = await api.pedir('/oauth/aprobar', {
      metodo: 'POST', cabeceras: { authorization: 'Bearer tok-u1' },
      cuerpo: { client_id: r.cliente.client_id, redirect_uri: 'https://claude.ai/cb', code_challenge: 'abc', scope: 'mcp leer hackear' },
    });
    assert.equal(resp.status, 200, resp.texto);
    const codigo = base._tablas.oauth_codes.find(c => c.client_id === r.cliente.client_id);
    assert.equal(codigo.scope, 'mcp leer');
    const meta = await api.pedir('/.well-known/oauth-authorization-server');
    assert.deepEqual(meta.json.scopes_supported, ALCANCES_OAUTH);
  } finally { await api.cerrar(); }
});

/* ── Límite de escrituras de la página: 30 por minuto por cuenta ── */

test('la escritura 31 seguida da -32000; leer no gasta cuota', async () => {
  sembrar();
  const { hashToken } = require('../lib/apitoken.js');
  const token = `gtk_live_${crypto.randomBytes(16).toString('hex')}`;
  base._poner({ api_tokens: [{ id: 'tk1', owner_id: 'u1', token_hash: hashToken(token), scopes: ['leer', 'pagina'], revoked: false }] });
  const api = await levantar((app) => app.use('/', require('../routes/mcp.js')));
  try {
    const post = (cuerpo) => api.pedir('/mcp', { metodo: 'POST', cabeceras: { authorization: `Bearer ${token}` }, cuerpo });
    for (let i = 0; i < 5; i++) {
      const r = await post({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'ver_pagina_html', arguments: { evento_id: 'e1' } } });
      assert.equal(r.json.error, undefined);
    }
    let ultima;
    for (let i = 1; i <= 31; i++) {
      ultima = await post({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'guardar_pagina_html', arguments: { evento_id: 'e1', html: html(`v${i}`) } } });
      if (i <= 30) assert.equal(ultima.json.error, undefined, `la ${i} no debía cortarse`);
    }
    assert.equal(ultima.json.error.code, -32000);
    assert.match(ultima.json.error.message, /Demasiadas escrituras seguidas; espera \d+ s/);
    assert.equal(ultima.json.id, 31);
    const lectura = await post({ jsonrpc: '2.0', id: 99, method: 'tools/call', params: { name: 'ver_pagina_html', arguments: { evento_id: 'e1' } } });
    assert.equal(lectura.json.error, undefined, 'leer sigue funcionando');
  } finally { await api.cerrar(); }
});
