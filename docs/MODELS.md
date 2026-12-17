# Cahier des charges — modèle 3D de voiture (GLB)

Le jeu remplace **uniquement la carrosserie** (coque, vitres, feux, habitacle statique) par un modèle fourni. La physique, les roues simulées (pneus sculptés, disques, étriers), les suspensions, le moteur, la boîte et le pont restent ceux du jeu et ne sont pas modifiés.

## 1. Format et poids
| | Attendu | Limite |
|---|---|---|
| Fichier | **GLB** (glTF 2.0 binaire), un seul fichier, textures intégrées | glTF multi-fichiers : à convertir |
| Textures | PNG, JPEG ou WebP, **metallic-roughness** (standard glTF) | pas de KTX2/Basis ; ≤ 2048² idéal, 4096² maximum |
| Compression | non nécessaire ; Draco ou Meshopt acceptés (décodeurs embarqués) | — |
| Poids | **≤ 10 Mo idéal, 25 Mo confortable** | erreur de l'inspecteur au-delà de 40 Mo ; GitHub refuse 100 Mo |
| Triangles | **80 000 – 250 000** | 400 000 maximum (la scène contient déjà ~300 000 triangles de pneus et de mécanique) |

Si un fichier est trop lourd : `npx @gltf-transform/cli optimize in.glb out.glb --compress meshopt --texture-compress webp --texture-size 2048`.

## 2. Échelle, orientation, dimensions
- **Mètres, +Y vers le haut, avant de la voiture vers +Z** (convention glTF), voiture posée sur le sol (pneus à y = 0). L'origine n'a pas d'importance : le jeu recale le modèle.
- Autre convention (centimètres, Z vers le haut, avant en −Y…) : indiquer `units`, `forward`, `up` dans `manifest.json` ; ne pas modifier le fichier.
- Cibles de la physique (le modèle est mis à l'échelle **uniformément** pour que son empattement vaille 2,62 m) :

| Grandeur | Physique actuelle | Plage compatible |
|---|---|---|
| Empattement | 2,62 m | 2,45 – 2,85 m |
| Voie (avant/arrière) | 1,50 / 1,52 m | 1,40 – 1,62 m (au-delà : voir §6) |
| Rayon de roue | 0,317 m | 0,30 – 0,34 m |
| Longueur / largeur / hauteur | 4,45 / 1,80 / 1,30 m | 4,1–4,8 / ≤ 2,0 / 1,15–1,45 m |

## 3. Roues
- Les 4 roues sont des **objets séparés** dont le nom contient `wheel` (ou `tire`, `rim`, `roue`, `pneu`, `jante`) : `Wheel_FL`, `Wheel_FR`, `Wheel_RL`, `Wheel_RR` (F/R avant/arrière, L/R gauche/droite de la voiture).
- Ces roues sont **masquées** et remplacées par les roues simulées : le modèle doit donc avoir des **passages de roue creux** (intérieur de la custode modélisé), pas des roues « collées » dans la caisse. Disques et étriers : dans le nœud de roue, ou nommés `disc`, `rotor`, `caliper`.
- Sont reconnus et **jamais masqués** : `Steering_Wheel` (volant), `WheelArch`/`WheelWell` (passages de roue), `Brake_Light` (feux stop), `Trim`.
- Les noms sont analysés mot par mot (`Trim` n'est pas `rim`).

## 4. Contenu du modèle et ce que le jeu en fait
| Élément | Dans le modèle | Traitement |
|---|---|---|
| Carrosserie | nœud `Body`, matériau de peinture nommé `*paint*` / `*body*`, **sans texture** | repeint avec le vernis du jeu, **couleur d'origine conservée** (changeable : `paintColor`) |
| Vitres | matériau nommé `*glass*` / `*window*`, transparent | remplacé par le verre du jeu |
| Feux | matériaux de feux (émissifs si possible) | conservés |
| Habitacle | planche de bord, sièges, volant, portes, ciel de pavillon, console | visible en vue intérieure ; remplace l'habitacle du jeu |
| Volant | nœud `Steering_Wheel` | **animé** : tourne avec la direction autour de son axe réel |
| Pédales / levier / combiné | présents mais statiques | ceux du jeu sont masqués ; `keepControls` ou `cluster` dans le manifeste pour afficher le combiné vivant |
| Yeux du conducteur | nœud vide `driver_eye` (facultatif) | sinon position par défaut, réglable (`eye`) |
| Mécanique | rien (moteur, boîte, transmission, suspensions, freins, échappement du jeu restent) | visibles avec la touche X |
| Éclairage cuit | **interdit** dans les textures (ombres/AO peintes) | — |

Conservés tels quels : les 4 caméras (poursuite, intérieur, orbite, libre), le sol quadrillé, le ciel, les ombres, le HUD, les vues carrosserie / fantôme / mécanique.

## 5. Licence et crédit (obligatoire)
- Seules licences acceptées dans un dépôt public : **CC0**, **CC BY 4.0** (crédit obligatoire), MIT/Apache pour les assets. Refusées : CC BY-NC, CC BY-ND, « usage personnel », licences d'éditeur qui interdisent la redistribution du fichier (TurboSquid, CGTrader standard, Sketchfab « Standard »).
- Déposer `CREDITS.md` à côté du modèle (titre, auteur, URL de la page, licence, date de téléchargement). Le crédit est **affiché en permanence dans le jeu** (bas de l'écran) à partir de `manifest.json` → `credit`, avec la mention « modifié » (recalé, repeint, roues remplacées).
- Garder le champ `asset.copyright` du fichier d'origine.

## 6. Voie différente de la physique
Si l'inspecteur annonce une voie du modèle éloignée de 1,51 m :
1. **≤ 6 cm d'écart** : rien à faire.
2. **6 – 20 cm** : `"trackFit": "squash"` écrase le modèle latéralement pour caler les passages de roue sur les roues (déformation visible au-delà de 12 %) ; **ou**, avec accord explicite, élargir la voie physique dans `src/vehicles/sportCoupe.ts` (`trackHalf`, deux nombres ; plus de grip latéral, moins de transfert de charge).
3. **> 20 cm** : choisir un autre modèle.

## 7. Contrôler un fichier avant de le déposer
```bash
npm ci
npm run inspect-glb -- chemin/vers/voiture.glb          # unités devinées
npm run inspect-glb -- chemin/vers/voiture.glb 0.01     # forcer les unités (cm)
```
L'outil affiche triangles, dimensions, empattement, voie, rayon de roue, textures, extensions, licence et les erreurs bloquantes. Il ne juge pas la beauté : regarder le modèle (vue arrière, trois-quarts, intérieur) dans un visualiseur avant de le proposer. Aucun test visuel n'est automatisé.

## 8. Dépôt
```
public/models/car/car.glb            modèle retenu (publié avec le jeu)
public/models/car/manifest.json      réglages (copier manifest.example.json)
public/models/car/CREDITS.md         source et licence
assets/candidates/<nom>.glb          candidats de repli (non publiés)
```
Sans `manifest.json`, le jeu garde la carrosserie procédurale. Réglage fin à chaud (console du navigateur) :
`driftlab.model.pivot.position.x += 0.02` puis `driftlab.adjustments()` donne les valeurs `offset` / `scaleMul` à reporter dans le manifeste.

## 9. Réglages avancés du manifeste (modèle réel : Widebody Drift Coupe)
| Champ | Rôle |
|---|---|
| `hideMaterials` | noms exacts de matériaux dont les pièces sont masquées : la mécanique dessinée dans le modèle (ressorts, amortisseurs, étriers, bras, boulons) fait doublon avec la mécanique simulée. Pour le Widebody : `Spring, Damper, Pad, Caliper_Yellow, Steel, Bolt, Cast, Chassis`. |
| `materialOverrides` | remplace un matériau du modèle par un matériau du jeu (`carbon`, `paint`, `chrome`, `trim`). Pour le Widebody : `Carbon` → carbone vernis (aileron). |
| `trackFit` | `uniform` (défaut) ; `squash` écrase latéralement. Le Widebody utilise `uniform` : la physique a été calée sur sa voie (voir TECHNICAL_ARCHITECTURE.md §10). |
| `hideTokens`, `wheelTokens` | noms de nœuds à masquer en plus (volant du modèle, etc.). |

En vue normale la mécanique du jeu (moteur, boîte, arbre, pont, échappement, traverses) est masquée sous le modèle ; elle réapparaît dans les vues fantôme, sans carrosserie et mécanique (touche X). Les roues, freins et suspensions restent visibles par les passages de roue.
