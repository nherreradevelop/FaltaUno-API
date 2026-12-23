/* global localStorage, document */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const web = path.resolve(__dirname, '../../../../FaltaUno-Web');
const salida = __dirname;
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const chatId = randomUUID(),
  usuarioId = randomUUID(),
  brunoId = randomUUID();
const usuario = { id: usuarioId, nombre: 'Ana Prueba', email: 'ana@test.invalid', fotoUrl: null };
const mensajes = Array.from({ length: 45 }, (_, i) => ({
  id: randomUUID(),
  conversacionId: chatId,
  esPropio: false,
  contenido: `Coordinación de prueba ${i + 1}`,
  secuencia: i + 1,
  enviadoEn: new Date(Date.now() - (45 - i) * 60000).toISOString(),
  venceEn: new Date(Date.now() + 86400000).toISOString(),
}));
const posts = [],
  lecturas = [],
  errores = [],
  sockets = [];
let fallar = true,
  eliminada = false,
  noLeidas = 2;
const cabecera = () => ({
  id: chatId,
  interlocutor: eliminada
    ? { id: null, nombre: 'Usuario eliminado', fotoUrl: null }
    : { id: brunoId, nombre: 'Bruno Prueba', fotoUrl: null },
  soloLectura: eliminada,
  sinLeer: true,
  ultimoMensaje: mensajes.at(-1),
  maxCaracteres: 2200,
});
const chats = Array.from({ length: 12 }, (_, i) => ({
  ...cabecera(),
  id: i ? randomUUID() : chatId,
  interlocutor: { id: i ? randomUUID() : brunoId, nombre: i ? `Persona ${i + 1}` : 'Bruno Prueba', fotoUrl: null },
}));

(async () => {
  fs.mkdirSync(salida, { recursive: true });
  const servidor = spawn(
    process.execPath,
    [path.join(web, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5178'],
    { cwd: web, windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_URL_API: 'http://127.0.0.1:5178' } },
  );
  let navegador;
  try {
    for (let i = 0; i < 80; i++) {
      try {
        if ((await fetch('http://127.0.0.1:5178')).ok) break;
      } catch {
        /* Vite todavía está iniciando. */
      }
      await pausa(100);
    }
    navegador = await chromium.launch({
      headless: true,
      executablePath: process.env.PLAYWRIGHT_EXECUTABLE,
    });
    const contexto = await navegador.newContext({ viewport: { width: 1360, height: 1000 } });
    await contexto.addInitScript(
      (usuario) => localStorage.setItem('faltauno.sesion', JSON.stringify({ token: 'sesion-falsa-cu07', usuario })),
      usuario,
    );
    await contexto.route('**/*', (ruta) =>
      ruta.request().url().startsWith('http://127.0.0.1:5178') ? ruta.continue() : ruta.abort(),
    );
    const pagina = await contexto.newPage();
    pagina.on('pageerror', (error) => errores.push(error.message));
    await pagina.routeWebSocket('**/socket.io/**', (socket) => {
      sockets.push(socket);
      socket.send('0' + JSON.stringify({ sid: randomUUID(), upgrades: [], pingInterval: 25000, pingTimeout: 20000 }));
      socket.onMessage((mensaje) => {
        if (typeof mensaje === 'string' && mensaje.startsWith('40')) socket.send('40' + JSON.stringify({ sid: randomUUID() }));
      });
    });
    await pagina.route('**/api/**', async (ruta) => {
      const req = ruta.request(),
        url = new URL(req.url());
      if (!url.pathname.startsWith('/api/')) return ruta.fallback();
      let body = {};
      if (url.pathname === '/api/usuarios/yo') body = usuario;
      else if (url.pathname === '/api/notificaciones/no-leidas') body = { cantidad: 0 };
      else if (url.pathname === '/api/conversaciones/no-leidas') body = { cantidad: noLeidas };
      else if (url.pathname === '/api/conversaciones')
        body = {
          conversaciones: url.searchParams.has('cursor') ? chats.slice(10) : chats.slice(0, 10),
          cursor: url.searchParams.has('cursor') ? null : 'pagina2',
        };
      else if (url.pathname.endsWith('/lectura')) {
        lecturas.push(req.postDataJSON().hasta);
        noLeidas = 1;
        body = { cantidad: 1 };
      } else if (req.method() === 'POST') {
        const dato = req.postDataJSON();
        posts.push(dato);
        let mensaje = mensajes.find((m) => m.envio === dato.idEnvioCliente);
        if (!mensaje) {
          mensaje = {
            ...mensajes[0],
            id: randomUUID(),
            esPropio: true,
            contenido: dato.contenido,
            secuencia: mensajes.at(-1).secuencia + 1,
            enviadoEn: new Date().toISOString(),
            envio: dato.idEnvioCliente,
          };
          mensajes.push(mensaje);
        }
        if (fallar) {
          fallar = false;
          return ruta.abort();
        }
        body = mensaje;
      } else if (url.pathname.endsWith('/mensajes')) {
        const antes = url.searchParams.get('antesDe'),
          despues = url.searchParams.get('despuesDe');
        const lista =
          despues !== null
            ? mensajes.filter((m) => m.secuencia > Number(despues)).slice(0, 20)
            : mensajes.filter((m) => !antes || m.secuencia < Number(antes)).slice(-20);
        body = {
          conversacion: cabecera(),
          mensajes: lista,
          antesDe: despues === null && lista[0]?.secuencia > 1 ? lista[0].secuencia : null,
          despuesDe: despues !== null && lista.at(-1)?.secuencia < mensajes.at(-1).secuencia ? lista.at(-1).secuencia : null,
        };
      } else if (url.pathname.includes('/con-usuario/')) body = cabecera();
      return ruta.fulfill({ json: body });
    });
    const avisar = () => sockets.at(-1)?.send('42' + JSON.stringify(['mensajeria:actualizada', { conversacionId: chatId }]));
    await pagina.goto('http://127.0.0.1:5178/mensajes');
    await pagina.waitForTimeout(700);
    if (!(await pagina.getByRole('link', { name: /Mensajes, 2 conversaciones/ }).count())) {
      console.log(JSON.stringify({ url: pagina.url(), texto: await pagina.locator('body').innerText(), errores }));
      await pagina.screenshot({ path: path.join(salida, 'diagnostico.png'), fullPage: true });
    }
    await pagina.getByRole('link', { name: /Mensajes, 2 conversaciones/ }).waitFor();
    // El indicador se mide en chats pendientes, se oculta con cero y conserva el mismo límite visual de mobile.
    noLeidas = 0;
    avisar();
    await pagina.waitForFunction(() => document.querySelector('.encabezado__indicador-mensajes') === null);
    noLeidas = 12;
    avisar();
    await pagina.waitForFunction(() => document.querySelector('.encabezado__indicador-mensajes')?.textContent === '9+');
    noLeidas = 2;
    avisar();
    await pagina.waitForFunction(() => document.querySelector('.encabezado__indicador-mensajes')?.textContent === '2');
    await pagina.getByRole('button', { name: 'Ver más conversaciones' }).click();
    await pagina.waitForFunction(() => document.querySelectorAll('.mensajeria__lista li').length === 12);
    await pagina.screenshot({ path: path.join(salida, 'web-listado.png'), fullPage: true });
    await pagina.locator('.mensajeria__fila').first().click();
    await pagina.getByRole('heading', { name: 'Bruno Prueba' }).waitFor();
    await pagina.waitForFunction(() => document.querySelectorAll('[data-secuencia]').length === 20);
    await pagina.getByRole('link', { name: /Mensajes, 1 conversaciones sin leer/ }).waitFor();
    await pagina.getByRole('button', { name: 'Ver mensajes anteriores' }).click();
    await pagina.waitForFunction(() => document.querySelectorAll('[data-secuencia]').length === 40);
    await pagina.getByRole('button', { name: 'Ver mensajes anteriores' }).click();
    await pagina.waitForFunction(() => document.querySelectorAll('[data-secuencia]').length === 45);
    await pagina.getByLabel('Mensaje', { exact: true }).fill('Reintento seguro');
    await pagina.getByRole('button', { name: 'Enviar mensaje', exact: true }).click();
    await pagina.getByRole('alert').waitFor();
    assert.equal(await pagina.getByLabel('Mensaje', { exact: true }).inputValue(), 'Reintento seguro');
    await pagina.getByRole('button', { name: 'Enviar mensaje', exact: true }).click();
    await pagina.waitForFunction(() => document.querySelector('textarea').value === '');
    assert.equal(posts.length, 2);
    assert.equal(posts[0].idEnvioCliente, posts[1].idEnvioCliente);
    assert.equal(mensajes.filter((m) => m.contenido === 'Reintento seguro').length, 1);
    await pagina.getByLabel('Mensaje', { exact: true }).fill('a'.repeat(2201));
    assert.equal(await pagina.getByRole('button', { name: 'Enviar mensaje', exact: true }).isDisabled(), true);
    assert.equal(await pagina.getByLabel('Mensaje', { exact: true }).getAttribute('aria-invalid'), 'true');
    assert.equal(posts.length, 2);
    await pagina.getByLabel('Mensaje', { exact: true }).fill('Borrador conservado');
    await pagina.getByRole('link', { name: 'Volver a mensajes', exact: true }).click();
    await pagina.goBack();
    await pagina.waitForFunction(() => document.querySelector('textarea')?.value === 'Borrador conservado');
    // Más de una tanda perdida: deben aparecer todos, sin saltar los del medio.
    for (let i = 0; i < 45; i++)
      mensajes.push({ ...mensajes[0], id: randomUUID(), secuencia: mensajes.length + 1, contenido: `Recuperado ${i + 1}` });
    avisar();
    await pagina.getByText('Recuperado 1', { exact: true }).waitFor();
    await pagina.getByText('Recuperado 45', { exact: true }).waitFor();
    await pagina.getByLabel('Mensaje', { exact: true }).fill('');
    await pagina.screenshot({ path: path.join(salida, 'web-conversacion.png'), fullPage: true });
    eliminada = true;
    avisar();
    await pagina.getByRole('heading', { name: 'Usuario eliminado' }).waitFor();
    assert.equal(await pagina.locator('textarea').count(), 0);
    await pagina.getByText('Esta conversación es de solo lectura porque la cuenta fue cerrada.', { exact: true }).waitFor();
    await pagina.setViewportSize({ width: 390, height: 844 });
    await pagina.screenshot({ path: path.join(salida, 'web-cuenta-eliminada.png'), fullPage: true });
    assert.ok(lecturas.length > 0, 'La conversación visible debe confirmar lectura.');
    assert.deepEqual(errores, []);
    const reporte = {
      estado: 'aprobado',
      casos: [
        'indicador de chats: cero oculto, actualización en vivo, 9+ y descuento al leer',
        'listado 10+2',
        'historial 20+20+5',
        'lectura visible',
        'reintento con respuesta perdida',
        'máximo 2200',
        'borrador al navegar',
        'recuperación de 45 mensajes',
        'cuenta eliminada en solo lectura',
        'layout 390px',
      ],
      errores,
    };
    fs.writeFileSync(path.join(salida, 'web-resultados.json'), JSON.stringify(reporte, null, 2));
    console.log(JSON.stringify(reporte));
  } finally {
    if (navegador) await navegador.close();
    servidor.kill();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
