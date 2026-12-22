// Builds ../docs/demo/index.html: the real widget with sample data, in one file that opens with a double-click.
// Optional: node scripts/build-demo.mjs <wallpaper.jpg> <output.html>
import { build } from 'vite';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const [wallpaper = 'dev/wallpaper.jpg', target = '../docs/demo/index.html'] = process.argv.slice(2);
const photo = 'data:image/jpeg;base64,' + readFileSync(wallpaper).toString('base64');

const { output } = await build({
  logLevel: 'warn',
  build: { write: false, assetsInlineLimit: 1e8, modulePreload: false, rollupOptions: { output: { codeSplitting: false } } },
});
const css = output.filter(o => o.fileName.endsWith('.css')).map(o => o.source).join('\n');
const js = output.filter(o => o.type === 'chunk').map(o => o.code).join('\n').replaceAll('/dev/wallpaper.jpg', photo).replaceAll('</script', '<\\/script');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="author" content="Umair Khan">
<title>Pulse demo</title>
<style>${css}</style>
</head>
<body>
<div id="app"></div>
<script type="module">${js}</script>
</body>
</html>
`);
console.log(target + ' written');
