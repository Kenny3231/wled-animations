# Animations WLED (perso, identité : Kenny3231)

241 animations pixel pour dalles WLED, en GIF ou en UDP temps réel. Packs 32x8, 128x64 et 256x64.
Fiche : `D:\Projets\2brains\Perso\10-Projets\wled-animations.md` · Dépôt : Kenny3231/wled-animations

## Commandes
- `npm test` : tests (`scripts/test.js`)
- `npm run build` : build (`scripts/build.js`)
- `npm run preview` : aperçu ; `npm run gif` : export GIF ; `npm run player` : lecteur vers une dalle
- `npm run sync-hub` : synchronise `wled-hub`

## Structure
- `packs/` : animations par format ; `site/` : site ; `custom_components/` + `ha/` : Home Assistant
- `tools/`, `scripts/` : outillage Node (version dans `.node-version`)
- `HANDOFF-CLAUDE-CODE.md` : contexte de reprise, à lire avant un gros chantier

## Règles
- Les trois packs gardent les mêmes identifiants et les mêmes thèmes.
- La CI lance tests et build à chaque push : `npm test` doit passer en local avant.
- Dépôt public : aucune IP ni donnée perso.
