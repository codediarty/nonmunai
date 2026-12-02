// 검색 색인 보강(2026-12-02, 구글 '크롤링됨 - 현재 색인이 생성되지 않음' 47개 대응):
// 가이드 끝 참고 문헌과 구조화 데이터 citation, 홈에서 모든 가이드로 가는 링크, 가이드 작성 원칙(#editorial), 얇던 도구·윤리 페이지 본문
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createTemplates } from '../../src/templates/layout.mjs';
import { refHtml, refPlain } from '../../src/templates/parts.mjs';
import { loadGuides } from '../guides.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const tests = [];
const t = (name, fn) => tests.push({ name, fn });

const site = JSON.parse(fs.readFileSync(path.join(root, 'site.config.json'), 'utf8'));
const T = createTemplates({ site, root, assetVersion: 'test' });
const guides = loadGuides(root);
const ctx = { site, T, root, assetVersion: 'test', guides };
const pages = [];
for (const m of ['home', 'guides', 'tools', 'info']) pages.push(...(await (await import(pathToFileURL(path.join(root, 'src/content/pages', `${m}.mjs`)).href)).default(ctx)));
const page = (p) => pages.find((x) => x.path === p);
const text = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const DOI = /https:\/\/doi\.org\/[^\s<"]+/g;

t('참고 문헌 줄: G*Power의 별표는 그대로, *p*-values와 학술지명은 기울임, 한글 주소는 href만 인코딩', () => {
  const faul = 'Faul, F. (2007). G*Power 3: A flexible program. *Behavior Research Methods, 39*(2), 175–191. https://doi.org/10.3758/BF03193146';
  assert.match(refHtml(faul), /G\*Power 3/);
  assert.match(refHtml(faul), /<i>Behavior Research Methods, 39<\/i>\(2\)/);
  assert.equal(refPlain(faul).includes('*Behavior'), false);
  assert.match(refHtml('The ASA statement on *p*-values: Context. *The American Statistician, 70*(2), 129–133.'), /on <i>p<\/i>-values/);
  const ko = refHtml('교육부. (2023). *연구윤리 확보를 위한 지침* (교육부훈령 제449호). https://www.law.go.kr/행정규칙/연구윤리확보를위한지침');
  assert.match(ko, /<i>연구윤리 확보를 위한 지침<\/i>/);
  assert.match(ko, /href="https:\/\/www\.law\.go\.kr\/%ED%96%89/);
  assert.match(ko, />https:\/\/www\.law\.go\.kr\/행정규칙\//);
});

t('가이드 23편: 참고 문헌 목록·목차 링크·Article citation이 머리말 refs와 같다', () => {
  const withRefs = guides.filter((g) => Array.isArray(g.refs) && g.refs.length);
  assert.ok(withRefs.length >= 23, `참고 문헌 있는 가이드 ${withRefs.length}편`);
  for (const g of withRefs) {
    const p = page(`/guide/${g.slug}/`);
    assert.ok(p, g.slug);
    assert.match(p.body, /<section class="g-refs" aria-labelledby="g-refs"><h2 id="g-refs">참고 문헌<\/h2>/, g.slug);
    assert.equal((p.body.match(/<ol class="g-refs-list">([\s\S]*?)<\/ol>/)[1].match(/<li>/g) || []).length, g.refs.length, g.slug);
    assert.match(p.body, /<a href="#g-refs">참고 문헌<\/a>/, `${g.slug} 목차`);
    const art = p.schema.find((s) => s['@type'] === 'Article');
    assert.deepEqual(art.citation, g.refs.map(refPlain), `${g.slug} citation`);
    assert.equal(g.updated, '2026-12-02', `${g.slug} 수정일`);
    assert.equal(art.dateModified, '2026-12-02T09:00:00+09:00');
    assert.equal(new Set(g.refs).size, g.refs.length, `${g.slug} 중복 문헌`);
  }
});

t('참고 문헌: 한글 문헌이 먼저, DOI는 https://doi.org/10.… 형식, 줄표(—) 없음', () => {
  const all = [...guides.flatMap((g) => g.refs || []), ...pages.flatMap((p) => (p.body.match(/<ol class="g-refs-list">[\s\S]*?<\/ol>/g) || []))];
  for (const r of all) {
    assert.equal(/—/.test(r), false, `줄표: ${r.slice(0, 60)}`);
    for (const d of r.match(DOI) || []) assert.match(d, /^https:\/\/doi\.org\/10\.\d{4,9}\/[^\s<"]+$/);
    assert.equal(/doi:\s|DOI:\s/.test(r), false, 'DOI 머리말');
  }
  for (const g of guides.filter((x) => x.refs)) {
    const ko = g.refs.map((r) => /^[가-힣]/.test(r));
    assert.equal(ko.indexOf(false) === -1 || ko.lastIndexOf(true) < ko.indexOf(false), true, `${g.slug}: 한글 문헌을 먼저`);
  }
});

t('가이드 머리의 작성자는 소개 페이지의 가이드 작성 원칙(#editorial)으로 연결', () => {
  const p = page('/guide/cronbach-alpha/');
  assert.match(p.body, /<a class="g-by" href="[^"]*\/about\/#editorial">논문AI 연구진<\/a>/);
  const about = page('/about/');
  assert.match(about.body, /<section class="sec sec-alt" id="editorial"/);
  assert.match(about.body, /참고 문헌/);
  assert.match(about.body, new RegExp(site.brand.email.replace(/\./g, '\\.')));
});

t('홈: 모든 가이드로 바로 가는 링크(세 묶음 + 가이드 더 보기)', () => {
  const home = page('/');
  for (const g of guides) assert.ok(home.body.includes(`href="${T.u(`/guide/${g.slug}/`)}"`), `홈에 ${g.slug} 링크 없음`);
  assert.match(home.body, /<div class="gd3-more"><p class="gd3-t">가이드 더 보기<\/p>/);
});

t('얇던 페이지 본문 보강: 표본 수 계산기·참고문헌 생성기·연구윤리', () => {
  const ss = page('/tools/sample-size/');
  assert.ok(text(ss.body).length > 2000, `표본 수 계산기 ${text(ss.body).length}자`);
  for (const s of ['분석 방법별 최소 표본 수 기준표', '55·68·77·85·92명', '집단당 64명', '385명', '92명에 탈락률 15%를 반영하면 109명']) assert.ok(ss.body.includes(s), s);
  assert.equal(Math.ceil(92 / (1 - 0.15)), 109);
  assert.match(ss.body, /id="ss-refs"/);
  const rf = page('/tools/references/');
  assert.ok(text(rf.body).length > 1500, `참고문헌 생성기 ${text(rf.body).length}자`);
  assert.match(rf.body, /자료 유형별 APA 7판 형식/);
  assert.match(rf.body, /id="ref-refs"/);
  const et = page('/ethics/');
  assert.ok(text(et.body).length > 1200, `연구윤리 ${text(et.body).length}자`);
  assert.match(et.body, /이 원칙이 따르는 지침/);
  assert.match(et.body, /교육부훈령 제449호/);
});
