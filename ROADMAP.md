# Feuille de route

## Phase 1 — Architecture ✅
Choix des technologies, structure du dépôt, CI/CD, conventions (TECHNICAL_ARCHITECTURE.md).

## Phase 2–3 — Première voiture + physique ✅ (non étalonnée)
Moteur, embrayage, boîte, pont, différentiel, suspension, pneus, freins, aéro.

## Phase 4–5 — Modélisation et intégration ✅ (visuels jamais vus par le développeur)
Pièces paramétriques séparées, animation par l'état physique réel.

## Phase 6 — Conduite ✅
ZQSD/WASD, Espace, R, C, I, T, H, X, G, K, embrayage/boîte manuels et assistés.

## Phase 7 — Essais (à faire par le propriétaire)
- [ ] Démarrage, ralenti, calage
- [ ] Décollage (assisté et manuel), passages de rapports, craquements
- [ ] Direction, sous-virage / survirage, frein à main, dérapages
- [ ] Freinage, fading, rougeoiement des disques
- [ ] Rampes, dos d'âne, caisses (collisions du châssis)
- [ ] Performances d'affichage

## Phase 8 — Déploiement
- [x] Workflow GitHub Pages écrit
- [ ] Dépôt GitHub connecté et premier déploiement

## Chantier physique réaliste (session 3)
- [x] Étape 1 : défauts visuels, voie et roues calées sur le modèle
- [x] Étape 2 : freinage hydraulique, thermique, ABS, frein à main
- [ ] Étape 3 : carburant, ballottement, fuite, incendie/explosion, ravitaillement
- [ ] Étape 4 : moteur par pression de cylindre, soupapes/arbre à cames visibles
- [ ] Étape 5 : transmission (synchros, embrayage thermique, forçage avec dégâts, différentiel)
- [ ] Étape 6 : pneus (température, usure, pression), châssis, collisions de base

## Visuel (retour de session 2)
- [x] Pipeline d'intégration GLB + cahier des charges (docs/MODELS.md)
- [ ] Modèle retenu intégré et recalé (en attente du fichier)
- [ ] Environnement : décor, route/piste, bâtiments, arbres, barrières (modèles CC0/CC BY ou procédural)
- [ ] Vue arrière / arches : vérification visuelle par le propriétaire

## Après les essais (priorités proposées)
1. **Étalonnage** d'après les retours (raideurs, adhérence, embrayage, assistances).
2. **Son moteur** (synthèse Web Audio pilotée par régime, charge, cylindres).
3. **Collisions de roue** (balayage de forme au lieu d'un rayon) : trottoirs, murs, roues arrachables.
4. **Déformation façon BeamNG** : nœuds/poutres pour la carrosserie, rupture plastique, pièces détachables (voir TECHNICAL_ARCHITECTURE.md §7).
5. **Modèles Blender/GLB** à la place des pièces paramétriques (carrosserie en premier), pipeline de remplacement pièce par pièce.
6. Pneus avancés : carrossage, température, usure, surfaces (herbe, terre, mouillé).
7. Différentiel central / transmission intégrale, autres moteurs (V6, turbo), boîte robotisée.
8. Cartes réelles (heightmap, routes), puis plusieurs véhicules — **seulement quand la première voiture sera jugée suffisante**.
