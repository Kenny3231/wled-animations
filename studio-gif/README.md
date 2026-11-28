# Studio GIF

Réalisé par domo-lab31 - Kenny3231

Application locale pour fabriquer de bons GIF de dalles LED : importer une
vidéo, un GIF, un GIF ou sticker Giphy, un GIF Tenor ou le lien d'un autre site, le retoucher image par image, l'adapter à la
taille d'une dalle (32×8, 128×64, 256×64, 128×128 ou autre), se faire aider par une IA,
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

**Application Windows** (sans Docker ni Node) : `npm run exe` produit
`dist/studio-gif.exe`. Un double-clic ouvre le studio dans sa propre fenêtre
(Edge ou Chrome en mode application, sans barre d'adresse) ; fermer la fenêtre
arrête tout, lectures sur les dalles comprises. Pas de console. ffmpeg doit être
dans le PATH. Clés, dalles et bibliothèque sont gardées dans `data\` à côté de
l'exécutable (port interne fixe 8095). `studio-gif.exe --serveur` : serveur seul
sur 8091, comme `npm start` (sans console visible) ; `npm start -- --app` : même
fenêtre depuis les sources.

Les dalles configurées sont enregistrées par le serveur (`data/dalles.json`) :
elles suivent d'un navigateur à l'autre et survivent à un cache vidé.

## Interface

Deux espaces, en haut à gauche :

- **Bibliothèque** : *Mes GIF* (vignettes, ouvrir, jouer sur la dalle, télécharger),
  *Giphy* (GIF, stickers à fond transparent, clips), *Tenor* (recherche sur tenor.com
  puis import par le lien de la page), *Depuis un lien* (page Giphy, Tenor, Imgur,
  ou lien direct .gif / .mp4 / .webp), *Fichier* (ou glisser un fichier n'importe où).
- **Studio** : rail d'outils à gauche, atelier de cadrage, éditeur, frise des images,
  et à droite les onglets **Couleurs**, **Taille**, **IA**, **Jouer** (lecture sur les dalles).

Les dalles se configurent dans **Réglages › Dalles** ; les clés d'API dans
**Réglages › Clés et modèles** ; les options d'import (images/s, début, durée, taille max)
dans **Réglages › Import**.

Raccourcis du Studio : B crayon, E gomme, I pipette, G pot, M sélection, Espace lecture,
← → image précédente / suivante, Suppr supprimer l'image, + / − zoom, 0 ajuster, 1 taille
réelle, Ctrl+Z / Ctrl+Y. Zoom de l'éditeur : Ctrl + molette (sous le curseur), bouton du
milieu pour déplacer la vue.

Les clips Giphy en recherche demandent une clé autorisée par Giphy (clips@giphy.com) ;
le lien d'un clip (`giphy.com/clips/...`) collé dans *Depuis un lien* marche sans cela.

## Atelier de cadrage

Trois vues liées : **original**, **travail** avec le
cadre de la dalle, **rendu sur la dalle** (LED rondes, gamma et luminosité de
la dalle choisie, fidèle à ce que la dalle affiche). Un seul cadrage pour tout le GIF :

- **Échelle** en LED par pixel source : 100 % = 1 pixel par LED (net), 200 % = 2×2 LED
  par pixel (net), en dessous l'image est réduite par moyenne. **Net** ramène à
  l'échelle entière la plus proche ; **Tout voir** / **Remplir** / **Centrer**.
- **Position** au pixel de dalle près : flèches, champs X / Y, glisser le cadre
  (vue travail) ou l'image (vue rendu), molette pour zoomer autour du point visé ;
  boutons − / + par paliers simples (1/2, 1/3, 2, 3…) et champ % modifiable.
- **Taille de l'atelier** : poignée sous les vues pour l'agrandir ou le réduire,
  chevron pour le replier, bouton plein écran (Échap pour sortir).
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
| `GET /api/giphy/recherche?q=&offset=&type=` | `type` : `gifs` (défaut), `stickers`, `clips` | `{ resultats: [{ id, titre, apercu, w, h, page }], total }` — `q` vide = tendances |
| `POST /api/giphy/import` | `{ id, type?, page?, fps?, debut?, duree?, max? }` (`page` : lien giphy.com du clip) | images RGBA |
| `GET /api/dalles/config` | | `{ dalles: [{ nom, host, port, proto, w, h, mapping, flipX, flipY, gamma, lum }], active }` (`vide: true` si jamais enregistré) |
| `POST /api/dalles/config` | `{ dalles, active }` — IP privées seulement, valeurs bornées | la configuration retenue |
| `POST /api/url/import` | `{ url, fps?, debut?, duree?, max? }` | images RGBA, en-tête + `{ nom }` |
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
- Giphy : téléchargement par identifiant depuis `*.giphy.com`.
- Import par lien (`lib/web.js`) : http/https seulement, ports 80, 443 ou 1024+, pas
  d'identifiants dans l'URL ; toute adresse résolue doit être publique (pas de
  127.x, 10.x, 172.16-31.x, 192.168.x, 169.254.x, 100.64-127.x, ::1, fc00::/7, fe80::/10,
  IPv4 dans IPv6), contrôlée au moment de la connexion (pas de rebinding DNS) ;
  3 redirections au plus, chacune revérifiée ; 100 Mo et 90 s au plus ; dans une
  page HTML, seule la balise de partage (og:video / og:image) est suivie, un niveau.
- ffmpeg tourne sans shell, limité aux protocoles `file` et `pipe` : pas d'accès réseau depuis un fichier piégé.

Les GIF Giphy restent soumis aux conditions de Giphy (mention « Powered by GIPHY » dans la page).
