#!/usr/bin/env node
/* test-nodered.js : le nœud « Catalogue » du centre de notifications
   (wled-hub/nodered-notifications.json), execute hors Node-RED.
   Realise par domo-lab31 - Kenny3231 */
'use strict';

const assert = require('assert');
const path = require('path');
const flux = require(path.join(__dirname, '..', 'wled-hub', 'nodered-notifications.json'));
const code = flux.find(n => n.name === 'Catalogue').func;

const memoire = {};
const context = { get: k => memoire[k], set: (k, v) => { memoire[k] = v; } };
const node = { warn(){}, status(){} };
const lancer = msg => new Function('msg', 'node', 'context', code)(msg, node, context);
const dalle = r => r && r[0] && r[0][0];

// Porte : logo, texte, duree, vers la dalle ; porte refermee : rien.
let r = dalle(lancer({ event: 'porte_entree', payload: 'on' }));
assert.strictEqual(r.topic, 'wledhubdirect/dalle_bar/flash');
assert.deepStrictEqual(r.payload.icons, [53266]);
assert.strictEqual(r.payload.seconds, null);           // null : le hub calcule un passage complet
assert.strictEqual(r.payload.speed, 40);
assert.strictEqual(r.payload.compose_text, "PORTE D'ENTRÉE OUVERTE");
assert.strictEqual(lancer({ event: 'porte_entree', payload: 'off' }), null);
assert.strictEqual(dalle(lancer({ payload: 'porte_terrasse' })).payload.icons[0], 3459);
// Un etat inattendu (imprimante « finished ») declenche ; capteur indisponible : rien.
assert.ok(dalle(lancer({ event: 'impression_finie', payload: 'finished' })));
assert.strictEqual(lancer({ event: 'impression_finie', payload: 'unavailable' }), null);

// Fenetre oubliee : on -> minuteur (15 min), off -> annulation, minuteur ecoule -> dalle.
r = lancer({ event: 'fenetre_oubliee', nom: 'salon', payload: 'on' });
assert.strictEqual(r[0], null);
assert.strictEqual(r[1].delay, 15 * 60000);
assert.strictEqual(r[1].topic, 'fenetre_oubliee|SALON');
assert.deepStrictEqual(lancer({ event: 'fenetre_oubliee', nom: 'salon', payload: 'off' })[1], { topic: 'fenetre_oubliee|SALON', reset: true });
assert.strictEqual(dalle(lancer(r[1])).payload.compose_text, 'FENÊTRE SALON OUVERTE DEPUIS 15 MIN');

// Impression : un message par palier, pas a chaque pour cent ; nouvelle impression = on repart.
const pct = v => dalle(lancer({ event: 'impression_avancement', payload: String(v) }));
assert.strictEqual(pct(10), null);
assert.strictEqual(pct(26).payload.compose_text, 'IMPRESSION 25 %');
assert.strictEqual(pct(30), null);
assert.strictEqual(pct(80).payload.compose_text, 'IMPRESSION 75 %');
assert.strictEqual(pct(5), null);
assert.strictEqual(pct(27).payload.compose_text, 'IMPRESSION 25 %');

// Surcharge depuis le message, evenement coupe, evenement inconnu.
assert.strictEqual(dalle(lancer({ payload: { event: 'message', valeur: 'LE LINGE EST SEC', secondes: 4 } })).payload.seconds, 4);
assert.strictEqual(lancer({ payload: { event: 'porte_entree', actif: false } }), null);
assert.strictEqual(lancer({ event: 'inconnu' }), null);
