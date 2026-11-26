# Studio GIF

Réalisé par domo-lab31 - Kenny3231

Application locale pour fabriquer de bons GIF de dalles LED : importer une
vidéo, un GIF ou un GIF Giphy, le retoucher image par image, l'adapter à la
taille d'une dalle (32×8, 128×64, 256×64 ou autre), se faire aider par une IA,
et l'essayer en direct sur une ou plusieurs dalles avant et après sauvegarde.

## Lancer

**Docker** (recommandé, ffmpeg inclus) :

```
cd studio-gif
copy .env.example .env        # puis y mettre ses clés (facultatif)
docker compose up -d --build
```

Page : http://localhost:8091. Les GIF sauvegardés vont dans le volume `studio-gif-data`.
Le port n'est publié que sur cette machine (`127.0.0.1:8091`) : pour s'en servir
depuis le téléphone, remplacer par `"8091:8091"` dans `docker-compose.yml`, en
sachant que tout poste du réseau local pourra alors s'en servir (et de vos clés d'IA).

**Sans Docker** : Node 22+ et ffmpeg dans le PATH.

```
cd studio-gif
npm install
npm start                     # http://127.0.0.1:8091
npm start -- --lan            # accessible aussi depuis le téléphone
```

**Exécutable Windows** (sans Docker ni Node) : `npm run exe` produit
`dist/studio-gif.exe` (exécutable autonome de Node). ffmpeg doit être dans le PATH.

## Atelier de cadrage

En haut de la page, trois vues liées : **1 · original**, **2 · travail** avec le
cadre de la dalle, **3 · rendu sur la dalle** (LED rondes, gamma et luminosité de
la dalle choisie, fidèle à ce que la dalle affiche). Un seul cadrage pour tout le GIF :

- **Échelle** en LED par pixel source : 100 % = 1 pixel par LED (net), 200 % = 2×2 LED
  par pixel (net), en dessous l'image est réduite par moyenne. **Net** ramène à
  l'échelle entière la plus proche ; **Tout voir** / **Remplir** / **Centrer**.
- **Position** au pixel de dalle près : flèches, champs X / Y, glisser le cadre
  (vue 2) ou l'image (vue 3), molette pour zoomer.
- **Envoyer le travail** / **Envoyer l'original** : même cadrage, sur la dalle choisie,
  pour comparer. **Appliquer au projet** ramène le GIF à la taille de la dalle (annulable).

## Clés (toutes facultatives)

| Variable | Sert à |
|---|---|
| `GIPHY_API_KEY` | chercher et importer des GIF Giphy (clé gratuite sur developers.giphy.com) |
| `ANTHROPIC_API_KEY` | Claude : « décris la retouche », il renvoie un plan d'opérations appliqué et prévisualisé ici |
| `GEMINI_API_KEY` | Gemini : retouche d'image et remplissage des zones manquantes au redimensionnement |
| `CLAUDE_MODEL`, `GEMINI_MODEL` | modèles (défauts : `claude-opus-5-5`, `gemini-nano-banana-2.1`) |

Elles peuvent aussi être saisies dans la page (Réglages) : elles sont alors
gardées en clair dans `data/reglages.json`, côté serveur, et ne repartent jamais vers le navigateur.
Sur une machine partagée, préférer le fichier `.env`.

Claude ne sait pas dessiner : il lit l'image et la consigne, puis renvoie des
opérations (recadrer, recolorer, ajuster, supprimer des images…) que le studio
applique. Les pixels nouveaux (zones manquantes, objets ajoutés) viennent de Gemini.

## Contrat HTTP

Toute requête POST ou DELETE porte l'en-tête `X-Studio: 1` (sans lui : 403).
Le JSON circule en `application/json`, les fichiers et les images en
`application/octet-stream`.

**Format binaire « images »** : `u32` little-endian = longueur de l'en-tête,
puis l'en-tête JSON `{ w, h, n, channels, delays: [ms…] }`, puis les `n`
images brutes de `w*h*channels` octets à la suite. Lu et écrit par
`public/ops.js` (`lireImages`, `ecrireImagesRGB`).

| Route | Corps | Réponse |
|---|---|---|
| `GET /api/config` | | `{ ffmpeg, giphy, claude, gemini, claudeModel, geminiModel }` (booléens = clé présente) |
| `POST /api/config` | `{ giphyKey?, anthropicKey?, geminiKey?, claudeModel?, geminiModel? }` — absent = inchangé, `""` = effacé | comme GET |
| `POST /api/import?fps=&debut=&duree=&max=` | fichier brut, en-tête `X-Nom` | images RGBA (`channels: 4`), en-tête + `{ nom, tronque }` |
| `GET /api/giphy/recherche?q=&offset=` | | `{ resultats: [{ id, titre, apercu, w, h }], total }` — `q` vide = tendances |
| `POST /api/giphy/import` | `{ id, fps?, debut?, duree?, max? }` | images RGBA |
| `POST /api/ia/claude` | `{ consigne, image (data URL PNG de l'image courante), w, h, n }` | `{ explication, operations: [...] }` (voir `appliquerPlan`) |
| `POST /api/ia/gemini` | `{ consigne, image (data URL PNG), ratio (largeur/hauteur voulue) }` | `{ image (data URL), texte }` |
| `GET /api/dalles` | | `[{ cle, host, port, protocole, w, h, n, images, erreurs, secondes, etiquette }]` |
| `POST /api/dalles/jouer` | images RGB (`channels: 3`) à la taille de la dalle, en-tête + `{ host, port, protocole: "ddp"\|"wled", gamma, lumiere, mapping, flipX, flipY, etiquette }` | comme GET |
| `POST /api/dalles/arreter` | `{ host, port }` | comme GET (la dalle reçoit une image noire) |
| `POST /api/dalles/lumiere` | `{ host, port, lumiere (0..1) }` | comme GET |
| `GET /api/bibliotheque` | | `[{ nom, octets, date }]` |
| `POST /api/bibliotheque?nom=` | GIF brut | `{ nom }` |
| `GET /api/bibliotheque/<nom>` | | le GIF |
| `GET /api/bibliotheque/<nom>/images` | | images RGBA du GIF relu (l'« après sauvegarde ») |
| `DELETE /api/bibliotheque/<nom>` | | `{ ok }` |

`fps` vide = cadence d'origine (délais exacts du GIF), `max` = plus grand côté
gardé à l'import (512 par défaut, 1024 au plus), 600 images au plus.

**Dalles** : `ddp` pour le firmware ESP32 HUB75 (port 4048, trame entière,
gamma appliqué ici, 2,2 conseillé) ; `wled` pour WLED en UDP temps réel DNRGB
(port 21324, `mapping` `serpentine-h`, `serpentine-v`, `lignes-h`, `lignes-v` ;
WLED corrige déjà le gamma, laisser 1). Seules les IP privées sont acceptées.

## Sécurité

- Écoute sur 127.0.0.1 par défaut ; `--lan` l'ouvre au réseau local. Dans Docker, le conteneur écoute partout mais le port n'est publié que sur 127.0.0.1.
- Un import à la fois (chacun peut demander ~1 Go de mémoire) ; conteneur limité à 2 Go.
- En-tête `Host` limité aux IP, noms sans point et domaines locaux (anti DNS rebinding).
- `X-Studio: 1` obligatoire en écriture : un autre site ne peut pas l'envoyer sans pré-vérification CORS, jamais accordée.
- Giphy : le serveur ne télécharge que depuis `*.giphy.com`, par identifiant — pas d'URL libre (elle ouvrirait le réseau local).
- ffmpeg tourne sans shell, limité aux protocoles `file` et `pipe` : pas d'accès réseau depuis un fichier piégé.

Les GIF Giphy restent soumis aux conditions de Giphy (mention « Powered by GIPHY » dans la page).
