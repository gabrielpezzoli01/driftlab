# Architecture technique — DriftLab

Simulateur automobile physique dans le navigateur. Rendu **Three.js**, collisions rigides **Rapier** (WASM), tout le reste de la dynamique du véhicule est du code maison (`src/sim`). Technologies 100 % gratuites (MIT / Apache-2.0), aucun service payant.

## 1. Choix techniques et raisons

| Besoin | Choix | Pourquoi |
|---|---|---|
| Rendu 3D | Three.js | Standard WebGL, matériaux PBR, ombres, tout en local, gratuit |
| Collisions / corps rigide | Rapier (`rapier3d-compat`) | Solveur robuste, WASM embarqué (aucun fichier à héberger), CCD, déterministe |
| Dynamique du véhicule | Code maison TypeScript | Un moteur de « raycast vehicle » générique ne simule ni vilebrequin, ni embrayage, ni différentiel : ils sont écrits ici |
| Build / déploiement | Vite + GitHub Actions + GitHub Pages | Gratuit, `base: './'` : fonctionne sous n'importe quel nom de dépôt |
| Vérification | TypeScript strict + Vitest | Vérifications statiques et cohérence des formules sans lancer de partie |

**Pas de BeamNG-like soft-body pour l'instant.** Le châssis est un corps rigide Rapier. L'architecture est prévue pour accueillir un solveur de poutres (voir §7), mais rien n'est prétendu : il n'y a aucune déformation implémentée.

## 2. Arborescence

```
src/
  sim/                 simulation (aucune dépendance au rendu)
    math.ts            clamp, interpolation de tables, constantes
    engine.ts          moteur thermique à l'angle vilebrequin
    drivetrain.ts      embrayage, boîte, solveur embrayage→boîte→pont→différentiel→roues
    autoTransmission.ts  conduite assistée (commande seulement, la physique reste la même)
    suspensionGeometry.ts  quadrilatère articulé à double triangle + table de course
    tire.ts            modèle de pneu (glissement combiné normalisé)
    corner.ts          un coin : suspension, masse non suspendue, pneu, frein, roue
    vehicle.ts         assemblage, direction, freins, aéro, impulsions sur le châssis
    world.ts           monde Rapier : sol, obstacles, lancers de rayon
  vehicles/
    types.ts           description de données d'un véhicule
    sportCoupe.ts      première voiture (données uniquement)
  render/
    scene.ts materials.ts cameras.ts carView.ts geo.ts
    parts/             wheelParts (pneu, jante, disque, étrier), suspensionParts,
                       powertrainParts (moteur, boîte, pont, échappement), bodyParts (coque, habitacle)
  input/controls.ts    clavier AZERTY/QWERTY avec lissage des pédales
  ui/hud.ts cluster.ts affichage tête haute, combiné d'instruments dessiné en canvas
  main.ts              boucle : pas fixe 240 Hz + interpolation visuelle
tests/                 formules physiques, géométries, assemblage statique
```

Règle de dépendance : `sim` ne connaît ni Three.js (sauf ses types de vecteurs) ni le DOM. Tout véhicule futur est une nouvelle `CarSpec` (données), pas du code.

## 3. Boucle et conventions

- Pas physique fixe **1/240 s** ; la vue est interpolée entre deux pas. Au plus 24 pas par image.
- Ordre d'un pas (`Vehicle.step`) : lecture du châssis → contact/démarreur → pédales/boîte/embrayage → direction → freins → **4 coins** (rayon, pneu, suspension) → aéro → **moteur + chaîne cinématique** (solveur couplé) → réactions de couple sur le châssis → impulsions → `world.step()` (Rapier : gravité, collisions châssis/obstacles).
- Repère châssis : **X avant, Y haut, Z droite**, origine = centre de gravité (sol à y = −0,5 au repos). Angle de braquage positif = virage à gauche. Une roue qui avance tourne autour de −Z.
- Les forces sont appliquées en **impulsions** (F·dt) pour ne dépendre d'aucune sémantique de force persistante de Rapier.

## 4. Moteur (`engine.ts`)

- 4 cylindres en ligne, ordre 1-3-4-2, manetons à 0°/180°. Cinématique bielle-manivelle **exacte** : `drop(θ) = r(1−cosθ) + l − √(l²−r²sin²θ)`.
- Couple de gaz de chaque cylindre = forme de pression (compression/détente polytropiques + dégagement de chaleur de Wiebe) × `dDrop/dθ`. La forme est étalonnée pour que le couple **moyen** sur un cycle égale la courbe de couple indiquée (courbe nette + frottement). Elle fournit les oscillations intra-cycle (ralenti irrégulier).
- Le couple est moyenné sur la fenêtre d'angle balayée pendant le pas (le pas physique ne résout pas une impulsion à 7 000 tr/min). Au-dessus de ~4 000 tr/min les pulsations sont donc filtrées ; en dessous elles sont résolues.
- Couple d'inertie des masses alternatives `−m·ω²·x''·x'` inclus.
- Pertes : frottement `c0 + c1·rpm + c2·rpm²`, pompage (frein moteur papillon fermé), remplissage du collecteur (constante 50 ms).
- Ralenti régulé (PI), limiteur avec hystérésis (coupure d'injection), démarreur (couple décroissant jusqu'à 650 tr/min), **calage** sous 280 tr/min.
- La visualisation lit les mêmes grandeurs : angle de cycle `psi`, position de piston `drop(θ_c)`, angle de bielle `asin(r·sinθ/l)`.

## 5. Chaîne cinématique (`drivetrain.ts`)

Moteur → embrayage → boîte à 3 arbres (primaire/secondaire alignés, contre-arbre) → arbre de transmission → pignon d'attaque/couronne → différentiel → 2 demi-arbres → roues arrière.

- **Rapports issus de nombres de dents entiers** (somme constante = entraxe constant), ex. 1re : 43/12, pont : 43/11.
- **Embrayage** : couple « deadbeat » qui égalise les vitesses en un pas, borné par la capacité (fonction de la course de pédale). Collé quand le couple demandé < capacité, patinage sinon. Inclut l'inertie de chaque côté.
- **Boîte** : un passage de rapport passe par le point mort le temps de la synchro. En manuel, passer un rapport embrayage collé est refusé (craquement). Les rapports ne sont jamais « imposés » : un mauvais rapport donne un patinage/calage réel.
- **Différentiel** : décomposition somme (porte-satellites) / différence, résolue en **implicite 2×2** avec la raideur de glissement des pneus (stable quelle que soit la raideur). Types `open` ou `lsd` (précharge + rampes puissance/décélération).
- Inertie ramenée : `I_d = I_arbre·f² + I_primaire·G²`.
- Réactions sur le châssis : couple d'essieu `−(T_entraînement − T_frein)` par roue et réaction du groupe moteur/boîte `T_embrayage·g` (roulis au couple moteur).

## 6. Roues, pneus, suspensions

- **Suspension** : vrai quadrilatère à double triangle (`suspensionGeometry.ts`). La table `z → pose` est précalculée (rapport de motion, gain de carrossage, variation de voie). Le visuel des triangles/fusée utilise la **même table** que la physique.
- **Coin** (`corner.ts`) : lancer de rayon le long de l'axe haut du châssis → pénétration du pneu → `Fz = k·pen + c·pen'`. Masse non suspendue de 32 kg (1 ddl vertical) : sauts de roue possibles. Ressort + amortisseur à 2 pentes + butées + barre anti-roulis. Les forces perpendiculaires à l'axe de suspension et l'effort de suspension sont appliqués au moyeu ; le couple de report contact→moyeu est ajouté.
- **Pneu** (`tire.ts`) : glissement longitudinal borné `κ = (Rω−vx)/max(|vx|,|Rω|,0.5)`, dérive `tanα`, filtrage par longueur de relaxation (0,35 m), glissement combiné normalisé : la force résultante est portée par le vecteur de glissement, courbe `sin(C·atan(Bσ))` (pic en σ=1, chute à 81 %), sensibilité à la charge. L'ellipse de friction est respectée par construction.
- **Roue** : inertie propre, intégration implicite avec la raideur du pneu (stable à l'arrêt), frein à frottement sec régularisé, thermique de disque (fading, rougeoiement visuel).

## 7. Évolution vers la déformation (non implémentée)

Prévu, non fait : remplacer le châssis rigide par un maillage de nœuds/poutres (ressorts amortis à rupture plastique) intégré dans le même pas de 240 Hz, avec une transition « rigide pour les roues, poutres pour la carrosserie » ; les points de suspension deviendraient des nœuds. Les `Corner` n'ont besoin que d'un état de châssis (position, vitesse de points) : l'interface `ChassisState` est déjà isolée.

## 8. Rendu

- Géométrie **toujours générée par du code paramétrique** (`render/parts`), séparée par pièce et par matériau ; chaque pièce peut être remplacée plus tard par un GLB sans toucher à la simulation.
- Pneu : profil de section balayé avec **sculpture en géométrie réelle** (rainures longitudinales + lamelles en V, 8 mm de profondeur). Inscriptions de flanc en **relief par normal map** (pas en géométrie).
- Jante : fût de révolution, 5 rayons en Y extrudés avec dish, écrous hexagonaux. Frein : disque ventilé percé (80 perçages, 36 ailettes), cloche, étrier 4 pistons.
- Moteur/boîte/pont : vilebrequin à 5 paliers, pistons à segments, bielles, volant moteur à couronne dentée, pignons à dents trapézoïdales **déphasés pour engrener**, satellites et planétaires.
- Textures : PBR procédurales (albédo + normal + ORM) générées au chargement (aucun fichier binaire dans le dépôt).

## 9. Modèle 3D importé (`render/carModel.ts`)
- `loadCarModel` lit `public/models/car/manifest.json` puis le `.glb` (GLTFLoader + Draco + Meshopt). Absent → carrosserie procédurale inchangée.
- `prepareModel` : (1) matrice modèle→châssis (axes avant/haut, unités, lacet) ; (2) détection des 4 roues par nom (mots entiers, exclusions « steer / arch / well ») et regroupement par quadrant ; (3) **échelle uniforme = empattement physique / empattement du modèle**, alignement des essieux avant/arrière, de la hauteur des centres de roue et du centre latéral ; (4) masquage des roues du modèle ; (5) matériaux : verre du jeu, peinture du jeu (couleur d'origine), le reste conservé ; (6) volant : centre et normale par analyse en composantes principales des sommets, animé avec la direction ; (7) avertissements si échelle, voie ou rayon s'écartent de la physique.
- La physique n'est lue que pour la cible (`FitTarget` : empattement, essieux, hauteur de roue, voie) ; rien n'y est écrit.
- `src/tools/glb.ts` : lecteur/inspecteur GLB sans dépendance (Node), utilisé par `npm run inspect-glb` et les tests.
