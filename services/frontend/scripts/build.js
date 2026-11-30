'use strict';

/*
 * Tiny build step for the static frontend: copies public/ into dist/ and writes
 * version.json so the running UI can show which image version is deployed.
 */
const fs = require('node:fs');
const path = require('node:path');

function build({ srcDir, outDir, version }) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const files = fs.readdirSync(srcDir).filter((f) => fs.statSync(path.join(srcDir, f)).isFile());
  for (const file of files) {
    fs.copyFileSync(path.join(srcDir, file), path.join(outDir, file));
  }
  const meta = { version, builtAt: new Date().toISOString() };
  fs.writeFileSync(path.join(outDir, 'version.json'), `${JSON.stringify(meta)}\n`);
  return { files: [...files, 'version.json'], meta };
}

/* istanbul ignore if -- CLI entry point, exercised by the Docker build */
if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const { files, meta } = build({
    srcDir: path.join(root, 'public'),
    outDir: path.join(root, 'dist'),
    version: process.env.APP_VERSION || 'dev',
  });
  console.log(`built ${files.length} files, version ${meta.version}`);
}

module.exports = { build };
