// Prueba completa con los emuladores de Firebase: barbero + clientes en navegadores separados.
// Uso: node pruebas/e2e.cjs   (usa firebase-tools y Playwright de D:\CUADERNO_JUAN\pruebas)
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn, execSync } = require('child_process');
const { webkit } = require('D:/CUADERNO_JUAN/pruebas/node_modules/playwright');

const RAIZ = path.join(__dirname, '..');
const PUERTO = 5501;
const FOTOS = path.join(__dirname, 'capturas');
fs.mkdirSync(FOTOS, { recursive: true });
let fallas = 0;
const ok = (nombre, cond, extra) => { console.log(`${cond ? '✓' : '✗'} ${nombre}${cond || !extra ? '' : '  → ' + extra}`); if (!cond) fallas++; };

function servidor() {
  const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
  const s = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
    const f = path.join(RAIZ, p);
    if (!f.startsWith(RAIZ) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': tipos[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  return new Promise((r) => s.listen(PUERTO, '127.0.0.1', () => r(s)));
}
async function emuladores() {
  const arriba = (u) => fetch(u).then(() => true).catch(() => false);
  if ((await arriba('http://127.0.0.1:8080/')) && (await arriba('http://127.0.0.1:9099/'))) { console.log('(emuladores ya corriendo)'); return () => {}; }
  const bin = '"D:/CUADERNO_JUAN/pruebas/node_modules/.bin/firebase.cmd"';
  const proc = spawn(`${bin} emulators:start --only auth,firestore --project demo-bvndito`, { cwd: RAIZ, shell: true });
  let salida = '';
  await new Promise((listo, error) => {
    const t = setTimeout(() => error(new Error('Los emuladores no partieron:\n' + salida.slice(-1500))), 120000);
    const leer = (d) => { salida += d.toString(); if (/All emulators ready/.test(salida)) { clearTimeout(t); listo(); } };
    proc.stdout.on('data', leer); proc.stderr.on('data', leer);
    proc.on('exit', () => { clearTimeout(t); error(new Error('Los emuladores se cerraron:\n' + salida.slice(-1500))); });
  });
  return () => { try { execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: 'ignore' }); } catch (e) { /* ya cerró */ } };
}
const navegadores = [];
async function celular(nombre) {
  const b = await webkit.launch(); navegadores.push(b);
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, locale: 'es-CL', timezoneId: 'America/Santiago' });
  const page = await ctx.newPage();
  page.errores = [];
  // El canal de Firestore contra el emulador local se corta solo en WebKit (no pasa con el servidor real): se ignora.
  const ruido = /Could not reach|access control|WebChannel|transport errored|Failed to load resource/i;
  page.on('pageerror', (e) => { if (!ruido.test(e.message)) page.errores.push(e.message); });
  page.on('console', (m) => { if (m.type() === 'error' && !ruido.test(m.text())) page.errores.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400 && !/127\.0\.0\.1:(8080|9099)/.test(r.url())) page.errores.push(`${r.status()} ${r.url()}`); });
  page.nombre = nombre;
  return page;
}
const ver = (p, t, ms = 10000) => p.getByText(t, { exact: false }).first().waitFor({ state: 'visible', timeout: ms }).then(() => true).catch(() => false);
const toca = async (p, sel) => {
  try { await p.locator(sel).first().click({ timeout: 8000 }); } catch (e) { await p.screenshot({ path: path.join(FOTOS, 'FALLA-' + p.nombre + '.png') }); throw e; }
  await p.waitForTimeout(250);
};
const foto = (p, n) => p.screenshot({ path: path.join(FOTOS, n + '.png') });

(async () => {
  const cerrarEmu = await emuladores();
  const srv = await servidor();
  const B = 'Prueba' + Date.now() + 'abcdefghijklmn';
  const base = `http://127.0.0.1:${PUERTO}`;
  try {
    // 1. El barbero abre su link por primera vez
    const bar = await celular('barbero');
    await bar.goto(`${base}/index.html?b=${B}&emu=1`);
    ok('Barbero: la app abre con el día vacío', await ver(bar, 'Todavía no hay nadie hoy', 20000));
    await foto(bar, '01-hoy-vacio');

    // 2. Agrega una hora para Tomás en una hora futura
    const h = new Date(); h.setHours(h.getHours() + 1, 0, 0, 0);
    const hora = `${String(h.getHours()).padStart(2, '0')}:00`;
    await toca(bar, '.fab');
    await bar.fill('[data-in="n-nombre"]', 'tomás rojas');
    await bar.fill('[data-in="n-hora"]', hora);
    await toca(bar, '[data-a="guardar-nueva"]');
    ok('Barbero: agrega la hora de Tomás', await ver(bar, 'Tomás Rojas'));

    // 3. El QR apunta a la página del cliente
    await toca(bar, '[data-a="qr"]');
    await bar.waitForFunction(() => document.querySelector('.qr svg'), null, { timeout: 15000 }).catch(() => {});
    const url = await bar.getAttribute('.qr', 'data-qr-url');
    ok('Barbero: el QR se dibuja con el link del local', !!url && /llegue\.html\?p=/.test(url) && (await bar.locator('.qr svg').count()) === 1, url);
    await foto(bar, '02-qr');
    await toca(bar, '[data-a="cerrar-qr"]');

    // 4. Llega Diego sin hora, desde su celular
    const c1 = await celular('cliente1');
    await c1.goto(url.replace(/^https?:\/\/[^/]+/, base));
    ok('Cliente: ve la pantalla para avisar', await ver(c1, '¿Llegaste?'));
    await foto(c1, '03-cliente-form');
    await c1.fill('#nombre', 'diego fuentes');
    await c1.fill('#tel', '+56 9 8123 4504');
    await toca(c1, '[data-hora="0"]');
    ok('Cliente: confirma que avisó', await ver(c1, 'Listo, Diego', 15000));
    await foto(c1, '04-cliente-listo');
    ok('Barbero: le aparece Diego como llegado', await ver(bar, 'Diego Fuentes', 15000) && await ver(bar, 'sin hora', 5000));
    await bar.waitForTimeout(800);
    await foto(bar, '05-hoy-llego-diego');

    // 5. El cliente no puede leer las llegadas de otros
    const lectura = await c1.evaluate(async () => {
      const m = await import('/js/db.js');
      const p = new URLSearchParams(location.search).get('p');
      try { await m.getDocs(m.collection(m.db, 'locales', p, 'llegadas')); return 'leyó'; } catch (e) { return e.code || e.message; }
    });
    ok('Seguridad: el cliente no puede leer las llegadas', /permission/i.test(lectura), lectura);
    const lectura2 = await c1.evaluate(async () => {
      const m = await import('/js/db.js');
      const p = new URLSearchParams(location.search).get('p');
      try { const { getDoc } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js'); await getDoc(m.doc(m.db, 'locales', p)); return 'leyó'; } catch (e) { return e.code || e.message; }
    });
    ok('Seguridad: el cliente no puede leer el código del barbero', /permission/i.test(lectura2), lectura2);

    // 6. Llega Tomás, que tenía hora (escribe solo su primer nombre)
    const c2 = await celular('cliente2');
    await c2.goto(url.replace(/^https?:\/\/[^/]+/, base));
    await c2.fill('#nombre', 'Tomás');
    await toca(c2, '[data-hora="1"]');
    ok('Cliente 2: confirma', await ver(c2, 'Listo, Tomás', 15000));
    await bar.waitForTimeout(1500);
    const citas = await bar.evaluate(() => window.__E.citas.map((c) => ({ n: window.__E.clientes[c.cl] && window.__E.clientes[c.cl].n, est: c.est, sinHora: !!c.sinHora })));
    ok('Barbero: Tomás quedó en su misma hora (no duplicado)', citas.filter((c) => c.n === 'Tomás Rojas').length === 1 && citas.find((c) => c.n === 'Tomás Rojas').est === 'llego', JSON.stringify(citas));

    // 7. Corte de Diego: empezar, pausar, seguir, cobrar con foto
    await toca(bar, '.next [data-a="compactar"]').catch(() => {});
    await bar.locator('[data-a="empezar"]').first().click();
    ok('Barbero: modo foco con el reloj corriendo', await ver(bar, 'Corriendo'));
    await bar.waitForTimeout(2200);
    await toca(bar, '[data-a="pausa"]');
    const t1 = await bar.textContent('.ring [data-tm]');
    await bar.waitForTimeout(1500);
    const t2 = await bar.textContent('.ring [data-tm]');
    ok('Barbero: la pausa detiene el reloj', t1 === t2 && t1 !== '00:00', `${t1} → ${t2}`);
    await toca(bar, '[data-a="play"]');
    await bar.waitForTimeout(1200);
    await foto(bar, '06-foco');
    await toca(bar, '[data-a="cobrar"]');
    const c3 = await bar.textContent('.clock .t'); await bar.waitForTimeout(1300); const c4 = await bar.textContent('.clock .t');
    ok('Barbero: al cobrar el reloj queda detenido', c3 === c4, `${c3} → ${c4}`);
    await toca(bar, '[data-a="pago"][data-v="transferencia"]');
    await bar.setInputFiles('[data-file="cobro"]', path.join(RAIZ, 'iconos', 'icon-512.png'));
    ok('Barbero: la foto queda lista', await ver(bar, 'Foto lista'));
    await foto(bar, '07-cobro');
    await toca(bar, '[data-a="confirmar"]');
    ok('Barbero: la caja suma el corte', await ver(bar, '10.000'));
    // v3: como Diego no tiene otra hora, sale "¿Le agendas la próxima?". Aquí se cierra con "Ahora no".
    ok('Barbero: pregunta cuándo vuelve Diego', await ver(bar, 'próxima a Diego'));
    await toca(bar, '[data-a="prox-no"]');
    await bar.waitForTimeout(600);
    await foto(bar, '08-cobrado');

    // 8. Tomás no vino (prueba la hoja)
    await bar.waitForTimeout(3500);
    const cartaTomas = bar.locator('[data-a="novino"]');
    if (await cartaTomas.count() === 0) await toca(bar, '.next [data-a="compactar"]');
    await toca(bar, '[data-a="novino"]');
    ok('Barbero: hoja de "No vino" con aviso por Instagram', await ver(bar, 'Avisarle por Instagram'));
    await foto(bar, '09-novino');
    await toca(bar, '[data-a="confirmar-nv"]');
    ok('Barbero: Tomás queda como "No vino"', await ver(bar, 'No vino', 5000));

    // 9. Ficha de Diego con su foto, y editar su corte
    await toca(bar, '[data-a="tab"][data-v="clientes"]');
    await toca(bar, '.cli:has-text("Diego")');
    ok('Ficha: muestra la foto del corte', await bar.locator('.hero img').count() === 1);
    await toca(bar, '[data-a="editar"]');
    await bar.fill('[data-in="f-k"][data-i="0"]', 'lados');
    await bar.fill('[data-in="f-v"][data-i="0"]', 'Fade medio desde 0.5');
    await toca(bar, '[data-a="guardar-nota"]');
    ok('Ficha: guarda el corte por partes', await ver(bar, 'Fade medio desde 0.5'));
    await foto(bar, '10-ficha');

    // 10. Mis números
    await toca(bar, '[data-a="tab"][data-v="numeros"]');
    ok('Mis números: cuenta el corte y deja fuera el tiempo de 1 min', await ver(bar, 'cortes esta semana') && await ver(bar, 'Aún no hay tiempos'));
    await foto(bar, '11-numeros');

    // 10b. v4: cambiar precios
    await toca(bar, '[data-a="precios"]');
    await bar.fill('[data-in="pr-basico"]', 'abc');
    await toca(bar, '[data-a="guardar-precios"]');
    ok('Precios: no deja guardar un monto que no es número', await bar.locator('.campo.mal [data-in="pr-basico"]').count() === 1);
    await bar.fill('[data-in="pr-basico"]', '12.000');
    await toca(bar, '[data-a="guardar-precios"]');
    ok('Precios: guarda el básico en $12.000', await ver(bar, 'Básico $12.000'));
    await foto(bar, '11b-precios');

    // 10c. v4: descargar respaldo (en el navegador de prueba no hay "Compartir": baja el archivo)
    await toca(bar, '[data-a="respaldo"]');
    ok('Respaldo: cuenta los cortes', await ver(bar, '1 en total'));
    const [bajada] = await Promise.all([bar.waitForEvent('download', { timeout: 10000 }), toca(bar, '[data-a="bajar"][data-v="cortes"]')]);
    const texto = fs.readFileSync(await bajada.path(), 'utf8');
    ok('Respaldo: la planilla de cortes trae a Diego', bajada.suggestedFilename().startsWith('bvndito-cortes-') && texto.includes('Fecha;Cliente') && texto.includes('Diego'), texto.slice(0, 200));
    await foto(bar, '11c-respaldo');
    await toca(bar, '.sheet [data-a="cerrar"]');

    // 11. Al recargar, todo sigue ahí
    await bar.reload();
    ok('Barbero: después de recargar sigue la caja', await ver(bar, '10.000', 15000));
    await toca(bar, '[data-a="tab"][data-v="numeros"]');
    ok('Precios: el nuevo precio sigue después de recargar', await ver(bar, 'Básico $12.000'));
    await toca(bar, '[data-a="tab"][data-v="hoy"]');

    // 12. Otra copia del barbero (por ejemplo Safari + ícono) no duplica llegadas
    const bar2 = await celular('barbero2');
    await bar2.goto(`${base}/index.html?b=${B}&emu=1`);
    await ver(bar2, 'Caja de hoy', 15000);
    await bar2.waitForTimeout(2500);
    const c5 = await celular('cliente3');
    await c5.goto(url.replace(/^https?:\/\/[^/]+/, base));
    await c5.fill('#nombre', 'Vicente Muñoz');
    await toca(c5, '[data-hora="0"]');
    await ver(c5, 'Listo', 15000);
    await bar.waitForTimeout(4000);
    const vic = await bar.evaluate(() => window.__E.citas.filter((c) => (window.__E.clientes[c.cl] || {}).n === 'Vicente Muñoz').length);
    ok('Dos copias abiertas: Vicente aparece una sola vez', vic === 1, `aparece ${vic} veces`);

    // ----- v5 -----
    // Acceso de administrador al emulador (como el servidor del bot): para revisar lo guardado y simular al bot.
    const EMU_DB = 'http://127.0.0.1:8080/v1/projects/demo-bvndito/databases/(default)/documents';
    const comoAdmin = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
    const leerEmu = async (ruta, hasta = (r) => r.status === 200) => {
      let r;
      for (let i = 0; i < 20; i++) { r = await fetch(`${EMU_DB}/${ruta}`, { headers: comoAdmin }); if (hasta(r)) break; await bar.waitForTimeout(300); }
      return r;
    };
    const valor = (v) => (typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue: v } : { stringValue: String(v) });
    const crearEmu = (ruta, datos) => fetch(`${EMU_DB}/${ruta}`, { method: 'PATCH', headers: comoAdmin, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, valor(v)])) }) });

    // 13. v5: horario de atención
    await toca(bar, '[data-a="tab"][data-v="numeros"]');
    ok('v5: Ajustes muestra Instagram sin conectar y el horario', await ver(bar, 'Sin conectar') && await ver(bar, 'Lun a sáb 11:00–20:00'));
    await toca(bar, '[data-a="horario"]');
    await toca(bar, '[data-a="h-dia"][data-i="6"]'); // el sábado queda cerrado
    await toca(bar, '[data-a="h-guardar"]');
    ok('v5: horario guardado sin el sábado', await ver(bar, 'Lun a vie 11:00–20:00'));
    await toca(bar, '[data-a="horario"]');
    await bar.fill('[data-in="h-b"][data-i="1"]', '11:30');
    await toca(bar, '[data-a="h-guardar"]');
    ok('v5: no deja guardar un día que cierra a menos de una hora de abrir', (await bar.locator('.hdia.mal').count()) === 1);
    await foto(bar, '12-horario');
    await toca(bar, '[data-a="h-base"]');
    await toca(bar, '[data-a="h-guardar"]');
    ok('v5: vuelve al horario de siempre', await ver(bar, 'Lun a sáb 11:00–20:00'));
    const horarioGuardado = await (await leerEmu(`barberias/${B}/config/horario`)).json();
    ok('v5: el horario quedó guardado para el bot', (horarioGuardado.fields.dias.arrayValue.values || []).length === 7, JSON.stringify(horarioGuardado).slice(0, 200));

    // 14. v5: Instagram automático (sin servidor: se prueba la hoja, el token y que nadie lo pueda leer)
    await toca(bar, '[data-a="instagram"]');
    ok('v5: hoja de Instagram automático', await ver(bar, 'Responder solo'));
    await toca(bar, '[data-a="ig-activo"]');
    ok('v5: sin conectar no se puede encender', await ver(bar, 'Primero hay que conectar'));
    await bar.fill('[data-in="ig-transf"]', 'Banco Estado, cuenta RUT 11.111.111-1');
    await bar.fill('[data-in="ig-token"]', 'IGAAprueba' + 'x'.repeat(40));
    await toca(bar, '[data-a="ig-conectar"]');
    ok('v5: al pegar el token queda "revisando"', await ver(bar, 'Revisando el token'));
    await foto(bar, '13-instagram');
    await toca(bar, '[data-a="ig-guardar"]');
    ok('v5: guarda los datos de transferencia', await ver(bar, 'El bot ya tiene tus datos de transferencia'));
    const tok = await (await leerEmu(`barberias/${B}/privado/instagram`)).json();
    ok('v5: el token quedó guardado para el servidor', String(tok.fields && tok.fields.token && tok.fields.token.stringValue).startsWith('IGAAprueba'), JSON.stringify(tok).slice(0, 160));
    const seguridad = await bar.evaluate(async (b) => {
      const m = await import('/js/db.js');
      const leer = async (...ruta) => { try { await m.getDocs(m.collection(m.db, ...ruta)); return 'leyó'; } catch (e) { return e.code || e.message; } };
      return { privado: await leer('barberias', b, 'privado'), bot: await leer('bot') };
    }, B);
    ok('v5: desde la app no se puede leer el token ni las conversaciones', /permission/.test(seguridad.privado) && /permission/.test(seguridad.bot), JSON.stringify(seguridad));

    // 15. v5: lo que hace el bot aparece en Hoy (se simula escribiendo como el servidor)
    const manana = await bar.evaluate(async () => { const m = await import('/js/comun.js'); return m.sumarDias(m.hoyISO(), 1); });
    await toca(bar, '[data-a="tab"][data-v="hoy"]');
    await crearEmu(`barberias/${B}/clientes/igk1`, { n: 'Matías Pino', tel: '', ig: 'mati.pino', igid: '123', vis: 0, creado: Date.now(), origen: 'ig' });
    await crearEmu(`barberias/${B}/citas/igc1`, { fecha: manana, h: '17:00', cl: 'igk1', serv: 'completo', est: 'pendiente', origen: 'ig', nota: 'Diseño en la nuca', creado: Date.now() });
    await crearEmu(`barberias/${B}/avisos/a1`, { tipo: 'reserva', texto: 'Matías Pino agendó por Instagram: mañana a las 17:00 · Completo', fecha: manana, h: '17:00', cita: 'igc1', cl: 'igk1', ig: 'mati.pino', creado: Date.now() });
    await crearEmu(`barberias/${B}/avisos/a2`, { tipo: 'derivado', texto: '@pedro necesita que le respondas en Instagram: quiere color', ig: 'pedro', creado: Date.now() + 1 });
    ok('v5: el aviso de "Te necesitan" sale en Hoy', await ver(bar, 'Te necesitan en Instagram', 15000) && await ver(bar, 'quiere color'));
    ok('v5: el aviso de hora nueva sale en Hoy', await ver(bar, 'Hora nueva por Instagram'));
    ok('v5: "Abrir chat" lleva al chat de Instagram', (await bar.getAttribute('.avig a[href*="ig.me/m/pedro"]', 'href').catch(() => null)) === 'https://ig.me/m/pedro');
    await foto(bar, '14-avisos-instagram');
    await toca(bar, '.avig.urge [data-a="av-ok"]');
    const borrado = await leerEmu(`barberias/${B}/avisos/a2`, (r) => r.status === 404);
    ok('v5: "Listo" borra el aviso', borrado.status === 404, `status ${borrado.status}`);
    await toca(bar, '[data-a="av-ver"]');
    ok('v5: "Ver" lleva al día de la hora nueva, con el ícono de Instagram', await ver(bar, 'Matías Pino') && (await bar.locator('.row .igb').count()) >= 1);
    await toca(bar, '.row:has-text("Matías Pino")');
    ok('v5: la hora muestra que vino de Instagram y su nota', await ver(bar, 'Agendó por Instagram') && await ver(bar, 'Diseño en la nuca'));
    await toca(bar, '.sheet [data-a="cerrar"]');

    // 16. v5: bloquear horas y días
    await toca(bar, '[data-a="bloquear"]');
    await bar.fill('[data-in="bq-desde"]', '16:00');
    await bar.fill('[data-in="bq-hasta"]', '15:00');
    await toca(bar, '[data-a="bq-guardar"]');
    ok('v5: no deja bloquear si termina antes de empezar', (await bar.locator('.campo.mal [data-in="bq-hasta"]').count()) === 1);
    await bar.fill('[data-in="bq-hasta"]', '18:00');
    await bar.fill('[data-in="bq-nota"]', 'dentista');
    await toca(bar, '[data-a="bq-guardar"]');
    ok('v5: bloqueo de unas horas, avisando que Matías ya estaba agendado', await ver(bar, 'Bloqueado de 16:00 a 18:00') && await ver(bar, 'ya tienes a Matías'));
    ok('v5: el bloqueo se ve en el día', await ver(bar, 'Bloqueado para Instagram') && await ver(bar, 'Hasta las 18:00 · dentista'));
    await foto(bar, '15-bloqueo');
    await toca(bar, '.row.bloq');
    await toca(bar, '[data-a="bloq-quitar"]');
    ok('v5: quitar el bloqueo', await ver(bar, 'Bloqueo quitado'));
    await toca(bar, '[data-a="bloquear"]');
    await toca(bar, '[data-a="bq-todo"][data-v="1"]');
    await toca(bar, '[data-a="bq-guardar"]');
    ok('v5: día completo bloqueado', await ver(bar, 'No atiendes este día'));
    const delDia = (r) => r.status === 200;
    let bloqueos = { documents: [] };
    for (let i = 0; i < 10 && !(bloqueos.documents || []).some((d) => d.fields.todoElDia && d.fields.todoElDia.booleanValue === true); i++) {
      bloqueos = await (await leerEmu(`barberias/${B}/bloqueos`, delDia)).json(); await bar.waitForTimeout(300);
    }
    ok('v5: el bloqueo del día quedó guardado para el bot', (bloqueos.documents || []).some((d) => d.fields.todoElDia && d.fields.todoElDia.booleanValue === true && d.fields.fecha.stringValue === manana), JSON.stringify(bloqueos).slice(0, 200));
    await foto(bar, '16-dia-bloqueado');
    await toca(bar, '.aviso.bloq [data-a="bloq-ver"]');
    await toca(bar, '[data-a="bloq-quitar"]');
    ok('v5: desbloquear el día', !(await ver(bar, 'No atiendes este día', 1500)));

    // 17. v5.1: un corte empezado otro día y nunca cobrado no deja al cliente "en la silla" para siempre
    await toca(bar, '[data-a="tab"][data-v="clientes"]');
    const kv = await bar.evaluate(async () => {
      const fs = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js');
      const m = await import('/js/db.js'), b = window.__E.b, ayer = new Date(Date.now() - 86400000);
      const f = `${ayer.getFullYear()}-${String(ayer.getMonth() + 1).padStart(2, '0')}-${String(ayer.getDate()).padStart(2, '0')}`;
      await fs.setDoc(m.doc(m.db, 'barberias', b, 'clientes', 'viejo1'), { n: 'Wolfeat Prueba' });
      await fs.setDoc(m.doc(m.db, 'barberias', b, 'citas', 'viejo1c'), { cl: 'viejo1', fecha: f, h: '12:00', est: 'encurso', serv: 'basico', run: { acc: 60, desde: null } });
      return 'viejo1';
    });
    await bar.waitForFunction(() => window.__E.clientes.viejo1 && window.__E.citas.some((c) => c.id === 'viejo1c'), null, { timeout: 10000 }).catch(() => {});
    await bar.evaluate((k) => document.querySelector(`[data-a="borrar-cli"][data-k="${k}"]`).click(), kv);
    await toca(bar, '.sheet [data-a="borrar-todo"]');
    ok('v5.1: borrar pide confirmación (y no dice "en la silla" por un corte viejo)', await ver(bar, '¿Borrar a Wolfeat Prueba?') && !(await ver(bar, 'Está en la silla', 800)));
    await foto(bar, '17-confirmar-borrar');
    await toca(bar, '.sheet [data-a="borrar-no"]');
    ok('v5.1: "No" vuelve atrás sin borrar', await ver(bar, '¿Qué hacemos con Wolfeat?') && await bar.evaluate(() => !!window.__E.clientes.viejo1));
    await toca(bar, '.sheet [data-a="borrar-todo"]');
    await toca(bar, '.sheet [data-a="borrar-todo"]');
    ok('v5.1: "Sí, borrar" borra al cliente', await ver(bar, 'Wolfeat Prueba borrado'));

    for (const p of [bar, c1, c2, bar2, c5]) ok(`Sin errores de JavaScript (${p.nombre})`, p.errores.length === 0, p.errores.slice(0, 3).join(' | '));
  } catch (e) { console.error(e); fallas++; }
  for (const b of navegadores) await b.close().catch(() => {});
  srv.close(); cerrarEmu();
  console.log(fallas ? `\n${fallas} falla(s)` : '\nTodo bien');
  process.exit(fallas ? 1 : 0);
})();
