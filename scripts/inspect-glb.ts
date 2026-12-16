import { readFileSync } from 'node:fs';
import { inspectGlb } from '../src/tools/glb';

const file = process.argv[2];
if (!file) {
  console.error('usage : npm run inspect-glb -- chemin/vers/voiture.glb [unités-vers-mètres, ex. 0.01]');
  process.exit(2);
}
const units = process.argv[3] ? Number(process.argv[3]) : undefined;
const r = inspectGlb(new Uint8Array(readFileSync(file)), { units });
const f = (n: number, d = 2): string => n.toFixed(d);
console.log(`\nFichier        ${file}  (${f(r.sizeMB, 1)} Mo)`);
console.log(`Générateur     ${r.generator || '?'}`);
console.log(`Triangles      ${r.triangles.toLocaleString('fr-FR')}   maillages ${r.meshCount}   nœuds ${r.nodeCount}`);
console.log(`Dimensions     L ${f(r.guess.lengthM)} m × l ${f(r.guess.widthM)} m × h ${f(r.guess.heightM)} m   (avant probable : axe ${r.guess.forwardAxis}, unités ×${r.guess.units})`);
console.log(`Roues          ${r.wheels.found ? `4 roues trouvées — empattement ${f(r.wheels.wheelbaseM!)} m, voie ${f(r.wheels.trackM!)} m, rayon ${f(r.wheels.radiusM!, 3)} m` : `NON identifiées (${r.wheels.count} candidates)`}`);
if (r.wheels.names.length) console.log(`               noms vus : ${r.wheels.names.join(', ')}`);
console.log(`Textures       ${r.images.length ? r.images.map((i) => `${i.width}×${i.height} ${i.mime.replace('image/', '')}`).join(', ') : 'aucune'}`);
console.log(`Matériaux      ${r.materials.map((m) => m.name || '(sans nom)').join(', ') || 'aucun'}`);
console.log(`Licence        ${r.license || r.copyright || 'absente du fichier'}`);
console.log(`Extensions     ${r.extensionsUsed.join(', ') || 'aucune'}`);
for (const w of r.warnings) console.log(`  ⚠ ${w}`);
for (const e of r.errors) console.log(`  ✖ ${e}`);
console.log(r.ok ? '\n→ Aucun blocage technique. (Le rendu et la beauté restent à juger à l\'œil.)\n' : '\n→ À corriger avant dépôt.\n');
process.exit(r.ok ? 0 : 1);
