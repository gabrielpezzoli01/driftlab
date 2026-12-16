# État du projet

_Dernière mise à jour : 15 décembre 2026 — session 2._

## Session 2 — retour des essais (publié sur GitHub Pages)
- **Retour** : physique, moteur, transmission, suspensions **conservés tels quels**. Visuel insuffisant : voiture « bloc » vue de dos, arrière plat, roues à peine visibles, environnement vide.
- **Fait** : pipeline d'intégration d'un modèle GLB (chargeur, recalage sur les essieux physiques, masquage des roues du modèle, repeinture, vitres, volant animé, crédit CC BY affiché, `npm run inspect-glb`, cahier des charges `docs/MODELS.md`). **Aucun fichier de physique modifié.** Sans modèle déposé, le jeu se comporte exactement comme avant.
- **En attente** : le modèle lui-même (candidat n°1 : « Widebody Drift Coupe », CC BY 4.0, vinish.dev) ; mesure réelle de sa voie avant de choisir entre `squash`, voie physique élargie (accord requis) ou autre candidat.
- **Pas encore fait** : environnement (décor, bâtiments, arbres, route), demandé comme second chantier.
- Vérifié : 68 tests (dont recalage et inspecteur sur un GLB jouet généré). **Non vérifié** : rendu réel d'un vrai modèle (je ne vois pas les images), état du modèle une fois dans la scène.

## Ce qui a été **vérifié** (session 1) (par outils, sans lancer de partie)
- `tsc --noEmit` (TypeScript strict) : aucune erreur.
- `vite build` : build de production OK (~5 Mo, dont ~2 Mo de WASM Rapier).
- **50 tests Vitest** (formules, géométrie, assemblage statique) :
  - bielle-manivelle (dérivées, cylindrée ≈ 2,0 L), couple de gaz moyen = courbe de couple, puissance max ≈ 140 kW, ordre d'allumage ;
  - rapports issus des dents, vitesse maxi (aéro) 215–265 km/h, synchros, embrayage ;
  - solveur de chaîne cinématique : embrayage collé → égalité des vitesses, conservation du moment cinétique, différentiel ouvert/autobloquant ;
  - pneu : pic en σ=1, ellipse de friction, sensibilité à la charge, rigidité de dérive plausible ;
  - suspension : longueurs de triangles conservées, rapport de motion 0,55–0,95, carrossage négatif en compression ;
  - géométries : dimensions du pneu/jante/disque, normales orientées vers l'extérieur, carrosserie au gabarit (4,45 × 1,8 × 1,3 m), vitrages, passages de roue ;
  - assemblage : le ressort porte exactement la charge statique de chaque coin, fréquences propres 1,2–1,9 Hz, masse du châssis Rapier, lancer de rayon sur le sol.
- Cranking : le démarreur franchit le point de compression (vérifié par les formules).

## Ce qui n'a **pas** été fait ni vérifié
- **Aucune partie n'a été lancée, aucun rendu n'a été vu, aucun test de conduite n'a été fait** (consigne du projet : les essais sont faits par le propriétaire). Je ne sais donc pas :
  - si la voiture est agréable ou stable à conduire (réglages de ressorts, pneus, embrayage, direction **non étalonnés**) ;
  - à quoi ressemblent la carrosserie, les matériaux, l'éclairage (jamais regardés) ;
  - les performances d'affichage sur votre machine (≈ 300 k triangles de pneus + mécanique).
- Pas de son moteur. Pas de manette. Pas de frein ABS ni de contrôle de traction.

## Fonctionnalités terminées (code écrit et vérifié statiquement)
- Moteur thermique crank-angle, ralenti, limiteur, démarreur, calage.
- Embrayage, boîte 6 rapports + marche arrière, pont, différentiel ouvert/autobloquant, demi-arbres ; mode assisté ou manuel avec craquement des synchros.
- 4 roues individuelles, double triangle, masse non suspendue, barres anti-roulis, freins thermiques, frein à main, direction Ackermann.
- Rendu : pneus sculptés, jantes, disques/étriers, triangles/fusées/ressorts/amortisseurs/biellettes/demi-arbres à cardans, moteur/boîte/pont animés par la physique, carrosserie lofée, habitacle, combiné d'instruments dynamique.
- Sol gris quadrillé (12 km), ciel, ombres, rampes, dos d'âne, mur de caisses.
- 4 caméras (poursuite, intérieur, orbite, libre) ; mode carrosserie ⇄ fantôme ⇄ mécanique seule (touche X).
- Dépôt, CI/CD GitHub Pages préparés.

## Limites connues (honnêtes)
- **Pas de déformation ni de dommages** : châssis rigide.
- Les roues ne collisionnent pas latéralement (rayon vertical uniquement) : un trottoir de côté n'est pas vu par les roues.
- Pas de poussée de carrossage ni d'échauffement de pneu ; pas de couple d'auto-alignement.
- Pulsations de couple moteur filtrées au-dessus de ~4 000 tr/min (pas physique de 240 Hz).
- Marche arrière : non représentée visuellement dans la boîte (physique correcte).
- Pas de barre anti-roulis visible ; arbre de direction simplifié ; pont : couronne droite au lieu d'une couronne hypoïde (rotation et rapport corrects).
- Texte de flanc de pneu = relief par normal map, pas par géométrie.
- Carrosserie : coque paramétrique v0, à remplacer/affiner (voir ROADMAP).

## Problèmes rencontrés
- Rapier n'actualise la masse du corps qu'au premier pas du monde ; corrigé par `recomputeMassPropertiesFromColliders()` à la construction.
- Un test de rayons de jante utilisait le coin de la boîte englobante au lieu du rayon réel : corrigé.
- Géométrie de suspension initiale avec gain de carrossage **positif** en compression (mauvais signe) : détecté par test, corrigé (triangle supérieur horizontal/montant).

## Prochaine tâche exacte
1. Ouvrir le jeu (voir README) et **faire les essais de conduite** : le propriétaire note ce qui ne va pas.
2. En fonction des retours : étalonnage (raideurs, μ pneu, embrayage, assistances clavier), correction des artefacts visuels.
3. Puis Phase suivante de ROADMAP.md : **collisions de roue**, puis **déformation (poutres)**.

## Configuration de reprise
`npm ci && npm run dev` ; contrôles : `npm run typecheck && npm test && npm run build`. Dépôt GitHub : **non connecté** (en attente de la connexion GitHub, voir ci-dessous) — le projet est prêt à être poussé tel quel.
