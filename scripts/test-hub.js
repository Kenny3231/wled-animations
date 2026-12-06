#!/usr/bin/env node
/* test-hub.js : notifications « compose » (logo + texte) dans la file du hub.
   Realise par domo-lab31 - Kenny3231
   Lance un vrai hub sur une config temporaire (dalle 256x64 sur 127.0.0.1,
   sans MQTT ni Home Assistant), puis verifie par l'API HTTP :
     - deux notifications au texte different sont gardees toutes les deux ;
     - la meme notification n'est pas doublee ;
     - la composition de l'utilisateur n'est ni montree ni ecrasee ;
     - a la fin de la file, l'animation et la composition d'avant reviennent. */
'use strict';

const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn } = require('child_process');

const PORT = 18000 + Math.floor(Math.random() * 1000);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-test-'));
const cfg = path.join(dir, 'config.json');
fs.writeFileSync(cfg, JSON.stringify({
  fps: 10, http_port: PORT, catalog_sync: false,
  panels: [{ id: 't', name: 'Test', host: '127.0.0.1', width: 256, height: 64, animation: 'matrix',
             compose: { text: 'A MOI' } }]
}));

const hub = spawn(process.execPath, [path.join(__dirname, '..', 'wled-hub', 'hub.js')],
                  { env: Object.assign({}, process.env, { HUB_CONFIG: cfg, SUPERVISOR_TOKEN: '' }) });
let journal = '';
hub.stdout.on('data', d => journal += d);
hub.stderr.on('data', d => journal += d);

const appel = (methode, chemin, corps) => new Promise((ok, ko) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: chemin, method: methode,
                             headers: { 'Content-Type': 'application/json' } }, r => {
    let b = ''; r.on('data', c => b += c); r.on('end', () => { try { ok(JSON.parse(b)); } catch (e) { ko(new Error(b)); } });
  });
  req.on('error', ko);
  req.end(corps ? JSON.stringify(corps) : undefined);
});
const pause = ms => new Promise(r => setTimeout(r, ms));
const etat = async () => (await appel('GET', '/api/panels')).find(p => p.id === 't');

(async () => {
  for (let i = 0; !/API HTTP/.test(journal); i++) { if (i > 100) throw new Error('hub muet'); await pause(100); }

  const porte = { animation: 'compose', compose_text: 'PORTE', seconds: 1 };
  let r = await appel('POST', '/api/panel/t/flash', porte);
  assert.strictEqual(r.flash, 'compose');
  assert.strictEqual(r.compose.text, 'A MOI', 'la composition publiee doit rester celle de l\'utilisateur');
  r = await appel('POST', '/api/panel/t/flash', porte);
  assert.strictEqual(r.attente, 0, 'la meme notification ne doit pas etre doublee');
  r = await appel('POST', '/api/panel/t/flash', { animation: 'compose', compose_text: 'FENETRE', seconds: 1 });
  assert.strictEqual(r.attente, 1, 'un autre texte doit attendre son tour');
  // Sans duree : le temps d'un passage complet (texte de ~450 px + dalle, a 40 px/s ≈ 18 s).
  r = await appel('POST', '/api/panel/t/flash', { animation: 'compose', compose_text: "PORTE D'ENTRÉE OUVERTE", speed: 40, mode: 'maintenant' });
  const s0 = await etat();
  assert.ok(r.flash === 'compose' && s0.flash === 'compose');
  await appel('POST', '/api/panel/t/flash', { mode: 'vider' });
  r = await appel('POST', '/api/panel/t/flash', porte);
  await appel('POST', '/api/panel/t/flash', { animation: 'compose', compose_text: 'FENETRE', seconds: 1 });

  await pause(2600);
  const s = await etat();
  assert.strictEqual(s.flash, null);
  assert.strictEqual(s.animation, 'matrix');
  assert.strictEqual(s.compose.text, 'A MOI');
  assert.strictEqual(s.icon_supported, true, 'le pack 256x64 agrandit les icones');
})().then(() => { hub.kill(); }, e => { hub.kill(); console.error(e.message + '\n' + journal); process.exitCode = 1; })
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
