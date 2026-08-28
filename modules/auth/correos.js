'use strict';

/**
 * modules/auth/correos.js — los tres correos de la identidad.
 *
 * Se apoya en lib/email.js, que ya sale por el SMTP de cPanel y sabe alternar
 * buzones. Aquí sólo se decide qué dice cada correo y a dónde lleva.
 *
 * Un criterio que explica el correo de "ya tenías cuenta": al registrarse con
 * un correo que ya existe, la API responde lo mismo que si la cuenta se hubiera
 * creado (si no, es una forma de averiguar quién está registrado). Para que eso
 * no deje al usuario esperando un correo que no llega, se le manda éste — que
 * sólo puede leer quien controla el buzón.
 *
 * Los enlaces llevan el token en la query. Es el único sitio donde eso es
 * correcto y no una contradicción con INDEPENDENCIA.md §1.3: un enlace de
 * correo no tiene otro sitio donde llevarlo. Se compensa con lo que sí está en
 * nuestra mano — caducidad corta, un solo uso, y que el token se guarde
 * hasheado.
 */

const { sendMail } = require('../../lib/email.js');
const env = require('../../config/env.js');

function baseFrontend() {
  const url = env.FRONTEND_URL || 'https://gestekeventost.dpdns.org';
  return String(url).split(',')[0].replace(/\/$/, '');
}

/* Envoltorio mínimo y sobrio. La marca del evento vive en
   lib/emailPlantillas.js y es de los correos del evento; éstos son de la
   plataforma y de una cuenta, y conviene que se distingan. */
function plantilla({ titulo, parrafos, boton, nota }) {
  const cuerpo = parrafos.map(p => `<p style="margin:0 0 16px;line-height:1.6;color:#334155">${p}</p>`).join('');
  const botonHtml = boton
    ? `<p style="margin:28px 0"><a href="${boton.url}" style="background:#4f46e5;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;display:inline-block;font-weight:600">${boton.texto}</a></p>
       <p style="margin:0 0 8px;font-size:13px;color:#64748b">Si el botón no funciona, copiá esta dirección en el navegador:</p>
       <p style="margin:0 0 16px;font-size:13px;color:#64748b;word-break:break-all">${boton.url}</p>`
    : '';
  const notaHtml = nota
    ? `<p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #e2e8f0;font-size:13px;color:#64748b">${nota}</p>`
    : '';

  return `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:32px 24px">
  <h1 style="margin:0 0 20px;font-size:20px;color:#0f172a">${titulo}</h1>
  ${cuerpo}${botonHtml}${notaHtml}
</div>`;
}

async function enviarConfirmacion({ email, token, nombre }) {
  const url = `${baseFrontend()}/confirmar?token=${encodeURIComponent(token)}`;
  return sendMail({
    to     : email,
    subject: 'Confirmá tu correo · GESTEK',
    html   : plantilla({
      titulo  : nombre ? `Hola, ${nombre}` : 'Confirmá tu correo',
      parrafos: ['Falta un paso para activar tu cuenta: confirmá que este correo es tuyo.'],
      boton   : { url, texto: 'Confirmar mi correo' },
      nota    : 'El enlace vale 24 horas. Si no creaste ninguna cuenta, podés ignorar este mensaje.',
    }),
  });
}

async function enviarRecuperacion({ email, token }) {
  const url = `${baseFrontend()}/restablecer?token=${encodeURIComponent(token)}`;
  return sendMail({
    to     : email,
    subject: 'Restablecé tu contraseña · GESTEK',
    html   : plantilla({
      titulo  : 'Restablecé tu contraseña',
      parrafos: ['Pediste cambiar la contraseña de tu cuenta. Este enlace te deja poner una nueva.'],
      boton   : { url, texto: 'Poner una contraseña nueva' },
      nota    : 'El enlace vale una hora y sirve una sola vez. Si no fuiste vos, no hace falta que hagas nada: tu contraseña sigue igual.',
    }),
  });
}

/* Para quien intenta registrarse con un correo que ya tiene cuenta. */
async function enviarCuentaExistente({ email }) {
  return sendMail({
    to     : email,
    subject: 'Ya tenés una cuenta · GESTEK',
    html   : plantilla({
      titulo  : 'Ya tenés una cuenta con este correo',
      parrafos: [
        'Alguien intentó registrarse con esta dirección, y ya hay una cuenta asociada.',
        'Si fuiste vos, entrá con tu contraseña de siempre. Si no la recordás, podés pedir una nueva desde la pantalla de ingreso.',
      ],
      boton: { url: `${baseFrontend()}/login`, texto: 'Ir a iniciar sesión' },
      nota : 'Si no fuiste vos, no hace falta que hagas nada. Nadie entró en tu cuenta: sólo se intentó crear otra con tu correo.',
    }),
  });
}

module.exports = { enviarConfirmacion, enviarRecuperacion, enviarCuentaExistente };
