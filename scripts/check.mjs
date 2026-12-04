import { readFile, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
for (const dir of ['src', 'scripts', 'tests']) {
  for (const name of await readdir(new URL(`${dir}/`, root))) {
    if (/\.(m?js)$/.test(name)) execFileSync(process.execPath, ['--check', fileURLToPath(new URL(`${dir}/${name}`, root))], { stdio: 'inherit' });
  }
}
const spec = JSON.parse(await readFile(new URL('docs/openapi.json', root), 'utf8'));
if (spec.openapi !== '3.0.3' || !spec.paths['/reports'] || !spec.components.schemas.Report) throw new Error('Invalid API contract');
for (const [route, methods] of Object.entries(spec.paths)) {
  for (const [method, operation] of Object.entries(methods)) {
    if (!operation.responses || !operation.operationId) throw new Error(`Missing operation contract: ${method} ${route}`);
  }
}
console.log('JavaScript syntax and API contract structure: OK');
