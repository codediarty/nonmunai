// 검색 결과용 파비콘: favicon.ico(16·32·48) + 48의 배수 PNG(48·96·192)
// 구글 검색은 SVG 파비콘을 쓰지 않고(지원 형식: BMP·GIF·ICO·PNG·JPEG·PPM·TIFF) 48×48보다 큰 정사각 아이콘을 권한다.
// 네이버·다음·빙과 옛 브라우저는 사이트 맨 위 /favicon.ico를 먼저 찾는다.
// 사용: node tools/favicons.mjs   (tools/og.mjs 끝에서도 불린다) → src/assets/favicon.ico, favicon-48.png, favicon-96.png, favicon-192.png
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FAVICON_SVG } from '../src/templates/brand.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

export const ICO_SIZES = [16, 32, 48];
export const PNG_SIZES = [48, 96, 192];

// ICO: 크기마다 32비트 BMP(BGRA, 아래 줄부터) + 1비트 투명 마스크. 옛 윈도·검색 로봇까지 읽는 가장 무난한 방식
export function icoFromRgba(entries) {
  const head = Buffer.alloc(6 + 16 * entries.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(entries.length, 4);
  const blobs = entries.map(({ size, rgba }) => {
    const andRow = Math.ceil(size / 32) * 4;
    const info = Buffer.alloc(40);
    info.writeUInt32LE(40, 0);
    info.writeInt32LE(size, 4);
    info.writeInt32LE(size * 2, 8);
    info.writeUInt16LE(1, 12);
    info.writeUInt16LE(32, 14);
    info.writeUInt32LE(0, 16);
    info.writeUInt32LE(size * size * 4 + andRow * size, 20);
    const xor = Buffer.alloc(size * size * 4);
    const and = Buffer.alloc(andRow * size);
    for (let y = 0; y < size; y++) {
      const dy = size - 1 - y;
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const o = (dy * size + x) * 4;
        xor[o] = rgba[i + 2];
        xor[o + 1] = rgba[i + 1];
        xor[o + 2] = rgba[i];
        xor[o + 3] = rgba[i + 3];
        if (rgba[i + 3] < 128) and[dy * andRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    return Buffer.concat([info, xor, and]);
  });
  let offset = head.length;
  entries.forEach(({ size }, k) => {
    const e = 6 + 16 * k;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt8(0, e + 2);
    head.writeUInt8(0, e + 3);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(blobs[k].length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += blobs[k].length;
  });
  return Buffer.concat([head, ...blobs]);
}

export async function makeFavicons(outDir = path.join(root, 'src/assets')) {
  let playwright;
  try { playwright = require('playwright'); } catch { playwright = require(path.join(execSync('npm root -g').toString().trim(), 'playwright')); }
  const browser = await playwright.chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const sized = (s) => FAVICON_SVG.replace('<svg ', `<svg width="${s}" height="${s}" `);
  fs.mkdirSync(outDir, { recursive: true });
  // PNG: favicon-32.png·앱 아이콘(tools/og.mjs)과 같은 방식(투명 바탕 스크린숏)으로, 크기마다 SVG를 그 크기로 다시 그린다
  for (const s of PNG_SIZES) {
    await page.setViewportSize({ width: s, height: s });
    await page.setContent(`<html><body style="margin:0;background:transparent">${sized(s)}</body></html>`);
    await page.screenshot({ path: path.join(outDir, `favicon-${s}.png`), omitBackground: true });
  }
  // ICO: 캔버스에 같은 SVG를 크기별로 그려 픽셀(RGBA)을 받아 묶는다(작은 크기에서도 선이 뭉개지지 않게)
  const rgba = await page.evaluate(async (svgs) => {
    const out = [];
    for (const [s, svg] of svgs) {
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await img.decode();
      const c = document.createElement('canvas');
      c.width = s;
      c.height = s;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0, s, s);
      out.push({ size: s, rgba: Array.from(g.getImageData(0, 0, s, s).data) });
    }
    return out;
  }, ICO_SIZES.map((s) => [s, sized(s)]));
  await browser.close();
  fs.writeFileSync(path.join(outDir, 'favicon.ico'), icoFromRgba(rgba));
  // 용량 줄이기: 화질 손실 없이 다시 압축(파이썬 PIL이 있으면). 192px 38KB → 약 11KB. 256색으로 줄이면 그라데이션에 계단이 생겨 쓰지 않는다
  try {
    const files = PNG_SIZES.map((s) => path.join(outDir, `favicon-${s}.png`));
    execSync(`python3 -c "import sys;from PIL import Image\nfor f in sys.argv[1:]:\n  Image.open(f).save(f,optimize=True)" ${files.map((f) => JSON.stringify(f)).join(' ')}`);
  } catch { /* PIL 없음: 원본 유지 */ }
  return { ico: ICO_SIZES, png: PNG_SIZES };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const r = await makeFavicons();
  console.log(`favicon.ico(${r.ico.join('·')}), favicon-${r.png.join('/')}.png → src/assets`);
}
