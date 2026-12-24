const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const publicDir = path.join(root, 'public');
const distDir = path.join(publicDir, 'dist');

async function main() {
  fs.mkdirSync(distDir, { recursive: true });

  // Clean old hashed chunks in public/dist
  for (const entry of fs.readdirSync(distDir)) {
    fs.unlinkSync(path.join(distDir, entry));
  }

  // Concatenate React Flow CSS + custom CSS cross-platform
  const rfCss = fs.readFileSync(
    path.join(root, 'node_modules', '@xyflow', 'react', 'dist', 'style.css'),
    'utf8'
  );
  const appCss = fs.readFileSync(path.join(root, 'src', 'style.css'), 'utf8');
  fs.writeFileSync(path.join(publicDir, 'app.css'), rfCss + '\n' + appCss, 'utf8');

  // Remove legacy single-file bundle if present
  const legacyJs = path.join(publicDir, 'app.js');
  if (fs.existsSync(legacyJs)) {
    fs.unlinkSync(legacyJs);
  }

  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src', 'app.jsx')],
    bundle: true,
    minify: true,
    splitting: true,
    format: 'esm',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    outdir: distDir,
    metafile: true,
  });

  const outputs = Object.entries(result.metafile.outputs).map(([file, info]) => ({
    file: path.relative(root, file),
    kb: (info.bytes / 1024).toFixed(1) + 'kb',
  }));
  console.log('Built:', outputs.map((o) => `${o.file} (${o.kb})`).join(', '));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

