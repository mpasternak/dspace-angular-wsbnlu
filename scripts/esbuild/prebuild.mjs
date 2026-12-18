// Prebuild step replacing what the webpack config did before compilation:
//  * json5 -> json conversion of src/assets/**/*.json5 (CopyWebpackPlugin transform),
//    with an md5 suffix in production, into .esbuild-gen/assets (copied by the `assets` option)
//  * process.env.languageHashes / process.env.themeLanguages (EnvironmentPlugin), written into
//    the `define` option of angular.json
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import JSON5 from 'json5';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const prod = process.env.NODE_ENV === 'production';
const md5 = (p) => createHash('md5').update(readFileSync(p)).digest('hex');

const srcAssets = join(root, 'src', 'assets');
const gen = join(root, '.esbuild-gen', 'assets');
rmSync(join(root, '.esbuild-gen'), { recursive: true, force: true });

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

for (const file of walk(srcAssets).filter((f) => f.endsWith('.json5'))) {
  const rel = relative(srcAssets, file).slice(0, -'.json5'.length);
  const out = join(gen, `${rel}${prod ? `.${md5(file)}` : ''}.json`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(JSON5.parse(readFileSync(file, 'utf8'))));
}

const i18n = join(srcAssets, 'i18n');
const languageHashes = Object.fromEntries(
  readdirSync(i18n).filter((f) => f.endsWith('.json5')).map((f) => [f, md5(join(i18n, f))]),
);

const themesPath = join(root, 'src', 'themes');
const themeLanguages = {};
for (const theme of readdirSync(themesPath)) {
  const dir = join(themesPath, theme, 'assets', 'i18n');
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    continue;
  }
  const langs = readdirSync(dir).filter((f) => f.endsWith('.json5')).map((f) => f.slice(0, -6));
  if (langs.length > 0) {
    themeLanguages[theme] = langs;
  }
}

const angularJsonPath = join(root, 'angular.json');
const angularJson = JSON.parse(readFileSync(angularJsonPath, 'utf8'));
const opts = angularJson.projects['dspace-angular'].architect.build.options;
opts.define = {
  'process.env.languageHashes': JSON.stringify(languageHashes),
  'process.env.themeLanguages': JSON.stringify(themeLanguages),
};
writeFileSync(angularJsonPath, JSON.stringify(angularJson, null, 2) + '\n');
console.log(`prebuild: ${Object.keys(languageHashes).length} languages, themes with i18n: ${JSON.stringify(themeLanguages)}`);
