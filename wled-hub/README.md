# WLED Animations Hub — add-on Home Assistant

Réalisé par domo-lab31 - Kenny3231

Diffuse les 241 animations vers tes panneaux WLED en UDP temps réel, et les
expose dans Home Assistant comme des entités natives.

---

## Pourquoi un add-on plutôt qu'un flow Node-RED

Le nœud Node-RED fonctionne, mais il ne crée aucune entité Home Assistant :
il faudrait bricoler des `input_select` et des automatisations de collage, et
prévoir un flow par panneau avec l'état dans le contexte du nœud.

L'add-on publie en **découverte MQTT**, donc Home Assistant crée tout seul,
pour chaque panneau :

| Entité | Rôle |
|---|---|
| `switch.<panneau>_alimentation` | démarre / arrête le flux |
| `select.<panneau>_animation` | les animations **de ta sélection** en liste déroulante |
| `number.<panneau>_luminosite` | 0 à 100 % |
| `text.<panneau>_message` | texte de l'animation « Message libre » |
| `text.<panneau>_composition_texte` / `_2` | les deux zones de texte de la composition |
| `text.<panneau>_icones_lametric` | icônes LaMetric de la composition (« 1431,510 ») |
| `select.<panneau>_position_icone` | gauche, centre ou droite |
| `sensor.<panneau>_notification_en_cours` | la notification affichée, ou « Aucune » |
| `sensor.<panneau>_notifications_en_attente` | combien attendent derrière |

Ton widget devient une carte d'entités standard, et Node-RED garde la main
via les mêmes topics MQTT ou l'API HTTP. Aucune animation n'est réécrite :
l'add-on embarque `wled-animations.js` tel quel.

---

## Installation

**1. Ajouter le dépôt.** Paramètres → Modules complémentaires → Boutique →
menu ⋮ → *Dépôts* → ajouter `https://github.com/Kenny3231/wled-animations`.
Ou d'un clic :

[![Ajouter le dépôt d'add-ons](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2FKenny3231%2Fwled-animations)

**2. Installer.** « WLED Animations Hub » apparaît dans la boutique, sous le
nom du dépôt. Installe, puis démarre. Les mises à jour arrivent ensuite
comme pour n'importe quel add-on.

Le Superviseur fournit automatiquement les identifiants du broker MQTT grâce
à `services: [mqtt:need]` — rien à saisir, à condition que l'add-on Mosquitto
soit installé et l'intégration MQTT configurée.

**3. Déclarer tes panneaux** dans l'onglet Configuration :

```yaml
fps: 40
base_topic: wledhub
discovery_prefix: homeassistant
http_port: 8099
catalog_sync: true     # relit les animations retirées du site (voir plus bas)
panels:
  - id: panel01
    name: Panneau salon
    host: 192.168.1.50
    width: 32
    height: 8
    mapping: serpentine-h
    brightness: 80
    animation: f1lights
  - id: panel02
    name: Panneau bureau
    host: 192.168.1.51
    width: 64
    height: 16
    mapping: serpentine-h
```

`id` sert de clé dans les topics MQTT : garde-le court et sans espace.
Le `mapping` se calibre avec `wled-player.js --test corners` (voir le README
du dossier principal) **avant** de lancer l'add-on.

`fps` (facultatif, par panneau) plafonne la cadence envoyée à cette dalle. Sans
réglage, une dalle de plus de 8 192 LED reçoit 24 images/s : un ESP32-S3 qui
pilote une matrice HUB75 256×64 plafonne vers 25. Les grandes dalles reçoivent
aussi leurs paquets par lots de 3 espacés : en rafale, la file UDP de l'ESP32
déborde et la moitié des images se perdent (saccades).

**Panneaux plus grands que 32×8.** La bibliothèque rend en 32×8 et l'add-on
agrandit par un facteur entier au plus proche voisin. Un 64×16 reçoit donc le
rendu doublé, net et sans flou. Pour des formats carrés (16×16, 32×32) le
rendu sera étiré : il faudra des mises en page dédiées, c'est le chantier
suivant.

---

## Le widget

Carte d'entités classique, à coller dans ton tableau de bord :

```yaml
type: entities
title: Panneaux LED
entities:
  - entity: switch.panneau_salon_alimentation
  - entity: select.panneau_salon_animation
  - entity: number.panneau_salon_luminosite
  - entity: text.panneau_salon_message
  - type: divider
  - entity: switch.panneau_bureau_alimentation
  - entity: select.panneau_bureau_animation
```

Pour choisir le panneau **puis** l'animation dans un seul bloc :

```yaml
type: vertical-stack
cards:
  - type: entities
    title: Panneau salon
    entities:
      - switch.panneau_salon_alimentation
      - select.panneau_salon_animation
      - number.panneau_salon_luminosite
  - type: entities
    title: Panneau bureau
    entities:
      - switch.panneau_bureau_alimentation
      - select.panneau_bureau_animation
      - number.panneau_bureau_luminosite
```

---

## Notifications et file d'attente

Une notification joue une animation **puis restaure ce qui tournait avant**,
état éteint compris. Elles passent par une **file d'attente** : si la porte
s'ouvre, puis la fenêtre pendant le message de la porte, les deux messages
s'affichent l'un après l'autre, **chacun en entier**, avant le retour à
l'affichage d'avant.

- **Sans durée**, une notification dure un cycle complet de son animation :
  le message défile en entier (10,2 s pour `porte`, 8,4 s pour
  `fenetre`…). Une durée explicite reste possible.
- La même notification déjà affichée ou en attente n'est pas ajoutée deux
  fois : une porte ouverte trois fois de suite ne fait qu'un message.
- `mode: maintenant` coupe la file et joue tout de suite (l'alarme, par
  exemple) ; `mode: vider` efface la file et revient à l'affichage d'avant.
- Changer l'animation ou éteindre à la main abandonne la file : ton choix
  n'est pas écrasé par une restauration.

### En automatisation Home Assistant

Le service `wled_anim.flash` est fourni par l'intégration :

```yaml
alias: Porte d'entrée ouverte
triggers:
  - trigger: state
    entity_id: binary_sensor.porte_entree
    to: "on"
actions:
  - action: wled_anim.flash
    data:
      panel: panel_bureau
      animation: porte          # un cycle complet : le message défile en entier
mode: queued
```

Un message libre, le temps de la notification :

```yaml
  - action: wled_anim.flash
    data:
      panel: panel_bureau
      animation: message
      text: Le linge est sec
```

Sans l'intégration, le même geste passe par MQTT :
`wledhub/panel_bureau/flash` avec `{"animation":"porte"}`.

### En Node-RED

Un `mqtt out` sur `wledhub/<panneau>/flash` avec pour charge utile
`{"animation":"porte"}`. Le flow `nodered-flow.json` fourni est importable
directement (menu ⋮ → Importer).

### Logo animé + message à soi

Les animations de notification (`porte`, `fenetre`…) ont leur texte fixe.
Pour choisir le message, le logo et la durée, envoie une notification
`compose` : ses réglages ne valent que pour elle, la composition de la
carte n'est pas touchée et revient à la fin.

```json
{"animation":"compose", "compose_text":"PORTE OUVERTE", "icons":[53266],
 "seconds":8, "text_color":[255,180,60]}
```

Les icônes sont celles de LaMetric (`/api/icons?q=door`), posées telles
quelles en 32x8 et agrandies en 128x64 et 256x64.

### Centre de notifications Node-RED

`nodered-notifications.json` ajoute un onglet **Centre de notifications
WLED** : toutes les notifications passent par un seul nœud, **Catalogue**,
où chaque événement tient sur une ligne (texte, logo, durée, couleur).
Sans durée (`secondes: null`), le message reste le temps de défiler une
fois en entier. À l'import, choisis ton broker MQTT dans le nœud **vers le
hub**.

- Porte d'entrée, porte terrasse, fenêtre ouverte, message libre.
- Fenêtre ouverte et lumière des toilettes **depuis X minutes** (`apres`) :
  si la fenêtre est refermée ou la lumière éteinte avant, rien ne s'affiche.
- Avancement d'impression par paliers (25, 50, 75 %) et impression terminée.

Pour y brancher un flux existant : après le nœud Home Assistant, un nœud
**change** qui pose `msg.event` (`porte_entree`, `fenetre_oubliee`…, et
`msg.nom` pour une fenêtre), puis un **link out** vers **Notifier WLED**.
`msg.payload` garde l'état (`on`/`off`, ou le pourcentage). Des boutons
d'essai sont dans l'onglet. En haut du Catalogue, `BASE` et `DALLES` disent
où afficher (`wledhub` pour l'add-on du magasin).

---

## Choisir ses animations

Le catalogue compte plus de 240 animations ; chacun garde celles qu'il veut
voir. Dans la carte Lovelace, onglet **Sélection** : la liste est rangée par
catégorie, et la case d'une catégorie la coche ou la décoche en entier. On
peut aussi cocher une à une, puis **Enregistrer**.

**Exporter** télécharge la sélection en fichier (`selection-wled-32x8.json`),
**Importer** en relit un : exporté du site ou d'un autre Home Assistant,
c'est le même format. Une liste d'identifiants collée marche aussi. Dans
l'onglet **Animations**, des puces filtrent la grille par catégorie.

La sélection ne filtre que les **listes** (le sélecteur MQTT et l'onglet
Animations de la carte).

**Animations retirées.** Celles que le propriétaire du catalogue a retirées
du site (`packs/32x8/retirees.txt`) sortent aussi des listes du hub. L'add-on
embarque la liste et la relit sur le site toutes les 6 h ; la dernière lue
est gardée dans `/data` pour un redémarrage hors ligne. `catalog_sync: false`
coupe cette lecture. Une automatisation peut toujours jouer n'importe
quelle animation par son identifiant. Elle est gardée dans `/data` et
survit aux mises à jour de l'add-on.

---

## Commandes disponibles

### MQTT

| Topic | Charge utile | Effet |
|---|---|---|
| `wledhub/<id>/set/power` | `ON` / `OFF` | démarre ou arrête le flux |
| `wledhub/<id>/set/animation` | nom ou identifiant | change l'animation |
| `wledhub/<id>/set/brightness` | `0` à `100` | luminosité |
| `wledhub/<id>/set/text` | texte libre | message défilant |
| `wledhub/<id>/flash` | `{"animation":"porte"}` + `seconds`, `text`, `mode` facultatifs | notification en file d'attente |
| `wledhub/<id>/state` | *(lecture)* | état JSON, retenu |
| `wledhub/status` | *(lecture)* | `online` / `offline` |

Les topics acceptent le nom lisible (`Bat-signal`) comme l'identifiant
(`batsignal`).

### HTTP, pour un nœud `http request`

```
GET  http://homeassistant.local:8099/api/panels
GET  http://homeassistant.local:8099/api/animations
POST http://homeassistant.local:8099/api/panel/panel01
     {"animation":"matrix","brightness":60}
POST http://homeassistant.local:8099/api/panel/panel01/flash
     {"animation":"batsignal","seconds":12}
```

---

## Hors Home Assistant

Le même service tourne en autonome, pour tester ou sur une autre machine :

```bash
npm install
cp hub-standalone.example.json config.json   # renseigne mqtt_host et tes panneaux
node hub.js
```

Sans `mqtt_host`, seule l'API HTTP est active — suffisant pour piloter depuis
Node-RED.

---

## Direct rugby et F1

Le hub suit Home Assistant tout seul (WebSocket du Superviseur, aucune
automatisation à écrire) et pilote la dalle pendant un match ou une course.

Prérequis : l'intégration **rugby_live** (match suivi : choisis le match ou tes
équipes dans `select.rugby_live_match_suivi`) et/ou **f1_sensor**. Les
identifiants d'entités attendus sont dans la table `ENT` de `live/ha.js`.

Par dalle, deux entités :

| Entité | Rôle |
|---|---|
| `select.<panneau>_direct` | Arrêt, Auto, Rugby ou F1 |
| `text.<panneau>_pilote_suivi` | TLA du pilote F1 mis en avant (3 lettres, `VER` par défaut) |
| `sensor.<panneau>_direct_en_cours` | ce qui est affiché, ou « Aucun » |

- **Auto** : rugby si le match suivi est en cours, sinon F1 si une session est
  en cours, sinon la dalle garde son animation. Un match ou une course terminé
  n'est pas relancé.
- **Rugby** / **F1** : suit toujours ce sport, même avant le coup d'envoi.
- **Arrêt** : rend la dalle si le hub l'avait lancé.
- Choisir une animation à la main quitte le direct et remet le mode sur Arrêt.
- Le mode est gardé (`/data/live.json`). API : `GET/POST /api/panel/<id>/follow`
  `{"mode":"auto","driver":"VER"}`.

### Pendant une course de F1

Avant le départ, la dalle montre la grille de départ et le décompte. Ensuite
(les décalages de `f1_sensor` sont pris en compte) :

- **Départ** : cinq feux rouges puis « LIGHTS OUT ».
- **Bandeaux** (photo du pilote ou icône, texte en français, coupé sur
  plusieurs lignes et centré si besoin) : pénalités et enquêtes, messages de la
  direction de course, meilleur tour, dernier tour, limites de piste,
  incident en piste, risque de pluie (≥ 40 %), mode dépassement.
- **Pilote favori** : abandon, entrée aux stands (« AUX STANDS ») et arrêt
  terminé avec le pneu monté. Chaque bandeau n'est annoncé qu'une fois.
- **Page favori** : position, écart au leader, au pilote devant et derrière.
- **Safety car / VSC** : l'état est relu dans les messages de la direction de
  course, pour ne pas rester bloqué si la fin du VSC est arrivée pendant un
  décalage.

Capteurs lus en plus (voir `ENT` dans `live/ha.js`) : `f1_session_rain_risk`,
`f1_session_overtake_mode`, `f1_officials_investigations_penalties`,
`f1_officials_controle_de_course`, `f1_officials_track_limits`,
`f1_session_f1_on_track_incident`.

### Écran d'accueil (mode Infos)

Heure, météo, prochain match et prochaine séance F1. Une séance passée n'est
plus proposée : dès que `f1_sensor` indique la séance terminée, puis au bout de
2 h (course, sprint) ou 1 h 15 (essais, qualifs).

Hors Superviseur, renseigne `ha_url` (`http://hôte:8123`) et `ha_token` (jeton
d'accès longue durée) dans `config.json` ; sans l'un ni l'autre, le suivi est
inactif et le reste du hub fonctionne normalement. Il demande Node 22 ou plus.

---

## Sécurité

Le hub écoute sur le réseau local **sans mot de passe** : c'est ce qui rend
Node-RED et Home Assistant simples à brancher, et c'est le même choix que
WLED lui-même. Trois verrous l'empêchent malgré tout d'être piloté depuis
une page web quelconque :

| Verrou | Ce qu'il bloque |
|---|---|
| En-tête `Host` : IP, noms sans point et domaines locaux seulement | un site qui ferait pointer son domaine vers ton hub (*DNS rebinding*) |
| CORS limité aux origines du réseau local | la lecture et l'écriture depuis une page d'Internet |
| `Origin` étrangère refusée et `application/json` exigé en écriture | un formulaire caché sur un autre site (*CSRF*) |

L'option `allowed_hosts` ajoute des noms de domaine, pour qui accède à son
Home Assistant par un nom maison.

**Seule requête sortante :** avec `catalog_sync`, le hub lit toutes les 6 h
`https://wled-animations.pages.dev/packs/32x8/retirees.json` — adresse fixe,
sans redirection suivie, réponse bornée à 64 Ko, et seuls des identifiants
d'animations connues en sont retenus.

Les entrées sont bornées : corps de requête de 64 Ko, textes de 256
caractères, 20 notifications en file, 16 panneaux. Une dalle ne peut être
enregistrée que sur une **adresse privée ou un nom local** : le hub ne peut
donc pas servir à arroser une machine sur Internet. Les icônes ne sont
cherchées que chez LaMetric, sans redirection hors du domaine, avec des
limites de taille et de décompression.

**Ce qui reste vrai, et qu'aucun code ne corrige :** toute machine de ton
réseau peut piloter la dalle. Ne publie jamais le port 8099 sur Internet —
la carte n'en a pas besoin, elle passe par Home Assistant, qui est
authentifié. L'add-on tourne d'ailleurs sans privilège particulier : pas
d'accès au Superviseur, à l'API de Home Assistant ni à Docker.

---

## Quand ça ne marche pas

**Les entités n'apparaissent pas.** Vérifie que l'intégration MQTT est
configurée et que le journal de l'add-on affiche `MQTT connecte`. Les
messages de découverte sont retenus : si tu renommes un panneau, les
anciennes entités restent jusqu'à suppression manuelle.

**La dalle ne s'allume pas.** Vérifie l'IP, puis que *Receive UDP realtime*
est actif dans WLED (Sync Interfaces). Le journal signale les erreurs UDP.

**L'image est décalée ou en miroir.** C'est le `mapping`. Calibre-le avec
`wled-player.js --test corners` puis `--test walk`, et reporte le résultat.

**Ça saccade.** Descends `fps` à 25. Au-delà de 489 LEDs, chaque image est
découpée en plusieurs trames — conforme au protocole, mais le trafic est
multiplié d'autant.

---

## Vérifications effectuées

- Deux panneaux simulés (32×8 et 64×16) pilotés simultanément : 43 images
  reçues en 1,5 s à 30 fps sur chacun.
- **Découpage DNRGB** : le panneau 64×16 (1024 LEDs) produit des trames de
  1444 et 196 octets aux index 0, 480 et 960 — toutes sous la MTU de 1500 et
  sous la limite de 489 LEDs par trame. Un paquet unique aurait été hors
  spécification et fragmenté par IP.
- API HTTP : liste des animations, changement d'animation, de luminosité
  et de message vérifiés sur les deux panneaux.
- **Flash** : panneau sur `matrix`, flash `batsignal` 2 s, retour automatique
  sur `matrix` confirmé.
- Arrêt : une unique trame noire envoyée sur SIGTERM, aucune erreur.

Reste à valider chez toi : la connexion au broker MQTT du Superviseur et
l'apparition des entités, que je ne peux pas tester d'ici.
