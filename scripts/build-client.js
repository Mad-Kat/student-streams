const esbuild = require('esbuild');
const path = require('path');
const fs = require('fs');

const outFile = path.join(__dirname, '..', 'public', 'js', 'mediasoup-client-bundle.js');

console.log('Bundling mediasoup-client for browser...');

// Create a tiny entry that exposes mediasoup-client on window
const entryContent = `window.mediasoupClient = require('mediasoup-client');`;
const entryFile = path.join(__dirname, '_entry.js');
fs.writeFileSync(entryFile, entryContent);

esbuild.build({
  entryPoints: [entryFile],
  bundle: true,
  outfile: outFile,
  platform: 'browser',
  format: 'iife',
  target: ['es2020'],
  minify: false,
}).then(() => {
  fs.unlinkSync(entryFile);
  const size = (fs.statSync(outFile).size / 1024).toFixed(0);
  console.log(`Done! ${outFile} (${size} KB)`);
}).catch((err) => {
  if (fs.existsSync(entryFile)) fs.unlinkSync(entryFile);
  console.error('Bundle error:', err);
  process.exit(1);
});
