// Copia supabase/functions/_compartilhado/instancia.ts para dentro de cada robô (o Supabase publica cada um separado).
// Rode depois de mudar o original:  node instalar/copiar-compartilhado.mjs
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'functions');
export const ROBOS = readdirSync(raiz, { withFileTypes: true })
  .filter(d => d.isDirectory() && !d.name.startsWith('_') && existsSync(join(raiz, d.name, 'index.ts')))
  .map(d => d.name).sort();
const original = readFileSync(join(raiz, '_compartilhado', 'instancia.ts'), 'utf8').replace(/\r\n/g, '\n');

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const r of ROBOS) {
    const usa = readFileSync(join(raiz, r, 'index.ts'), 'utf8').includes('./instancia.ts') ||
      (existsSync(join(raiz, r, 'ia.ts')) && readFileSync(join(raiz, r, 'ia.ts'), 'utf8').includes('./instancia.ts'));
    if (!usa) continue;
    writeFileSync(join(raiz, r, 'instancia.ts'), original);
    console.log('copiado para', r);
  }
}
