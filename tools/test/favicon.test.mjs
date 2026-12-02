// 검색 결과 파비콘(2026-12-02, 구글에 지구본이 뜨던 문제): 구글이 읽는 형식(PNG·ICO, 48px 이상)이 머리말 맨 앞에 있고,
// 사이트 맨 위 /favicon.ico가 진짜 ICO(16·32·48)이며, 빌드가 파일을 사이트 맨 위로 복사하는지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTemplates } from '../../src/templates/layout.mjs';
import { icoFromRgba, ICO_SIZES, PNG_SIZES } from '../favicons.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const tests = [];
const t = (name, fn) => tests.push({ name, fn });

const asset = (f) => fs.readFileSync(path.join(root, 'src/assets', f));
const pngSize = (b) => {
  assert.equal(b.toString('latin1', 1, 4), 'PNG', 'PNG 파일이 아님');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};
const icoEntries = (b) => {
  assert.equal(b.readUInt16LE(0), 0);
  assert.equal(b.readUInt16LE(2), 1, 'ICO 종류 값이 아이콘(1)이 아님');
  return Array.from({ length: b.readUInt16LE(4) }, (_, k) => {
    const e = 6 + 16 * k;
    const size = b.readUInt8(e) || 256;
    const len = b.readUInt32LE(e + 8);
    const off = b.readUInt32LE(e + 12);
    assert.ok(off + len <= b.length, `${size}px 조각이 파일 밖을 가리킴`);
    return { size, bits: b.readUInt16LE(e + 6), len, off, dib: b.readUInt32LE(off), w: b.readInt32LE(off + 4), h: b.readInt32LE(off + 8) };
  });
};

t('favicon.ico: 16·32·48px 32비트 아이콘 세 장', () => {
  const es = icoEntries(asset('favicon.ico'));
  assert.deepEqual(es.map((e) => e.size), ICO_SIZES);
  for (const e of es) {
    assert.equal(e.bits, 32);
    assert.equal(e.dib, 40, 'BMP 머리(40바이트)가 아님');
    assert.equal(e.w, e.size);
    assert.equal(e.h, e.size * 2, 'BMP 높이는 그림+마스크로 두 배');
    assert.equal(e.len, 40 + e.size * e.size * 4 + Math.ceil(e.size / 32) * 4 * e.size);
  }
});

t('favicon-48·96·192.png: 정사각, 48의 배수', () => {
  for (const s of PNG_SIZES) {
    assert.equal(s % 48, 0);
    assert.deepEqual(pngSize(asset(`favicon-${s}.png`)), [s, s]);
  }
});

t('icoFromRgba: 아래 줄부터 BGRA, 투명 픽셀만 마스크 1', () => {
  // 2×2: 윗줄 [투명, 빨강 불투명], 아랫줄 [초록 불투명, 파랑 반투명(알파 100)]
  const rgba = [0, 0, 0, 0, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 100];
  const b = icoFromRgba([{ size: 2, rgba }]);
  const [e] = icoEntries(b);
  const px = b.subarray(e.off + 40, e.off + 40 + 16);
  assert.deepEqual([...px.subarray(0, 4)], [0, 255, 0, 255], '첫 줄은 그림의 아랫줄(초록)');
  assert.deepEqual([...px.subarray(4, 8)], [255, 0, 0, 100], '파랑 반투명은 BGRA로');
  assert.deepEqual([...px.subarray(8, 12)], [0, 0, 0, 0], '윗줄 첫 픽셀은 투명');
  assert.deepEqual([...px.subarray(12, 16)], [0, 0, 255, 255], '윗줄 빨강');
  const mask = b.subarray(e.off + 56, e.off + 64);
  assert.equal(mask[0], 0x40, '아랫줄: 두 번째(반투명, 알파 128 미만)만 마스크 1');
  assert.equal(mask[4], 0x80, '윗줄: 첫 번째(투명)만 마스크 1');
});

t('머리말: PNG·ICO 파비콘이 SVG보다 앞, 기존 SVG·32px·apple-touch-icon·manifest는 그대로', () => {
  const site = JSON.parse(fs.readFileSync(path.join(root, 'site.config.json'), 'utf8'));
  const T = createTemplates({ site, root, assetVersion: 'test' });
  const html = T.layout({ path: '/', title: '논문AI', description: '설명', body: '' });
  const head = html.slice(0, html.indexOf('</head>'));
  const icons = [...head.matchAll(/<link rel="(icon|apple-touch-icon|manifest)" href="([^"]+)"/g)].map((m) => m[2].replace(site.basePath || '', ''));
  assert.deepEqual(icons, ['/favicon-96.png', '/favicon-192.png', '/favicon-48.png', '/favicon.ico', '/favicon.svg', '/favicon-32.png', '/apple-touch-icon.png', '/site.webmanifest']);
  assert.match(head, /href="[^"]*\/favicon\.ico" sizes="16x16 32x32 48x48"/);
  assert.doesNotMatch(head, /favicon[^"]*\?v=/, '파비콘 주소에 버전 꼬리표를 붙이면 구글이 새 주소로 여김');
});

t('빌드: 파비콘 파일을 사이트 맨 위로 복사', () => {
  const src = fs.readFileSync(path.join(root, 'tools/build.mjs'), 'utf8');
  for (const f of ['favicon.ico', 'favicon.svg', 'favicon-32.png', ...PNG_SIZES.map((s) => `favicon-${s}.png`)]) {
    assert.ok(src.includes(`'${f}'`), `build.mjs 복사 목록에 ${f} 없음`);
    assert.ok(fs.existsSync(path.join(root, 'src/assets', f)), `src/assets/${f} 없음`);
  }
});
