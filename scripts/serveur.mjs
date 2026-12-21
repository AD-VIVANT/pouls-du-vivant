// Petit serveur pour voir la page sur ce PC : node scripts/serveur.mjs puis http://localhost:8080
// Il ne sert qu'aux essais ; en ligne, l'hébergeur s'en charge.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const racine = fileURLToPath(new URL('../', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.json': 'application/json' };
createServer(async (q, r) => {
  try {
    const chemin = decodeURIComponent(new URL(q.url, 'http://localhost').pathname);
    const fichier = normalize(join(racine, chemin === '/' ? 'index.html' : chemin));
    if (!fichier.startsWith(racine) || fichier.includes(`${sep}.`) || !types[extname(fichier)]) throw new Error('refusé');
    const contenu = await readFile(fichier);
    r.writeHead(200, { 'Content-Type': `${types[extname(fichier)]}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(contenu);
  } catch { r.writeHead(404).end('Introuvable'); }
}).listen(8080, '127.0.0.1', () => console.log('Page visible sur http://localhost:8080'));
