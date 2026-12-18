// Benchmark prototype: some bundled CommonJS dependencies of server.ts (e.g. pem) read the
// CommonJS globals __dirname/__filename, which do not exist in the ESM bundle the
// application builder emits. Must be the first import of server.ts.
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const g = globalThis as any;
g.__filename ??= fileURLToPath(import.meta.url);
g.__dirname ??= dirname(g.__filename);
