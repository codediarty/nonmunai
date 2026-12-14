// 아임웹(skkc.co.kr) 결제 상품 자료 만들기: 상품 목록(JSON)·정사각 상품 이미지·상세 설명 HTML·구매 안내 이미지
// 사용: node tools/imweb-products.mjs [출력 폴더]   (docs/ 빌드가 있어야 사이트 글꼴을 씀)
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CATALOG, won, listPriceFor, discountRate, includesFor, promoText, PROMO_NAME, PROMO_SHORT, QUOTE_AMOUNTS } from '../src/js/core/pricing.js';
import { brandMark, bookShape, BRAND } from '../src/templates/brand.mjs';
import { verifiedBadge } from '../src/templates/parts.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(root, 'tmp/imweb'));
fs.mkdirSync(path.join(out, 'img'), { recursive: true });
const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(path.join(execSync('npm root -g').toString().trim(), 'playwright')); }

const TYPE = { master: '석사학위논문', doctor: '박사학위논문', journal: '학술지 투고논문', bachelor: '학사·졸업논문', report: '일반 연구보고서', youth: '청소년 탐구논문', personal: '개인 관심연구', short: '소논문' };
const TASK = { full: '전체 구성·초고 완성', edit: '논문 첨삭·교정', feedback: '피드백 반영', proposal: '연구계획서 작성' };
const FEEDBACK_TASK = { journal: '심사 의견 반영', report: '검토 의견 반영', youth: '선생님 피드백 반영', master: '교수님 피드백 반영', doctor: '교수님 피드백 반영', bachelor: '교수님 피드백 반영', personal: '피드백 반영' };
const items = DEFAULT_CATALOG.items;
const find = (c) => items.find((i) => i.code === c);
// 가격표 분량 단위 '쪽'은 판매 페이지에서 'Page'로 보여 준다
const UL = (l) => (l === '쪽' ? ' Page' : l === '항목' ? '개 항목' : (l || ''));
const isFull = (code) => /^P-[A-Z]+-FULL$/.test(code);

// 추가 분량 단가별 상품: 같은 단가를 쓰는 본 상품을 묶는다
const unitUsers = {};
for (const it of items) if (it.unitPrice && !it.addon && !/-EDIT[23]$/.test(it.code)) (unitUsers[it.unitPrice] = unitUsers[it.unitPrice] || []).push(it);

function paperTitle(it) {
  return [TYPE[it.type], it.task === 'feedback' ? FEEDBACK_TASK[it.type] : TASK[it.task]];
}

const products = [];
for (const it of items) {
  if (it.quoteOnly || !it.price) continue;
  // 가격표의 첨삭 EDIT2·EDIT3은 추가 작업 금액(10만 원 단위)의 기준이라 상품을 따로 만들지 않는다('맞춤 견적 결제'로 받음)
  if (/-EDIT[23]$/.test(it.code)) continue;
  let family, lines, meta, applies = '';
  if (it.service === 'paper') {
    family = '논문 · ' + TYPE[it.type];
    lines = paperTitle(it);
    meta = isFull(it.code) ? '실존 참고문헌 · 전공 분야 박사 최종 검수' : it.task === 'feedback' ? '항목 수와 관계없이 한 가격 · 전공 분야 박사 최종 검수' : `기준 ${it.baseUnits}${UL(it.unitLabel)} · 전공 분야 박사 최종 검수`;
  } else if (it.service === 'survey') {
    family = '설문조사';
    lines = { 'S-FULL': ['설문지 작성부터', '설문 결과·통계 해석까지'], 'S-NEW': ['설문지', '작성'], 'S-EDIT': ['설문지', '점검·수정'], 'S-FB': ['설문지', '교수님 피드백 반영'], 'S-ANALYZE': ['설문 응답', '통계 분석·해석'] }[it.code];
    meta = '전공 분야 박사 최종 검수';
  } else if (it.service === 'statistics') {
    family = it.addon ? '추가 옵션 · 통계분석' : '통계분석';
    lines = { 'T-BASIC': ['논문 맞춤', '통계분석 기본형'], 'T-INTERP': ['논문 맞춤', '통계분석 표준형'], 'T-CHAPTER': ['통계분석과', '연구결과 작성'], 'T-FB': ['통계 재분석·', '교수님 피드백 반영'], 'T-SIM': ['학습용 시뮬레이션', '데이터 분석'], 'T-ADV': ['심화 분석', '매개·조절효과'] }[it.code];
    meta = it.addon ? '통계분석·응답 분석 주문에 더하는 옵션' : '전공 분야 박사 최종 검수';
  } else {
    family = '추가 옵션';
    lines = { 'A-PPT': ['심사 발표', 'PPT·PDF 제작'], 'A-ENGLISH': ['영문 논문', '작성'], 'A-PRIORITY': ['우선 처리', '작업 순서 앞당김'], 'A-FORMAT': ['학교·학술지', '양식 상세 적용'], 'A-REVISION': ['추가 수정', '1회'] }[it.code];
    meta = it.code === 'A-ENGLISH' ? `논문 완성 주문에 ${it.unitSize} Page 단위로 더하는 옵션` : '논문AI 주문에 더하는 옵션';
  }
  if (it.addon) applies = { 'T-ADV': '논문 맞춤 통계분석과 설문 응답 분석 주문', 'A-FORMAT': '논문 작성·첨삭 주문', 'A-ENGLISH': '논문 완성 주문' }[it.code] || '논문·설문조사·통계분석 주문 전체';
  const list = listPriceFor(it.code, it.price);
  products.push({ code: it.code, kind: it.addon ? 'addon' : 'main', service: it.service, family, lines, name: `[논문AI] ${it.name}`, price: it.price, list, off: discountRate(list, it.price), days: it.days || 0, meta, includes: includesFor(it.includes || [], 0), excludes: it.excludes || [], unit: it.unitPrice ? { size: it.unitSize, label: UL(it.unitLabel).trim(), price: it.unitPrice, base: it.baseUnits } : null, applies });
}
// 추가 분량 단가 상품: 지금 쓰는 단가와 이미 만들어 둔 단가(9천~5만9천 원)를 모두 유지한다
const X_PRICES = [9000, 19000, 29000, 39000, 49000, 59000];
for (const price of [...new Set([...X_PRICES, ...Object.keys(unitUsers).map(Number)])].sort((a, b) => a - b)) {
  const users = unitUsers[price] || [];
  products.push({
    code: `X-${price}`, kind: 'extra', service: 'addon', family: '추가 분량', lines: ['추가 분량', `1단위 ${won(price)}`],
    name: `[논문AI] 추가 분량 1단위 (${won(price)})`, price, days: 0,
    meta: '논문AI 주문서에 안내된 단위 수만큼 담는 상품',
    includes: users.length ? users.map((u) => `${u.name}: ${u.unitSize}${UL(u.unitLabel)}마다 1단위`) : [`논문AI 결제 화면에 ${won(price)} 단위 추가 결제가 안내되면 그 수량만큼 담아 결제해요`], excludes: [], unit: null, applies: users.length ? users.map((u) => u.name).join(', ') : '논문AI 추가 결제',
    users: users.map((u) => u.code),
  });
}

// 맞춤 견적 결제(2026-11-26): 논문AI에서 안내받은 금액(10만~100만 원)을 결제하는 상품
for (const price of QUOTE_AMOUNTS) {
  products.push({
    code: `Q-${price}`, kind: 'quote', service: 'addon', family: '맞춤 견적 결제', lines: ['맞춤 견적 결제', won(price)],
    name: `[논문AI] 맞춤 견적 결제 (${won(price)})`, price, days: 0,
    meta: '논문AI에서 안내받은 금액 그대로 결제',
    includes: ['첨삭 추가 작업(AI 문체 고쳐 쓰기, 인용 대조, 내용 보완 등)처럼 원고를 보고 정한 금액', '상담에서 정한 맞춤 견적(응답자 모집, 심화 분석 등)', '진행 중 범위가 늘어 안내받은 추가 결제'],
    excludes: [], unit: null, applies: '논문AI 주문 결제',
  });
}
// 1,000원 단위 결제(2026-11-27): 결제할 상품이 둘 이상이거나 수량이 있는 주문(첨삭 추가 분량, 옵션 등)을 이 상품 하나로 결제한다.
// 수량(금액 ÷ 1,000)은 skkc.co.kr 공통 코드가 상품 페이지에서 자동으로 맞춘다
products.push({
  code: 'U-1000', kind: 'unit', service: 'addon', family: '주문 결제', lines: ['주문 결제', '1,000원 단위'],
  name: '[논문AI] 주문 결제 (1,000원 단위)', price: 1000, days: 0,
  meta: '논문AI 주문 금액을 1,000원 단위 수량으로 결제',
  includes: ['첨삭 원고가 기준 분량보다 길어 추가 분량이 붙은 주문', '심사 발표 PPT, 우선 처리 같은 옵션을 함께 고른 주문', '논문AI에서 안내받은 추가 결제 금액'],
  excludes: [], unit: null, applies: '논문AI 주문 결제',
});

// 쇼핑몰 진열 순서: 본 상품, 옵션(발표 PPT·영문 작성 먼저), 추가 분량, 맞춤 견적 결제
const ADDON_ORDER = ['A-PPT', 'A-ENGLISH', 'T-ADV', 'A-FORMAT', 'A-REVISION', 'A-PRIORITY'];
products.sort((a, b) => {
  const rank = (p) => (p.kind === 'main' ? 0 : p.kind === 'addon' ? 1 : p.kind === 'extra' ? 2 : p.kind === 'quote' ? 3 : 4);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (a.kind === 'addon') return ADDON_ORDER.indexOf(a.code) - ADDON_ORDER.indexOf(b.code);
  return 0;
});

// 요약 설명(아임웹 메타 설명): 160자 안팎
for (const p of products) {
  const inc = p.includes.filter((x) => !/검토|검수|수정 \d+회/.test(x)).slice(0, 4).map((x) => x.replace(/\(.*?\)/g, '').replace(/\s*포함$/, '').trim()).join(', ');
  p.summary = p.kind === 'unit'
    ? '논문AI(nonmunai.kr) 주문 금액을 1,000원 단위 수량으로 결제하는 상품이에요. 논문AI 결제 버튼으로 오면 수량이 주문 금액에 맞춰 자동으로 담겨요.'
    : p.kind === 'quote'
    ? `논문AI(nonmunai.kr)에서 안내받은 금액을 결제하는 상품이에요. 맞춤 견적 ${won(p.price)}. 주문번호와 함께 결제하면 주문에 바로 연결돼요.`
    : p.kind === 'extra'
    ? `논문AI 주문서에 '추가 분량 N단위'가 안내되면 그 단위 수만큼 담아 결제하는 상품이에요. 1단위 ${won(p.price)}.`
    : p.kind === 'addon'
      ? `${p.lines.join(' ')} · ${p.code === 'A-ENGLISH' ? `${p.unit.size} Page마다 ${won(p.price)}` : won(p.price)} · ${p.applies}에 더할 수 있어요. 논문AI(nonmunai.kr) 주문과 함께 결제하세요.`
      : `${p.name.replace('[논문AI] ', '')} · ${p.list ? `정가 ${won(p.list)} → ${promoText(p.list, p.price)} ${won(p.price)} · ` : ''}${p.meta} · ${inc} 포함. 논문AI(nonmunai.kr)에서 바로 주문하세요.`;
  p.seoTitle = `${p.name.replace('[논문AI] ', '')}${isFull(p.code) ? ' | 전공 박사 검수' : ''} | 논문AI`;
}

// 상세 설명 HTML(아임웹 에디터용, 인라인 스타일만 사용). 판매 페이지라 환불·면책 같은 애매한 문구는 넣지 않는다
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SHOP_IMG = 'https://nonmunai.kr/assets/img/shop';
const NAVY = '#0F1B3D', INK2 = '#2B3654', MUTED = '#5B6478', LINE = '#E3E7EF', GOLD = '#2346E8';
const sec = (title, inner, kicker = '') => `<div style="margin:56px 0 0">${kicker ? `<p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:.08em;color:${GOLD}">${esc(kicker)}</p>` : ''}<h3 style="margin:0 0 18px;font-size:24px;line-height:1.4;font-weight:800;color:${NAVY};letter-spacing:-.02em">${esc(title)}</h3>${inner}</div>`;
const cards = (arr) => `<table style="width:100%;border-collapse:separate;border-spacing:0 10px">${arr.map((x, i) => `<tr><td style="width:44px;vertical-align:top;padding:16px 0 16px 16px;background:#F5F7FB;border-radius:12px 0 0 12px"><span style="display:inline-block;width:28px;height:28px;border-radius:50%;background:#2346E8;color:#fff;font-weight:800;font-size:14px;line-height:28px;text-align:center">${i + 1}</span></td><td style="padding:16px 18px 16px 6px;background:#F5F7FB;border-radius:0 12px 12px 0;font-size:16px;line-height:1.7;color:${INK2}">${x}</td></tr>`).join('')}</table>`;
const checks = (arr) => `<ul style="list-style:none;margin:0;padding:0">${arr.map((x) => `<li style="position:relative;padding:12px 0 12px 32px;border-bottom:1px solid ${LINE};font-size:16px;line-height:1.65;color:${INK2}"><span style="position:absolute;left:0;top:12px;color:#2346E8;font-weight:800">✓</span>${esc(x)}</li>`).join('')}</ul>`;
const spec = (rows) => `<table style="width:100%;border-collapse:collapse;border-top:2px solid #2346E8">${rows.map(([k, v]) => `<tr><th style="width:34%;text-align:left;padding:15px 16px;background:#F5F7FB;border-bottom:1px solid ${LINE};font-size:15px;color:${NAVY};font-weight:700">${esc(k)}</th><td style="padding:15px 16px;border-bottom:1px solid ${LINE};font-size:15px;color:${INK2};line-height:1.6">${v}</td></tr>`).join('')}</table>`;
const img = (file, alt) => `<p style="margin:18px 0 0;text-align:center"><img src="${SHOP_IMG}/${file}" alt="${esc(alt)}" style="max-width:100%;height:auto;border-radius:14px"></p>`;

const TYPE_SHORT = { master: '석사학위논문', doctor: '박사학위논문', journal: '학술지 논문', bachelor: '졸업논문', report: '연구보고서', youth: '탐구논문', personal: '연구 원고', short: '소논문' };
const teacher = (t) => (t === 'youth' ? '선생님' : t === 'journal' ? '심사위원' : t === 'report' ? '검토자' : '교수님');
function pitch(p) {
  if (p.service === 'paper') {
    const t = p.code.split('-')[1].toLowerCase(), task = { FULL: 'full', EDIT: 'edit', FB: 'feedback', PROP: 'proposal' }[p.code.split('-')[2]];
    const n = TYPE_SHORT[t];
    return {
      full: { head: `연구 주제에 맞춘 ${n}, 실존 문헌으로 체계적으로 써 드려요`, who: [`주제는 정했지만 어디서부터 써야 할지 막막한 분`, `연구모형, 가설, 목차를 한 번에 제대로 잡고 싶은 분`, `일정이 빠듯해서 완성도 높은 원고가 빨리 필요한 분`] },
      // 첨삭 상품은 맞춤법·문장·용어를 다듬는 금액이다. 더 드는 작업은 원고를 보고 맞춤 견적 결제 상품(10만 원 단위)으로 추가 결제한다(2026-11-26)
      edit: { head: `${n}의 문장을 다듬어, 읽기 편한 원고로 만들어 드려요`, who: [`내용과 흐름은 괜찮고 문장만 다듬으면 되는 분`, `맞춤법·띄어쓰기·비문을 한 번에 바로잡고 싶은 분`, `원고 전체의 용어와 표기를 통일하고 싶은 분`] },
      feedback: /교수님/.test(FEEDBACK_TASK[t] || '')
        ? { head: `교수님 피드백이 몇 개든 한 번에 반영하고, 수정 보완·첨삭에 수정표까지 드려요`, who: [`교수님 의견을 받았는데 어떻게 고쳐야 할지 막막한 분`, `의견이 많아서 비용과 일정이 걱정되는 분`, `고친 부분의 문장과 논리까지 매끄럽게 다듬고 싶은 분`] }
        : { head: `${teacher(t)} 의견을 한 번에 모두 반영하고, 수정표와 파란색 표시로 한눈에 보여 드려요`, who: [`${teacher(t)} 의견을 받았는데 어떻게 고쳐야 할지 막막한 분`, `정해진 일정 안에 수정본을 내야 하는 분`, `무엇을 어디서 고쳤는지 한눈에 보여 드려야 하는 분`] },
      proposal: { head: `연구 목적부터 분석 계획까지, 설득력 있는 연구계획서를 써 드려요`, who: [`연구계획서 심사를 앞둔 분`, `주제는 있지만 연구 방법을 정하지 못한 분`, `선행연구와 연구모형을 체계적으로 정리해야 하는 분`] },
    }[task];
  }
  const M = {
    'S-FULL': { head: '설문지 작성부터 설문조사 진행, 설문 결과 정리와 통계 해석까지 한 번에 끝내 드려요', who: ['설문조사가 처음이라 무엇부터 해야 할지 모르는 분', '척도 선정과 문항 구성에 자신이 없는 분', '응답을 모은 뒤 분석과 결과 정리까지 이어서 맡기고 싶은 분'] },
    'S-NEW': { head: '연구 변인에 맞는 검증된 척도로 설문지를 만들어 드려요', who: ['연구 변인은 정했지만 척도를 고르지 못한 분', '문항 수와 구성을 어떻게 잡을지 막막한 분', '바로 배포할 수 있는 온라인 설문이 필요한 분'] },
    'S-EDIT': { head: '기존 설문지의 문항과 척도를 점검하고 완성도를 높여 드려요', who: ['설문지는 있지만 문항 표현이 어색한 분', '척도 구성과 문항 순서가 맞는지 확인하고 싶은 분', '배포 전에 마지막 점검이 필요한 분'] },
    'S-FB': { head: '설문지 의견을 한 번에 모두 반영하고, 수정표와 파란색 표시로 보여 드려요', who: ['설문지 수정 의견을 받고 방향을 잡지 못한 분', '심사 일정에 맞춰 수정본이 필요한 분', '수정 내용을 정리해 보여 드려야 하는 분'] },
    'S-ANALYZE': { head: '모은 응답을 연구 가설에 맞게 분석하고, 통계표와 해석으로 정리해 드려요', who: ['응답은 모았지만 분석을 어떻게 할지 막막한 분', '가설 검증 결과를 논문 형식으로 정리하고 싶은 분', '통계표를 읽고 해석하는 데 도움이 필요한 분'] },
    'T-BASIC': { head: '논문 주제와 데이터에 맞는 분석을 실행하고, APA 통계표로 정리해 드려요', who: ['분석 방향은 정했고 실행과 표 작성이 필요한 분', 'SPSS를 다루기 어려운 분', '논문 형식에 맞는 통계표가 필요한 분'] },
    'T-INTERP': { head: '논문 주제와 가설, 데이터에 맞는 분석을 설계하고 결과 해석까지 드려요', who: ['어떤 분석을 해야 할지부터 막막한 분', '결과표를 받아도 읽고 설명하기 어려운 분', '지도교수님께 결과를 자신 있게 설명하고 싶은 분'] },
    'T-CHAPTER': { head: '논문 맞춤 통계분석에 연구결과(4장) 본문 작성까지 완성해 드려요', who: ['데이터는 있고 연구결과 장을 써야 하는 분', '통계표와 본문 서술을 함께 맞춰야 하는 분', '표·그림 번호와 형식까지 정리하고 싶은 분'] },
    'T-FB': { head: '교수님 의견대로 다시 분석하고, 수정표와 파란색 표시로 보여 드려요', who: ['분석 방법을 바꾸라는 의견을 받은 분', '표 형식이나 수치 보고를 고쳐야 하는 분', '수정 내용을 대조표로 정리해 보여 드려야 하는 분'] },
    'A-PPT': { head: '심사장에서 자신 있게 발표하도록, 논문 핵심을 발표 자료(PPT·PDF)로 만들어 드려요', who: ['심사 발표가 다가오는데 PPT를 만들 시간이 없는 분', '논문 내용을 몇 장으로 줄여야 할지 막막한 분', '발표 흐름과 스크립트까지 준비하고 싶은 분'] },
    'A-ENGLISH': { head: '해외 학술지와 영문 학위논문에 맞게, 원고를 학술 영어로 써 드려요', who: ['해외 학술지(SCI·SSCI·Scopus) 투고를 준비하는 분', '영문으로 학위논문을 써야 하는 분', '영어 표현과 형식까지 한 번에 맞추고 싶은 분'] },
    'T-SIM': { head: '가상 데이터로 분석 절차를 직접 익히는 학습용 실습이에요', who: ['데이터를 모으기 전에 분석 흐름을 미리 익히고 싶은 분', '분석 방법이 연구에 맞는지 먼저 확인하고 싶은 분', '통계 수업 과제나 연습이 필요한 분'] },
  };
  return M[p.code] || { head: p.lines.join(' '), who: [] };
}
const optionRows = (p) => {
  const o = [];
  const ppt = find('A-PPT'), en = find('A-ENGLISH');
  if (ppt) o.push(['심사 발표 PPT·PDF 제작', `<b>${won(ppt.price)}</b> · 논문 핵심을 담은 발표 자료(PPT·PDF)와 스크립트`]);
  if (en && p.service === 'paper' && /-FULL(-\d+)?$/.test(p.code)) o.push(['영문 논문 작성', `<b>${en.unitSize} Page마다 ${won(en.unitPrice)}</b> · 원고를 학술 영어로 써 드려요`]);
  const edCode = p.service === 'paper' ? (/-FB$/.test(p.code) ? p.code.replace(/-FB$/, '-EDIT') : '') : p.code === 'T-SIM' ? '' : 'P-MASTER-EDIT';
  const ed = edCode && find(edCode);
  if (ed) o.push(['논문 첨삭·교정', `<b>${won(ed.price)}</b>${p.service === 'paper' ? '' : '(석사 기준)'} · 직접 쓰신 원고 전체의 문장을 다듬어 드려요(기본 교정)`]);
  if (['T-INTERP', 'T-CHAPTER', 'T-BASIC', 'S-ANALYZE'].includes(p.code)) o.push(['심화 분석(매개·조절효과)', `<b>${won(find('T-ADV').price)}</b>`]);
  if (p.service === 'paper') o.push(['학교·학술지 양식 상세 적용', `<b>${won(find('A-FORMAT').price)}</b> · 여백, 글꼴, 표·그림, 목차 서식까지`]);
  o.push(['추가 수정', `<b>${won(find('A-REVISION').price)}</b> · 결과물을 한 번 더 다듬어 드려요`]);
  o.push(['우선 처리', `<b>${won(find('A-PRIORITY').price)}</b> · 작업 순서를 앞당겨 더 빨리 보내 드려요`]);
  return o;
};
// 첨삭 상품: 기본 금액 밖의 작업은 원고를 보고 추가 금액(10만 원 단위)을 먼저 알려 드린다는 안내(2026-11-26)
const editMore = () => `<p style="margin:0;font-size:16px;line-height:1.8;color:${INK2}">AI 문체 고쳐 쓰기, 본문 인용과 참고문헌 대조, 부족한 내용 보완처럼 일이 더 드는 작업은 원고를 확인한 뒤 <b>추가 금액을 10만 원 단위로 먼저</b> 알려 드려요. 동의하신 것만 진행하고, 결제는 메일에 있는 버튼 하나로 끝나요.</p>`;
const SITE_A = '<a href="https://nonmunai.kr" target="_blank" style="color:#2346E8;font-weight:700;text-decoration:underline">nonmunai.kr</a>';
// 진행 순서: 첫 단계만 상품에 따라 다르고 나머지는 같다
const FIRST_STEP = {
  full: `<b>논문AI에서 주문서 작성</b><br>${SITE_A}에 관심 주제와 전공, 논문 종류만 적어 주세요. 제목은 전공 박사가 다듬어 정해 드려요.`,
  prop: `<b>논문AI에서 주문서 작성</b><br>${SITE_A}에 관심 주제와 전공만 적어 주세요. 제목과 연구 방향은 전공 박사가 다듬어 정해 드려요.`,
  edit: `<b>논문AI에서 주문서 작성</b><br>${SITE_A}에서 원고를 올리면 분량이 자동으로 계산되고 금액이 바로 나와요.`,
  fb: `<b>논문AI에서 주문서 작성</b><br>${SITE_A}에서 원고와 받은 피드백(파일이나 글)을 올려 주세요. 피드백이 몇 개든 금액은 같아요.`,
  other: `<b>논문AI에서 주문서 작성</b><br>${SITE_A}에서 필요한 작업을 고르고 자료를 올리면 금액이 바로 계산돼요.`,
};
const firstStep = (p) => {
  if (p.service !== 'paper') return FIRST_STEP.other;
  const t = p.code.split('-')[2];
  return FIRST_STEP[{ FULL: 'full', PROP: 'prop', EDIT: 'edit', FB: 'fb' }[t] || 'other'];
};
const STEPS = (p) => [
  firstStep(p),
  '<b>바로 결제</b><br>주문서를 내면 이 결제 화면이 바로 열려요. 회원가입 없이 카드, 간편결제, 계좌이체로 결제할 수 있어요.',
  isFull(p.code) ? '<b>AI 집필</b><br>결제가 확인되면 바로 시작해요. 실존 문헌으로 장별 본문을 쓰고 인용을 하나하나 연결하며, 진행 상황은 메일로 알려 드려요.' : '<b>결제 확인과 작업 시작</b><br>결제가 확인되면 바로 작업을 시작하고, 진행 상황을 메일로 알려 드려요.',
  p.service === 'paper' ? '<b>전공 박사 최종 검수 후 메일 전달</b><br>같은 전공 분야의 박사가 설계, 문헌, 수치, 형식을 한 줄씩 검수한 완성본만 메일로 보내 드려요.' : '<b>전공 박사 최종 검수 후 메일 전달</b><br>같은 전공 분야의 박사가 최종 검수한 결과물을 메일로 보내 드리고, 주문 페이지에서도 내려받을 수 있어요.',
];
// 논문 상품: 실존 문헌 검증을 맨 앞에
const WHY_PAPER = [
  ['참고문헌 100% 실존 검증', '본문에 인용하는 문헌은 저자·연도·제목·학술지·DOI를 원문과 하나하나 대조해서, 실제로 있는 문헌만 써요.'],
  ['전공 분야 박사 최종 검수', 'AI가 쓴 원고를 그대로 보내지 않아요. 같은 전공 박사가 설계, 문헌, 수치, 형식을 한 줄씩 검수한 뒤에 보내 드려요.'],
  ['연구 주제에 맞춘 체계적인 진행', '연구 주제와 요청사항을 바탕으로 실존 참고문헌 검색부터 연구 설계, 목차, 본문 작성까지 전공 박사가 함께 잡아 드려요.'],
  ['진행 상황을 숨기지 않아요', '지금 단계와 예상 전달일을 메일과 주문 페이지에서 언제든 확인하고, 담당자와 메시지를 주고받을 수 있어요.'],
];
const WHY = [
  ['연구 주제로 바로 나오는 연구 설계', '연구모형, 가설, 목차, 필요한 표본 수를 연구 설계 엔진이 바로 계산해서 작업의 뼈대를 먼저 보여 드려요.'],
  ['전공 분야 박사 최종 검수', '원고와 분석 결과는 같은 전공 분야의 박사가 내용과 형식을 검수한 뒤 보내 드려요.'],
  ['진행 상황을 숨기지 않아요', '주문 페이지에서 지금 단계와 예상 전달일을 언제든 확인하고, 담당자와 메시지를 주고받을 수 있어요.'],
  ['안심할 수 있는 자료 관리', '올린 자료와 결과물은 주문하신 분만 열람할 수 있도록 안전하게 관리해요.'],
];
const whyTable = (WHY) => `<table style="width:100%;border-collapse:separate;border-spacing:10px"><tr>${WHY.slice(0, 2).map(([h, t]) => `<td style="width:50%;vertical-align:top;padding:22px;border:1px solid ${LINE};border-radius:14px"><p style="margin:0 0 8px;font-size:17px;font-weight:800;color:${NAVY}">${esc(h)}</p><p style="margin:0;font-size:15px;line-height:1.7;color:${MUTED}">${esc(t)}</p></td>`).join('')}</tr><tr>${WHY.slice(2).map(([h, t]) => `<td style="width:50%;vertical-align:top;padding:22px;border:1px solid ${LINE};border-radius:14px"><p style="margin:0 0 8px;font-size:17px;font-weight:800;color:${NAVY}">${esc(h)}</p><p style="margin:0;font-size:15px;line-height:1.7;color:${MUTED}">${esc(t)}</p></td>`).join('')}</tr></table>`;
const TRUST = `<div style="margin:0;padding:24px 26px;border-radius:16px;background:#F5F7FB;border:1px solid ${LINE}"><p style="margin:0 0 6px;font-size:14px;font-weight:700;color:#2346E8">논문AI 결제 안내</p><p style="margin:0;font-size:17px;line-height:1.75;color:${NAVY};font-weight:600">논문AI(<a href="https://nonmunai.kr" target="_blank" style="color:#2346E8;font-weight:700;text-decoration:underline">nonmunai.kr</a>)는 성균관컨설팅이 운영하는 논문 전문 서비스예요. 주문은 논문AI에서, 결제와 영수증은 운영사인 <b>성균관컨설팅</b> 이름으로 안전하게 처리돼요.</p><table style="margin:16px 0 0;border-collapse:separate;border-spacing:0 0"><tr>${['성균관대학교 RISE사업 지원 기업', '전공 분야 박사 최종 검수', '통신판매업 신고 사업자'].map((t) => `<td style="padding:0 8px 0 0"><span style="display:inline-block;padding:7px 12px;border-radius:999px;background:#fff;border:1px solid #C9D3FB;font-size:13px;font-weight:700;color:#2346E8;white-space:nowrap">${t}</span></td>`).join('')}</tr></table></div>`;
// 보안과 연구 자료 보호(결제 안내 바로 아래)
const SECRET_ITEMS = [
  '주문 내용과 결과물은 의뢰하신 분만 볼 수 있고, 동의 없이 공개하거나 다른 곳에 쓰지 않아요.',
  '집필과 검수는 이름 대신 주문번호로 진행하고, 모든 담당자는 비밀유지 의무를 지켜요.',
  '완성본 전달 후 90일이 지나면 올리신 파일과 완성본을 모두 자동으로 영구 삭제해요. 요청하시면 그 전에 바로 지워 드려요.',
  '모든 전송은 HTTPS로 암호화하고, 카드 번호는 결제대행사가 처리해 논문AI에 남지 않아요.',
];
const SECRET = `<div style="margin:16px 0 0;padding:24px 26px 14px;border-radius:16px;background:#F2F5FF;border:1px solid #DCE4FF"><p style="margin:0 0 6px;font-size:14px;font-weight:700;color:#2346E8">보안 · 연구 자료 보호</p><p style="margin:0 0 10px;font-size:20px;line-height:1.5;font-weight:800;color:${NAVY};letter-spacing:-.02em">철저한 보안 관리로 연구 자료를 지켜요</p><ul style="list-style:none;margin:0;padding:0">${SECRET_ITEMS.map((t) => `<li style="position:relative;padding:11px 0 11px 28px;border-top:1px solid #DCE4FF;font-size:15.5px;line-height:1.65;color:${INK2}"><span style="position:absolute;left:0;top:11px;color:#2346E8;font-weight:800">✓</span>${esc(t)}</li>`).join('')}</ul></div>`;
const FOOT = `<p style="margin:56px 0 0;padding-top:20px;border-top:1px solid ${LINE};font-size:13px;line-height:1.7;color:#8A93A6">논문AI(<a href="https://nonmunai.kr" target="_blank" style="color:#2346E8;font-weight:700;text-decoration:underline">nonmunai.kr</a>)는 성균관컨설팅이 운영합니다 · 성균관대학교 RISE사업 지원 기업 · 사업자등록번호 272-32-01885 · contact@skkc.co.kr</p>`;
const SAMPLE = { paper: ['sample-paper.png', '논문AI 연구 설계서와 목차 결과물 예시'], survey: ['sample-survey.png', '논문AI 설문지와 응답 분석 결과물 예시'], statistics: ['sample-stats.png', '논문AI 통계표와 해석 결과물 예시'] };
// 상세 맨 위: 표지와 같은 남색 머리(구분, 한 줄 소개, 상품 기본 정보)
const hero = (kicker, head, sub) => `<div style="margin:0 0 28px;padding:44px 30px 40px;border-radius:24px;background:#F2F5FF;background-image:linear-gradient(160deg,#EAF0FF 0%,#FFFFFF 80%);border:1px solid #DCE4FF;text-align:center"><p style="margin:0"><span style="display:inline-block;padding:7px 15px;border-radius:999px;background:#FFFFFF;border:1px solid #DCE4FF;font-size:14px;font-weight:700;color:#2346E8">${esc(kicker)}</span></p><h2 style="margin:16px 0 0;font-size:30px;line-height:1.42;font-weight:800;color:${NAVY};letter-spacing:-.03em">${head}</h2>${sub ? `<p style="margin:14px 0 0;font-size:16px;line-height:1.6;color:${MUTED}">${esc(sub)}</p>` : ''}</div>`;
const priceBox = (p) => (p.list ? `<div style="margin:0 0 28px;padding:26px 24px 24px;border-radius:20px;background:#2F55F3;background-image:linear-gradient(140deg,#5A7BFF 0%,#2F55F3 50%,#1F3FD6 100%);text-align:center"><p style="margin:0"><span style="display:inline-block;padding:7px 16px;border-radius:999px;background:#FFE07A;color:${NAVY};font-size:15px;font-weight:800">${promoText(p.list, p.price)}</span></p><p style="margin:12px 0 0;font-size:16px;color:#DCE4FF"><s>정가 ${won(p.list)}</s></p><p style="margin:2px 0 0;font-size:36px;line-height:1.3;font-weight:800;color:#FFFFFF;letter-spacing:-.02em">${won(p.price)}</p></div>` : '');
const KICK = (p) => (p.service === 'paper' ? TYPE[p.code.split('-')[1].toLowerCase()] : p.kind === 'extra' ? '추가 옵션' : p.kind === 'addon' ? (p.service === 'statistics' ? '통계분석 옵션' : '추가 옵션') : p.code === 'S-FULL' ? '설문조사 원스톱' : p.service === 'survey' ? '설문조사' : '논문 맞춤 통계분석');
for (const p of products) {
  let body = '';
  if (p.kind === 'unit') {
    body = hero('주문 결제', '논문AI 주문 금액을<br>한 번에 결제해요', '1,000원 단위 · 수량은 자동으로 맞춰져요') + TRUST + SECRET
      + sec('이럴 때 결제해요', checks(p.includes))
      + sec('결제하는 법', cards([
        `<b>논문AI 결제 버튼으로 오기</b><br>${SITE_A} 주문서나 메일의 결제 버튼을 누르면 수량이 주문 금액에 맞춰 담긴 결제 화면이 바로 열려요. 예: 144,000원이면 144개예요.`,
        '<b>결제 화면 위 안내와 금액 확인</b><br>결제 화면 맨 위에 논문AI 주문 이름과 금액이 보여요. 아래 결제 금액과 같은지 확인하고 결제해 주세요.',
        '<b>결제 확인 후 바로 진행</b><br>결제가 끝나면 주문에 자동으로 연결되고, 결제가 확인되면 메일로 알려 드리고 바로 작업을 시작해요.',
      ]))
      + `<p style="margin:18px 0 0;font-size:15px;line-height:1.7;color:${MUTED}">직접 수량을 고르실 필요는 없어요. 금액이 헷갈리면 결제 전에 성균관컨설팅 상담 채널이나 contact@skkc.co.kr로 물어봐 주세요.</p>`;
  } else if (p.kind === 'quote') {
    body = hero('맞춤 견적 결제', '안내받은 금액을<br>여기서 바로 결제해요', `맞춤 견적 결제 · ${won(p.price)}`) + TRUST + SECRET
      + sec('이럴 때 결제해요', checks(p.includes))
      + sec('결제하는 법', cards([
        `<b>논문AI에서 금액 고르기</b><br>${SITE_A}의 요금 결제에서 안내받은 금액을 고르거나, 메일로 받은 결제 버튼을 눌러 주세요. 이 결제 화면이 바로 열려요.`,
        '<b>주문자 정보는 주문서와 같게</b><br>결제할 때 이름, 연락처, 이메일을 논문AI 주문서와 같게 적어 주시면 주문에 바로 연결돼요.',
        '<b>결제 확인 후 이어서 진행</b><br>결제가 확인되면 메일로 알려 드리고 바로 작업을 시작하거나 이어서 진행해요.',
      ]))
      + `<p style="margin:18px 0 0;font-size:15px;line-height:1.7;color:${MUTED}">금액이 헷갈리면 결제 전에 성균관컨설팅 상담 채널이나 contact@skkc.co.kr로 물어봐 주세요.</p>`;
  } else if (p.kind === 'extra') {
    body = hero(KICK(p), '안내된 단위 수만큼,<br>본 상품과 함께 담아 주세요', `추가 분량 1단위 ${won(p.price)}`) + TRUST + SECRET
      + sec('이렇게 담아 주세요', `<p style="margin:0;font-size:16px;line-height:1.8;color:${INK2}">논문AI 주문서의 금액 안내에 <b>추가 분량 N단위</b>가 있으면, 이 상품을 <b>N개</b> 담아 본 상품과 함께 한 번에 결제해 주세요. 1단위는 <b>${won(p.price)}</b>이에요.</p>`)
      + sec(p.users.length ? '이 단가를 쓰는 상품' : '이럴 때 씁니다', checks(p.includes));
  } else if (p.kind === 'addon') {
    const pt = pitch(p);
    const isEn = p.code === 'A-ENGLISH';
    const priceText = isEn ? `${p.unit.size} Page마다 ${won(p.price)}` : won(p.price);
    // 추가 수정(2026-12-04): 결과물을 받은 뒤 이 상품만 따로 결제해도 결제 완료 메일로 주문을 찾아 수정 횟수가 자동으로 늘어난다
    const howTo = isEn
      ? `${esc(p.applies)}에 더할 수 있어요. 논문AI 주문서에서 영문 논문 작성을 고르면 원고 분량에 맞춰 단위 수가 계산돼요. 결제 화면에 나온 단위 수만큼 이 상품을 담아 본 상품과 함께 한 번에 결제해 주세요.`
      : p.code === 'A-REVISION'
        ? `결과물을 받은 뒤 수정이 더 필요하면 이 상품만 따로 결제하시면 돼요. 주문할 때 적은 이름으로 결제하시면 논문AI 주문에 자동으로 더해지고, 주문 페이지에서 바로 수정 요청을 남기실 수 있어요. 여러 번이 필요하면 수량을 늘려 주세요.`
        : `${esc(p.applies)}에 더할 수 있어요. 논문AI 주문서에서 이 옵션을 고르면 결제 화면에 본 상품과 함께 안내되니, 장바구니에 함께 담아 한 번에 결제해 주세요.`;
    body = hero(KICK(p), pt.who.length ? esc(pt.head).replace(/, /, ',<br>') : esc(p.lines.join(' ')), `${p.name.replace('[논문AI] ', '')} · ${priceText}`) + TRUST + SECRET
      + (pt.who.length ? sec('이런 분께 맞습니다', checks(pt.who)) : '')
      + sec(pt.who.length ? '받는 결과물' : '무엇이 달라지나요', checks(p.includes))
      + sec('함께 결제하는 법', `<p style="margin:0;font-size:16px;line-height:1.8;color:${INK2}">${howTo}</p>`);
  } else {
    const pt = pitch(p);
    const inc = p.includes.filter((x) => !/수정 \d+회/.test(x)).map((x) => x.replace(/\s*\(.*?\)\s*/g, ' ').trim());
    body = hero(KICK(p), esc(pt.head).replace(/, /, ',<br>'), `${p.name.replace('[논문AI] ', '')} · ${p.meta}`) + priceBox(p) + TRUST + SECRET
      + (pt.who.length ? sec('이런 분께 맞습니다', checks(pt.who)) : '')
      + sec('받는 결과물', checks(inc)) + (SAMPLE[p.service] ? img(SAMPLE[p.service][0], SAMPLE[p.service][1]) : '')
      + (p.service === 'paper' && /-EDIT$/.test(p.code) ? sec('더 손봐야 한다면', editMore()) : '')
      + (p.code === 'T-SIM' ? `<p style="margin:14px 0 0;font-size:15px;line-height:1.7;color:${MUTED}">교육과 연습을 위한 가상 데이터로 진행해요.</p>` : '')
      + sec('함께 고르면 좋은 옵션', spec(optionRows(p)))
      + sec('진행 순서', cards(STEPS(p)))
      + sec('논문AI가 다른 점', whyTable(p.service === 'paper' ? WHY_PAPER : WHY));
  }
  p.html = `<div style="max-width:780px;margin:0 auto;padding:8px 4px 24px;font-family:'Pretendard','Apple SD Gothic Neo','Malgun Gothic',sans-serif;font-size:16px;line-height:1.7;color:${INK2};word-break:keep-all">${body}${FOOT}</div>`;
}

// 이미지 그리기: docs/ 글꼴을 잠깐 서비스한다
const docs = path.join(root, 'docs');
if (!fs.existsSync(path.join(docs, 'assets/css/site.css'))) { console.error('docs/ 빌드가 필요합니다: node tools/build.mjs'); process.exit(1); }
const server = http.createServer((req, res) => {
  const file = path.join(docs, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(docs) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.setHeader('Content-Type', { '.css': 'text/css', '.woff2': 'font/woff2' }[path.extname(file)] || 'application/octet-stream');
  res.setHeader('Access-Control-Allow-Origin', '*');
  fs.createReadStream(file).pipe(res);
}).listen(0);
const base = `http://localhost:${server.address().port}`;
// 상품 이미지 문구(카드 아래 설명·옵션 태그에 쓴다)
const TASK_TITLE = { full: ['전체 구성·', '초고 완성'], edit: ['논문', '첨삭·교정'], proposal: ['연구계획서', '작성'] };
const FB_TITLE = { journal: ['심사 의견', '반영'], report: ['검토 의견', '반영'], youth: ['선생님 피드백', '반영'], personal: ['피드백', '반영'] };
const BLUE_TAG = '피드백 일괄 반영, 수정표 포함';
const TAG = {
  full: '연구 주제에서 장별 초고까지', edit: '맞춤법·문장·용어를 깔끔하게', proposal: '목적부터 분석 계획까지 탄탄하게',
  'S-FULL': '설문 진행부터 설문 결과까지 한 번에', 'S-NEW': '검증된 척도로 문항 구성', 'S-EDIT': '문항과 척도를 정교하게', 'S-FB': BLUE_TAG, 'S-ANALYZE': '연구 가설에 맞는 분석과 해석',
  'T-BASIC': '주제와 데이터에 맞는 분석과 통계표', 'T-INTERP': '가설별 분석 설계부터 결과 해석까지', 'T-CHAPTER': '분석부터 논문 4장 본문까지', 'T-FB': BLUE_TAG, 'T-SIM': '분석 흐름을 미리 익히는 실습', 'T-ADV': 'PROCESS Macro로 깊이 있게',
  'A-PPT': '발표 자료(PPT·PDF)와 스크립트', 'A-ENGLISH': '', 'A-PRIORITY': '작업 순서를 앞당겨 더 빠르게', 'A-FORMAT': '제출 양식까지 빈틈없이', 'A-REVISION': '결과물을 한 번 더 다듬습니다',
};
const STITLE = { 'S-FULL': ['설문지 작성부터', '설문 결과·통계 해석까지'], 'S-NEW': ['설문지', '작성'], 'S-EDIT': ['설문지', '점검·수정'], 'S-FB': ['설문지', '피드백 반영'], 'S-ANALYZE': ['설문 응답', '통계 분석·해석'],
  'T-BASIC': ['논문 맞춤', '통계분석 기본형'], 'T-INTERP': ['논문 맞춤', '통계분석 표준형'], 'T-CHAPTER': ['통계분석과', '연구결과 작성'], 'T-FB': ['통계 재분석·', '피드백 반영'], 'T-SIM': ['학습용', '시뮬레이션'], 'T-ADV': ['심화 분석', '매개·조절효과'],
  'A-PPT': ['심사 발표', 'PPT·PDF 제작'], 'A-ENGLISH': ['영문 논문', '작성'], 'A-PRIORITY': ['우선 처리'], 'A-FORMAT': ['양식', '상세 적용'], 'A-REVISION': ['추가 수정'] };
function cover(p) {
  // 논문 완성: '석사학위논문 80 Page 완성' → 전공 박사 검수 / 석사학위논문 / 80 Page 완성
  if (isFull(p.code)) {
    const m = /^(.+?)\s+(\d+ Page 완성)$/.exec(p.name.replace('[논문AI] ', ''));
    if (m) return { kicker: '전공 박사 검수', title: [m[1], m[2]], tag: '실존 참고문헌 · 전공 분야 박사 최종 검수' };
  }
  if (p.service === 'paper') {
    const [, t, k] = p.code.split('-'); const type = t.toLowerCase(), task = { FULL: 'full', EDIT: 'edit', FB: 'feedback', PROP: 'proposal' }[k];
    const title = task === 'feedback' ? (FB_TITLE[type] || ['교수님 피드백', '반영']) : TASK_TITLE[task];
    const tag = task === 'feedback' ? (type === 'journal' ? '답변서 작성, 반영 부분은 파란색 표시' : BLUE_TAG) : TAG[task];
    return { kicker: TYPE[type], title, tag };
  }
  if (p.kind === 'unit') return { kicker: '주문 결제', title: ['주문 결제'], tag: '1,000원 단위 · 수량 자동' };
  if (p.kind === 'quote') return { kicker: '맞춤 견적 결제', title: ['맞춤 견적 결제'], tag: '논문AI에서 안내받은 금액' };
  if (p.kind === 'extra') return { kicker: '추가 옵션', title: ['추가 분량'], tag: `1단위 ${won(p.price)}` };
  if (p.code === 'A-ENGLISH') return { kicker: '추가 옵션', title: STITLE[p.code], tag: `${p.unit.size} Page마다 ${won(p.price)}` };
  const kicker = p.kind === 'addon' ? (p.service === 'statistics' ? '통계분석 옵션' : '추가 옵션') : p.code === 'S-FULL' ? '설문조사 원스톱' : p.service === 'survey' ? '설문조사' : '통계분석';
  return { kicker, title: STITLE[p.code], tag: TAG[p.code] };
}
// 표지 아래 둘째 줄: 보안 표시(참고문헌 실존 검증 배지와 같은 크기의 파란 원 안에 자물쇠)
const COVER_SECURE = '철저한 보안 관리로 연구 자료 보호';
const lockBadge = (size = 34) => `<svg width="${size}" height="${size}" viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="17" fill="${BRAND.blue}"/><g transform="translate(7 7) scale(.8333)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10.5" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></g></svg>`;
// 제목 글자 폭(em): 한글 1, 영문·숫자 0.62, 띄어쓰기 0.3, 자간 -0.05em
const emWidth = (t) => [...t].reduce((a, ch) => a + (/\s/.test(ch) ? 0.3 : /[\x21-\x7e]/.test(ch) ? 0.62 : 0.95), 0);
// 표지: 흰 바탕 위에 밝은 파란 카드 한 장(노란 책갈피 리본이 논문AI 표시), 카드 아래 상품 이름과 신뢰 표시
const TASK_LABEL = { FULL: '논문 완성', EDIT: '첨삭·교정', FB: '피드백 반영', PROP: '연구계획서' };
const isFb = (p) => p.service === 'paper' && /-FB$/.test(p.code);
const fbTask = (p) => FEEDBACK_TASK[p.code.split('-')[1].toLowerCase()] || '피드백 반영';
const cardLabel = (p) => (p.kind === 'unit' ? '주문 결제' : p.kind === 'quote' ? '맞춤 견적 결제' : p.kind === 'extra' ? '추가 분량' : p.kind === 'addon' ? '추가 옵션' : p.service === 'survey' ? '설문조사' : p.service === 'statistics' ? '통계분석' : isFb(p) ? fbTask(p) : TASK_LABEL[p.code.split('-')[2]] || '논문');
const cardChips = (p) => {
  const out = [];
  if (p.service === 'paper') out.push(['w', TYPE_SHORT[p.code.split('-')[1].toLowerCase()]]);
  else if (p.kind === 'main') out.push(['w', p.service === 'survey' ? '설문 설계·분석' : 'SPSS·AMOS']);
  else if (p.kind === 'addon') out.push(['w', '논문AI 주문에 추가']);
  else if (p.kind === 'quote') { out.push(['w', '안내받은 금액 그대로']); out.push(['g', '주문에 바로 연결']); }
  else if (p.kind === 'unit') { out.push(['w', '1,000원 단위']); out.push(['g', '수량 자동']); }
  else out.push(['w', '단위 수만큼 담기']);
  if (isFb(p)) out.push(['g', /교수님/.test(fbTask(p)) ? '수정 보완·첨삭' : '수정 보완']);
  if (p.kind === 'main') out.push(['g', '전공 박사 검수']);
  if (p.list) out.push(['y', promoText(p.list, p.price)]);
  return out;
};
const cardBig = (p) => {
  if (p.kind === 'quote') return { n: String(p.price / 10000), u: '만 원', left: '논문AI 안내 금액', right: won(p.price) };
  if (p.kind === 'unit') return { n: '1,000', u: '원 × 수량', left: '주문 금액만큼 자동으로', right: '<small>부가세 포함</small>' };
  const u = p.unit;
  if (u && (u.base || u.size) && !isFb(p)) return { n: String(u.base || u.size), u: u.label, left: p.list ? `<s>정가 ${won(p.list)}</s>` : u.base ? '기준 분량' : `${u.size} ${u.label}마다`, right: won(p.price) };
  const c = cover(p);
  return { n: won(p.price).replace('원', ''), u: '원', left: esc(p.kind === 'extra' ? '1단위 가격' : c.tag || '논문AI 옵션'), right: '<small>부가세 포함</small>' };
};
const bookIcon = (size = 32, ink = BRAND.blue) => `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">${bookShape(ink)}</svg>`;
const imgHtml = (p) => {
  const b = cardBig(p);
  const title = p.name.replace('[논문AI] ', '');
  const titleHtml = isFb(p) ? esc(title).replace(/^(.+?) ((?:교수님|선생님) )/, '$1<br>$2') : esc(title).replace(': ', ':<br>');
  const tSize = emWidth(title) > 14.5 ? 50 : 58;
  const trust1 = p.service === 'paper' && p.kind === 'main' ? '참고문헌 100% 실존 검증 · 전공 박사 최종 검수' : p.kind === 'main' ? '전공 분야 박사 최종 검수' : p.kind === 'quote' || p.kind === 'unit' ? '주문번호와 함께 결제하면 주문에 바로 연결' : '논문AI 주문과 함께 한 번에 결제';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><link rel="stylesheet" href="${base}/assets/css/site.css"><style>
html,body{margin:0;width:1000px;height:1000px;overflow:hidden;background:#FFFFFF}
.cv-root{position:relative;width:1000px;height:1000px;box-sizing:border-box;padding:62px 72px 0;font-family:var(--sans);color:#0F1B3D;background:#FFFFFF}
.cv-top{display:flex;align-items:center;justify-content:space-between;height:56px}
.cv-brand{display:flex;align-items:center;gap:14px}
.cv-brand b{font-weight:800;font-size:44px;letter-spacing:-.045em;line-height:1}
.cv-dom{font-size:28px;font-weight:700;color:#2346E8;letter-spacing:-.01em}
.cv-card{position:relative;margin-top:40px;height:470px;box-sizing:border-box;padding:46px 52px 44px;border-radius:40px;color:#FFFFFF;display:flex;flex-direction:column;background:radial-gradient(110% 90% at 0% 0%,rgba(255,255,255,.24) 0,rgba(255,255,255,0) 48%),linear-gradient(140deg,#5A7BFF 0%,#2F55F3 50%,#1F3FD6 100%);box-shadow:0 44px 70px -42px rgba(35,70,232,.75)}
.cv-card:after{content:'';position:absolute;right:-90px;bottom:-140px;width:400px;height:400px;border-radius:50%;background:rgba(255,255,255,.07)}
.cv-rib{position:absolute;top:-16px;right:66px;width:60px;height:108px;background:#FFD84D;clip-path:polygon(0 0,100% 0,100% 100%,50% 79%,0 100%)}
.cv-rib-s{position:absolute;top:-16px;right:66px;width:60px;height:16px;background:#E8B92A}
.cv-lab{display:flex;align-items:center;gap:14px;font-size:31px;font-weight:700;letter-spacing:-.03em}
.cv-ic{display:grid;place-items:center;width:54px;height:54px;border-radius:50%;background:#FFFFFF}
.cv-chips{display:flex;gap:10px;margin-top:24px}
.cv-chip{display:inline-flex;align-items:center;height:48px;padding:0 21px;border-radius:999px;font-size:24px;font-weight:700;letter-spacing:-.02em;white-space:nowrap}
.cv-chip-w{background:#FFFFFF;color:#2346E8}
.cv-chip-g{background:rgba(255,255,255,.14);color:#FFFFFF;box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.42)}
.cv-chip-y{background:#FFE07A;color:#0F1B3D}
.cv-big{display:flex;align-items:baseline;gap:16px;margin-top:14px}
.cv-big b{font-size:${b.n.length > 5 ? 132 : 162}px;font-weight:800;line-height:.95;letter-spacing:-.05em}
.cv-big span{font-size:56px;font-weight:800;letter-spacing:-.03em}
.cv-bot{position:relative;z-index:1;margin-top:auto;display:flex;align-items:flex-end;justify-content:space-between;gap:24px}
.cv-note{font-size:25px;font-weight:600;color:rgba(255,255,255,.84);letter-spacing:-.02em;white-space:nowrap}
.cv-note s{text-decoration-thickness:2px}
.cv-price{font-size:66px;font-weight:800;letter-spacing:-.03em;line-height:1;white-space:nowrap}
.cv-price small{font-size:25px;font-weight:600;color:rgba(255,255,255,.84)}
.cv-tt{margin:46px 0 0;font-size:${tSize}px;font-weight:800;line-height:1.26;letter-spacing:-.04em;word-break:keep-all}
.cv-tr{margin-top:22px;display:grid;gap:12px}
.cv-tr span{display:flex;align-items:center;gap:12px;font-size:27px;font-weight:600;color:#3A4560;letter-spacing:-.02em}
</style></head><body><div class="cv-root">
<div class="cv-top"><div class="cv-brand">${brandMark({ size: 56 })}<b>논문AI</b></div><span class="cv-dom">nonmunai.kr</span></div>
<div class="cv-card"><i class="cv-rib"></i>
<div class="cv-lab"><span class="cv-ic">${bookIcon(34)}</span>${esc(cardLabel(p))}</div>
<div class="cv-chips">${cardChips(p).map(([k, t]) => `<span class="cv-chip cv-chip-${k}">${esc(t)}</span>`).join('')}</div>
<div class="cv-big"><b>${esc(b.n)}</b><span>${esc(b.u)}</span></div>
<div class="cv-bot"><span class="cv-note">${b.left}</span><span class="cv-price">${b.right}</span></div>
</div>
<p class="cv-tt">${titleHtml}</p>
<div class="cv-tr"><span>${verifiedBadge({ size: 34, color: BRAND.blue })}${esc(trust1)}</span><span>${lockBadge(34)}${COVER_SECURE}</span></div>
</div></body></html>`;
};

// 디지털 상품 파일(결제 뒤 내려받는 안내 이미지): 표지 카드와 같은 밝은 파란 머리, 본문은 밝게
const guideHtml = () => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><link rel="stylesheet" href="${base}/assets/css/site.css"><style>
html,body{margin:0;width:1000px;height:1400px;overflow:hidden;background:#F5F7FB}
.c{box-sizing:border-box;width:1000px;height:1400px;font-family:var(--sans);color:#0F1B3D;display:flex;flex-direction:column}
.hd{background:radial-gradient(110% 90% at 0% 0%,rgba(255,255,255,.24) 0,rgba(255,255,255,0) 48%),linear-gradient(140deg,#5A7BFF 0%,#2F55F3 50%,#1F3FD6 100%);color:#fff;padding:76px 84px 70px;text-align:center;border-radius:0 0 48px 48px}
.gw{display:grid;place-items:center;width:58px;height:58px;border-radius:16px;background:#FFFFFF}
.brand{display:flex;align-items:center;justify-content:center;gap:12px;font-weight:800;font-size:36px;letter-spacing:-.045em}
h1{font-family:var(--sans);font-weight:800;font-size:64px;line-height:1.25;letter-spacing:-.045em;margin:48px 0 0}
.lead{font-size:28px;line-height:1.6;color:#E3E9FF;margin:22px auto 0;max-width:720px;word-break:keep-all}
.bd{flex:1;display:flex;flex-direction:column;padding:56px 84px 64px}
ol{list-style:none;margin:0;padding:0;display:grid;gap:20px;counter-reset:s}
li{counter-increment:s;background:#fff;border:1px solid #DDE3EE;border-radius:16px;padding:30px 34px 30px 108px;position:relative;font-size:26px;line-height:1.6;color:#2B3654;word-break:keep-all}
li:before{content:counter(s);position:absolute;left:34px;top:30px;width:48px;height:48px;border-radius:50%;background:#2346E8;color:#fff;font-weight:800;font-size:25px;display:flex;align-items:center;justify-content:center}
li b{display:block;color:#0F1B3D;font-size:30px;margin-bottom:8px;letter-spacing:-.02em}
.foot{margin-top:auto;padding-top:28px;border-top:1px solid #DDE3EE;font-size:22px;line-height:1.7;color:#5B6478;text-align:center}
.foot b{color:#0F1B3D}
</style></head><body><div class="c"><div class="hd"><div class="brand"><span class="gw">${bookIcon(40)}</span><span>논문AI</span></div>
<h1>결제해 주셔서 감사합니다</h1><p class="lead">이제 기다리시면 돼요. 완성본은 메일로 보내 드려요.</p></div>
<div class="bd"><ol><li><b>결제가 확인되면 바로 시작해요</b>결제가 확인되면 바로 집필을 시작하고, 시작 안내와 예상 전달일을 메일로 보내 드려요.</li>
<li><b>논문AI에서 주문하지 않으셨다면</b>nonmunai.kr에서 주문서를 내 주세요. 결제할 때와 같은 이름·연락처로 내시면 이 결제와 연결해 드려요.</li>
<li><b>진행 상황과 완성본</b>단계가 바뀔 때마다 메일로 알려 드리고, 같은 전공 분야 박사의 최종 검수를 마친 완성본을 메일로 보내 드려요. 조회 비밀번호는 따로 정하지 않으셨다면 휴대전화 뒤 4자리예요.</li></ol>
<p class="foot"><b>문의</b> contact@skkc.co.kr · 성균관컨설팅 상담 채널<br>논문AI 운영 성균관컨설팅 · 사업자등록번호 272-32-01885</p></div></div></body></html>`;

const browser = await playwright.chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: 1 });
const loadFonts = (txt) => page.evaluate(async (t) => { await Promise.all([document.fonts.load('700 60px "Noto Serif KR"', t), document.fonts.load('700 26px "Pretendard Variable"', t), document.fonts.load('500 26px "Pretendard Variable"', t)]); await document.fonts.ready; }, txt);
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
for (const p of products) {
  if (ONLY && !ONLY.test(p.code)) { p.image = `img/${p.code}.jpg`; continue; }
  await page.setContent(imgHtml(p), { waitUntil: 'networkidle' });
  { const c = cover(p); await loadFonts(c.kicker + c.title.join('') + c.tag + p.name + cardLabel(p) + cardChips(p).map((x) => x[1]).join('') + '논문AI nonmunai.kr 0123456789,원% 정가 부가세 포함 기준 분량 마다 1단위 가격 Page 개 항목 논문AI 주문과 함께 한 번에 결제 전공 분야 박사 최종 검수 참고문헌 100% 실존 검증 · ' + PROMO_NAME + PROMO_SHORT + COVER_SECURE); }
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(out, 'img', `${p.code}.jpg`), type: 'jpeg', quality: 86 });
  p.image = `img/${p.code}.jpg`;
}
await page.setViewportSize({ width: 1000, height: 1400 });
await page.setContent(guideHtml(), { waitUntil: 'networkidle' });
await loadFonts('결제해 주셔서 감사합니다 논문AI 결제가 확인되면 바로 시작해요 논문AI에서 주문하지 않으셨다면 진행 상황과 완성본 문의 운영 성균관컨설팅');
await page.waitForTimeout(150);
await page.screenshot({ path: path.join(out, '논문AI-주문-안내.png'), type: 'png' });
await browser.close();
server.close();
fs.writeFileSync(path.join(out, 'products.json'), JSON.stringify(products, null, 1));
console.log(`imweb: 상품 ${products.length}개 (본 ${products.filter((p) => p.kind === 'main').length}, 옵션 ${products.filter((p) => p.kind === 'addon').length}, 추가 분량 ${products.filter((p) => p.kind === 'extra').length}, 맞춤 견적 ${products.filter((p) => p.kind === 'quote').length}, 1,000원 단위 ${products.filter((p) => p.kind === 'unit').length}) → ${out}`);
