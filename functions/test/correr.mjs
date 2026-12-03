// Corre todas las pruebas del bot. Si el emulador de Firestore no está prendido, lo prende solo
// (usa el firebase-tools instalado en D:\CUADERNO_JUAN\pruebas, igual que las pruebas de la app).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const funciones = path.join(aqui, '..');
const web = path.join(funciones, '..');
const prendido = await fetch('http://127.0.0.1:8080/').then(() => true).catch(() => false);
const pruebas = 'node --test test/agenda.test.js test/instagram.test.js test/bot.test.js';
let r;
if (prendido) {
  r = spawnSync(pruebas, { cwd: funciones, shell: true, stdio: 'inherit', env: { ...process.env, FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' } });
} else {
  const firebase = '"D:/CUADERNO_JUAN/pruebas/node_modules/.bin/firebase.cmd"';
  r = spawnSync(`${firebase} emulators:exec --only firestore --project demo-bvndito "cd functions && ${pruebas}"`, { cwd: web, shell: true, stdio: 'inherit' });
}
process.exit(r.status ?? 1);
