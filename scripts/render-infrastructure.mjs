// Run node scripts/render-infrastructure.mjs after editing models or adding catalog items.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

const source = await readFile('src/components/HLDArchitectureCanvas.tsx', 'utf8');
const items = [...source.matchAll(/{ type: '(\w+)', label: .*?glowColor: 'rgba\((\d+, \d+, \d+),/g)];
const bundle = await build({ entryPoints: ['scripts/infrastructureModels.ts'], bundle: true, write: false, globalName: 'models' });
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await mkdir('public/infrastructure', { recursive: true });
  for (const [, type, rgb] of items) {
    for (const angle of [1, -1, 0]) {
      const url = await page.evaluate(([type, angle, rgb]) =>
        window.models.infrastructureSprite(type, angle * Math.PI / 6, 'rgb(' + rgb + ')'), [type, angle, rgb]);
      await writeFile('public/infrastructure/' + type + '_' + angle + '.webp', Buffer.from(url.split(',')[1], 'base64'));
    }
  }
  console.log(items.length, 'models rendered');
} finally {
  await browser.close();
}
