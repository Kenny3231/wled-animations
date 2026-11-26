#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════
   exe.js — fabrique dist/studio-gif(.exe), executable autonome de Node
   Realise par domo-lab31 - Kenny3231

   1. esbuild rassemble server.js et ses dependances (SDK Claude) en un
      seul fichier CommonJS, seul format qu'accepte l'executable autonome ;
   2. node --build-sea l'embarque dans une copie de node, avec la page
      (public/) en assets, lus par server.js via node:sea.
   ffmpeg n'est pas embarque : il doit etre dans le PATH.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ICI = path.join(__dirname, '..'), DIST = path.join(ICI, 'dist');
const exe = path.join(DIST, 'studio-gif' + (process.platform === 'win32' ? '.exe' : ''));
fs.mkdirSync(DIST, { recursive: true });

require('esbuild').buildSync({
  entryPoints: [path.join(ICI, 'server.js')], bundle: true, platform: 'node', format: 'cjs',
  target: 'node22', outfile: path.join(DIST, 'bundle.js'), logLevel: 'warning'
});

const assets = {};
for(const f of ['index.html', 'app.js', 'ops.js', 'style.css', 'vendor/gifenc.esm.js']) assets[f] = path.join(ICI, 'public', f);
const config = path.join(DIST, 'sea-config.json');
fs.writeFileSync(config, JSON.stringify({ main: path.join(DIST, 'bundle.js'), output: exe, assets,
  disableExperimentalSEAWarning: true, useCodeCache: false }, null, 2));

execFileSync(process.execPath, ['--build-sea', config], { stdio: 'inherit' });
console.log('\n  pret : ' + exe + '\n  (ffmpeg doit etre dans le PATH ; donnees dans ./data a cote du dossier de lancement)\n');
