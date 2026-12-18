# DriftLab

Simulateur automobile physique dans le navigateur : moteur thermique à l'angle vilebrequin, embrayage, boîte, différentiel, suspensions à double triangle, pneus à glissement combiné. Gratuit, open source (MIT).

## Lancer

```bash
npm ci
npm run dev        # http://localhost:5173
npm run typecheck  # TypeScript strict
npm test           # tests de formules et de géométrie (aucune partie lancée)
npm run build      # production dans dist/
```

## Contrôles

| Action | Touches |
|---|---|
| Accélérer / freiner / tourner | Z Q S D ou W A S D ou flèches |
| Frein à main | Espace |
| Contact / démarreur | I |
| Réinitialiser la voiture | R |
| Automatique ⇄ manuel | T |
| Manuel : embrayage | Maj (maintenir) |
| Manuel : rapport | E / F (suivant / précédent) ou 1–6, N point mort, V marche arrière |
| Direction assistée au clavier | H |
| ABS marche / arrêt | B |
| Faire le plein (maintenir, à l'arrêt, moteur coupé) | P |
| Essais : percer le réservoir / étincelle / explosion forcée | L / O / Retour arrière |
| Répartition de freinage avant/arrière | `]` / `[` (ou pavé `+` / `-`) |
| Caméra | C (poursuite, intérieur, inspection, libre) |
| Carrosserie → fantôme → mécanique | X |
| Télémétrie / aide | G / K |

Caméra libre : clic droit maintenu + ZQSD/WASD, E/F monter-descendre, Maj accélère.

## Déployer sur GitHub Pages
1. Créer un dépôt et pousser ce projet sur `main`.
2. Réglages → Pages → Source : **GitHub Actions**.
3. Chaque push construit et publie (`.github/workflows/deploy.yml`).

## Modèle 3D de voiture
La carrosserie peut être remplacée par un modèle GLB (cahier des charges : `docs/MODELS.md`). `npm run inspect-glb -- fichier.glb` contrôle un fichier avant dépôt.

Voir `PROJECT_STATUS.md`, `ROADMAP.md`, `TECHNICAL_ARCHITECTURE.md`, `CREDITS.md`.
