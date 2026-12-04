/**
 * Gera os ícones PNG da extensão (16/32/48/128) a partir de um SVG, usando o
 * Chromium do Playwright. Uso: node scripts/build-icons.js
 */
'use strict';

const path = require('path');
const { chromium } = require('playwright');

const SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#4f8ff7"/>
      <stop offset="1" stop-color="#1a56c4"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="120" height="120" rx="28" fill="url(#g)"/>
  <path d="M30 28h68a10 10 0 0 1 10 10v40a10 10 0 0 1-10 10H58l-20 16V88h-8a10 10 0 0 1-10-10V38a10 10 0 0 1 10-10z" fill="#fff"/>
  <rect x="39" y="49" width="8" height="18" rx="4" fill="#1a56c4"/>
  <rect x="53" y="40" width="8" height="36" rx="4" fill="#1a56c4"/>
  <rect x="67" y="45" width="8" height="26" rx="4" fill="#1a56c4"/>
  <rect x="81" y="51" width="8" height="14" rx="4" fill="#1a56c4"/>
  <path d="M100 82l4.4 9 9.9 1.4-7.2 7 1.7 9.8-8.8-4.6-8.8 4.6 1.7-9.8-7.2-7 9.9-1.4z" fill="#fbbc04" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>
</svg>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const size of [16, 32, 48, 128]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">` +
        `<img src="data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}" ` +
        `width="${size}" height="${size}" style="display:block"></body></html>`
    );
    const out = path.join(__dirname, '..', 'icons', `icon${size}.png`);
    await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    console.log('gerado', out);
  }
  await browser.close();
})();
