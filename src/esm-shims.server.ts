// Benchmark prototype: some bundled CommonJS dependencies of server.ts (e.g. pem) read the
// CommonJS globals __dirname/__filename, which do not exist in the ESM bundle the
// application builder emits. Must be the first import of server.ts.
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const g = globalThis as Record<string, any>;
g.__filename ??= fileURLToPath(import.meta.url);
g.__dirname ??= dirname(g.__filename as string);

// Lazy chunks are loaded with native import(), which Zone.js does not track:
// Angular could finish a server-side render while one is still loading and
// leave that part of the page empty. scripts/esbuild/zone-imports.mjs wraps every
// import("./chunk-*.mjs") of the build in this function, which keeps a
// Zone.js macrotask pending until the module is there and hands the result on
// through a zone-aware promise (so the code waiting for it runs before Angular
// can count the page as stable).
g.__dspaceZoneImport ??= <T>(loading: Promise<T>): Promise<T> => {
  const Zone = g.Zone;
  if (!Zone) {
    return loading;
  }
  let finish: () => void = () => undefined;
  Zone.current.scheduleMacroTask(
    'dspace.dynamicImport',
    () => undefined,
    undefined,
    (t: { invoke: () => void }) => {
      finish = () => t.invoke();
    },
    () => undefined,
  );
  // The global Promise is Zone.js's own at this point (zone.js/node is loaded).
  return new Promise<T>((resolve, reject) => {
    loading.then(
      (module) => {
        resolve(module);
        finish();
      },
      (error) => {
        reject(error);
        finish();
      },
    );
  });
};
