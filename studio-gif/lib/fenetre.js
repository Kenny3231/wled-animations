/* ═══════════════════════════════════════════════════════════════════════
   fenetre.js — ouvre le studio dans une fenetre d'application
   Realise par domo-lab31 - Kenny3231

   Edge (toujours present sous Windows) ou Chrome en mode --app : une
   fenetre sans barre d'adresse ni onglets. Profil propre au studio
   (DATA/fenetre) : le processus lance vit tant que la fenetre est
   ouverte, et ce que la page garde (preferences) y reste d'une fois a
   l'autre. Sans ces navigateurs : le navigateur par defaut, en onglet.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const CANDIDATS = process.platform === 'win32'
  ? ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']
      .flatMap(r => [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean).map(b => path.join(b, r)))
  : ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
     '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

/** Ouvre url ; renvoie le processus de la fenetre (fin = fenetre fermee), ou null si onglet du navigateur par defaut. */
function ouvrir(url, profil){
  const exe = CANDIDATS.find(f => fs.existsSync(f));
  if(!exe){
    const [cmd, a] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
    spawn(cmd, a, { detached: true, stdio: 'ignore' }).unref();
    return null;
  }
  return spawn(exe, ['--app=' + url, '--user-data-dir=' + profil, '--no-first-run', '--no-default-browser-check',
    '--disable-features=msEdgeStartupBoost', '--window-size=1440,900'], { stdio: 'ignore' });
}

module.exports = { ouvrir };
