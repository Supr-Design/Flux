import { copyFile, readFile, writeFile } from 'node:fs/promises';

// Vite writes a clean browser distribution here before this step.
const output = new URL('../dist/npm/', import.meta.url);
const root = new URL('../', import.meta.url);
for (const [source, dest] of [
  ['distribution/npm/manifest.json', 'package.json'],
  ['distribution/npm/README.md', 'README.md'],
  ['LICENSE', 'LICENSE'],
  ['packages/ui-default/src/styles/player.css', 'styles.css']
]) {
  await copyFile(new URL(source, root), new URL(dest, output));
}

// Keep the declarations aligned with the browser entry while resolving workspace
// imports inside the standalone package, including under NodeNext resolution.
for (const [source, dest] of [
  ['core/dist/src/types', 'types'],
  ['player/dist/src/playback', 'playback'],
  ['player/dist/src/createPlayer', 'createPlayer'],
  ['player/dist/src/autoInit', 'autoInit'],
  ['player/dist/src/browser', 'index']
]) {
  const declaration = await readFile(new URL('packages/' + source + '.d.ts', root), 'utf8');
  let content = declaration
    .replace(/(['"])@flux\/core\1/g, "'./types.js'")
    .replace(/(['"])\.\/(createPlayer|autoInit)\1/g, "'./$2.js'")
    .replace(/^\/\/# sourceMappingURL=.*$/m, '').trimEnd();
  if (dest === 'index') {
    content += "\nexport type * from './types.js';\nexport type { FluxAutoInitOptions } from './autoInit.js';";
  }
  await writeFile(new URL(dest + '.d.ts', output), content + '\n');
}
