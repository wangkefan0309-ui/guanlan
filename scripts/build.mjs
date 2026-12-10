import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';

function formatBannerBlock(header, body) {
  const text = (header ? `${header}\n\n${body.trim()}` : body.trim());
  return '/*!\n' + text.split(/\r?\n/).map(line => ` * ${line.replaceAll('*/', '* /')}`).join('\n') + '\n */';
}

async function collectBundledNotices(metafiles) {
  const blocks = [];
  for (const path of ['LICENSE', 'THIRD_PARTY_NOTICES/AIHOT-MIT.txt']) {
    blocks.push(formatBannerBlock('', await readFile(path, 'utf8')));
  }
  const packages = new Set();
  for (const metafile of metafiles) {
    for (const file of Object.keys(metafile.inputs)) {
      const match = file.replaceAll('\\', '/').match(/(?:^|\/)node_modules\/(@[^/]+\/[^/]+|[^/]+)\//);
      if (match) packages.add(match[1]);
    }
  }
  const licenseCandidates = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'NOTICE', 'NOTICE.txt'];
  for (const pkg of [...packages].sort()) {
    const pkgDir = `node_modules/${pkg}`;
    let pkgVersion = '';
    let pkgLicense = '';
    let pkgAuthor = '';
    try {
      const meta = JSON.parse(await readFile(`${pkgDir}/package.json`, 'utf8'));
      pkgVersion = typeof meta.version === 'string' ? `@${meta.version}` : '';
      pkgLicense = typeof meta.license === 'string' ? meta.license : '';
      pkgAuthor = typeof meta.author === 'string'
        ? meta.author
        : (meta.author && typeof meta.author.name === 'string' ? meta.author.name : '');
    } catch { /* ignore */ }

    const foundFiles = [];
    const seenReal = new Set();
    for (const candidate of licenseCandidates) {
      const full = `${pkgDir}/${candidate}`;
      if (existsSync(full)) {
        const key = candidate.toLowerCase();
        if (!seenReal.has(key)) {
          seenReal.add(key);
          foundFiles.push(full);
        }
      }
    }
    if (foundFiles.length > 0) {
      const contents = [];
      for (const file of foundFiles) contents.push(await readFile(file, 'utf8'));
      blocks.push(formatBannerBlock(`Third-Party Notice: ${pkg}${pkgVersion}`, contents.join('\n\n')));
    } else {
      const fallback = `License: ${pkgLicense || 'See upstream package'}${pkgAuthor ? ` — Author: ${pkgAuthor}` : ''}`;
      blocks.push(formatBannerBlock(`Third-Party Notice: ${pkg}${pkgVersion}`, fallback));
    }
  }
  return blocks.join('\n');
}

// Build the isolated XML worker IIFE so large feeds (>1 MB UTF-8) parse off the UI thread.
const workerBuild = await build({
  stdin: {
    contents: "import { installFeedXmlWorker } from './src/core/direct-xml'; installFeedXmlWorker(self);",
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  metafile: true,
  write: false,
});
const workerSource = workerBuild.outputFiles[0].text;

// First pass without banner to collect exact bundled inputs cleanly
const pluginBuildOptions = {
  entryPoints: ['src/plugin/main.ts'],
  bundle: true,
  outfile: 'main.js',
  format: 'cjs',
  platform: 'node',
  target: 'es2022',
  external: ['obsidian'],
  alias: { turndown: 'turndown/lib/turndown.browser.es.js' },
  define: { __TIDEPOOL_FEED_XML_WORKER__: JSON.stringify(workerSource) },
  metafile: true,
  write: false,
};
const probe = await build(pluginBuildOptions);
const licenseBanner = await collectBundledNotices([probe.metafile, workerBuild.metafile]);
const { metafile, outputFiles } = await build({
  ...pluginBuildOptions,
  banner: { js: licenseBanner },
});

const bundle = metafile.outputs['main.js'];
const inputs = Object.entries(bundle.inputs);
const dependencyBytes = name => inputs
  .filter(([file]) => `/${file.replaceAll('\\', '/')}`.includes(`/node_modules/${name}/`))
  .reduce((total, [, info]) => total + info.bytesInOutput, 0);
const dominoBytes = dependencyBytes('@mixmark-io/domino');
const linkedomBytes = dependencyBytes('linkedom');
if (dominoBytes > 0) throw new Error(`Unexpected Domino code in the plugin bundle (${dominoBytes} B)`);
if (linkedomBytes > 0) throw new Error(`Unexpected LinkeDOM code in the plugin bundle (${linkedomBytes} B)`);
console.log(`main.js: ${bundle.bytes} B (Domino: ${dominoBytes} B, LinkeDOM: ${linkedomBytes} B, XML Worker: ${workerSource.length} B)`);
await writeFile(outputFiles[0].path, outputFiles[0].contents);
await mkdir('dist/plugin', { recursive: true });
for (const name of ['main.js', 'manifest.json', 'styles.css']) await copyFile(name, `dist/plugin/${name}`);
await copyFile('THIRD_PARTY_NOTICES/AIHOT-MIT.txt', 'dist/plugin/AIHOT-MIT.txt');
console.log('Obsidian 插件产物已生成：dist/plugin');
