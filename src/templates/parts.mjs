// 공통 섹션 조각
import { buildDesign, tocToText } from '../js/core/engine.js';
import { renderModelSVG } from '../js/core/model-svg.js';
import { DISPLAY_CATALOG, won, computeQuote, displayListFor, offText, daysText } from '../js/core/pricing.js';
import { esc, readLineHtml, factsHtml, tocHtml } from '../js/core/render.js';

// 참고 문헌(APA 7판) 한 줄: *기울임*은 <i>로, 주소는 새 창 링크로(한글 주소는 href만 인코딩). G*Power처럼 낱말 안의 별표는 그대로 둔다
const REF_ITALIC = /(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s,.;:()\-–]|$)/g;
export const refPlain = (s) => String(s).replace(REF_ITALIC, '$1$2');
export const refHtml = (s) => esc(String(s))
  .replace(REF_ITALIC, '$1<i>$2</i>')
  .replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${encodeURI(decodeURI(u))}" rel="noopener" target="_blank">${u}</a>`);
// 참고 문헌 목록(.prose 안에서 내어쓰기 목록으로 보인다). 가이드·도구·연구윤리 페이지가 함께 쓴다
export function refList(refs, { id = 'refs', title = '참고 문헌', note = '' } = {}) {
  return `<section class="g-refs" aria-labelledby="${id}"><h2 id="${id}">${esc(title)}</h2>${note ? `<p class="g-refs-note">${note}</p>` : ''}<ol class="g-refs-list">${refs.map((r) => `<li>${refHtml(r)}</li>`).join('')}</ol></section>`;
}

export function faqBlock(T, faq, { id = 'faq', title = '자주 묻는 질문', lead = '' } = {}) {
  return `<section class="sec" id="${id}" aria-labelledby="${id}-h"><div class="wrap-narrow">
<div class="sec-head"><h2 class="h-2" id="${id}-h">${esc(title)}</h2>${lead ? `<p>${lead}</p>` : ''}</div>
<div class="faq">${faq.map((f) => `<details><summary>${esc(f.q)}${T.icon('plus')}</summary><div class="ans">${f.html || esc(f.a)}</div></details>`).join('')}</div>
</div></section>`;
}

export function crumbs(T, list) {
  return `<nav class="crumbs" aria-label="현재 위치"><ol>${list.map((c, i) => i < list.length - 1 ? `<li><a href="${T.u(c[1])}">${esc(c[0])}</a></li>` : `<li aria-current="page">${esc(c[0])}</li>`).join('')}</ol></nav>`;
}

export function ctaBand(T, { title, text, primary, secondary, topic = false }) {
  return `<section class="cta-band"><div class="wrap cta-in">
<div class="cta-copy"><h2 class="h-2">${title}</h2>${text ? `<p>${text}</p>` : ''}</div>
${topic ? `<form class="cta-form" action="${T.u(topic === 'free' ? '/free/' : '/paper/new/')}" method="get"><label class="sr" for="ctaTopic">관심 주제나 키워드</label><input class="input" id="ctaTopic" name="${topic === 'free' ? 'title' : 'prompt'}" placeholder="관심 주제나 키워드를 입력하세요" autocomplete="off"><button class="btn btn-primary btn-lg" type="submit">${topic === 'free' ? '무료 설계 보기' : '논문 의뢰하기'}</button></form>`
    : `<div class="cta-actions">${primary ? `<a class="btn btn-primary btn-lg" href="${T.u(primary[1])}">${esc(primary[0])}</a>` : ''}${secondary ? `<a class="btn btn-ghost-inv btn-lg" href="${T.u(secondary[1])}">${esc(secondary[0])}</a>` : ''}</div>`}
</div></section>`;
}

export function item(code) { return DISPLAY_CATALOG.items.find((i) => i.code === code); }
export function price(code) { const it = item(code); return it ? won(it.price) : ''; }
// 소논문 추가 분량 문구(가격표로 계산): 예) "4쪽 추가마다 9,000원"
// 추가 분량 문구: 2026-12-04 단일가부터는 분량과 관계없이 같은 가격
export function shortExtra() { const s = item('P-SHORT-FULL'); return !s ? '' : Number(s.unitPrice) > 0 ? `${s.unitSize} Page 추가마다 ${won(s.unitPrice)}` : '분량과 관계없이 같은 가격'; }

// 상품 네 가지와 추가 수정은 이름 아래에 무엇이 같은 가격인지 한 줄로 적는다(2026-12-04 단일가)
const PT_NOTE = {
  'P-WRITE': '논문 종류·분량과 관계없이 한 가격',
  'P-FIX': '원고 첨삭·교수님 피드백 반영 모두',
  'P-PPT': '발표 자료·PDF·발표 스크립트',
  'P-CUSTOM': '연구계획서·설문지·통계분석 등 1건',
  'A-REVISION': '결과물을 받은 뒤 수정 1회 더',
};
export function priceTable(T, codes, { caption = '', compact = false } = {}) {
  const rows = codes.map((c) => {
    const it = item(c);
    if (!it) return '';
    const ul = it.unitLabel === '쪽' ? ' Page' : (it.unitLabel || '');
    const unit = it.baseUnits ? `기준 ${it.baseUnits}${ul}` : '';
    const list = displayListFor(c, it.price);
    return `<tr><th scope="row"><span class="pt-name">${esc(it.name)}</span>${PT_NOTE[c] ? `<span class="pt-unit">${PT_NOTE[c]}</span>` : it.task === 'feedback' || it.task === 'revise' ? `<span class="pt-unit">${compact ? '항목 수와 관계없이 한 가격' : '항목 수와 관계없이 일괄 반영 · 수정표 포함'}</span>` : unit && !(Number(it.unitPrice) > 0) ? '<span class="pt-unit">분량과 관계없이 한 가격</span>' : unit ? `<span class="pt-unit">${unit}${compact ? '' : ` · 추가 ${it.unitSize}${ul}당 ${won(it.unitPrice)}`}</span>` : ''}</th><td class="pt-days" data-days="${esc(c)}">${daysText(it)}</td><td class="pt-price num" data-price="${esc(c)}">${list ? `<s class="pt-list">${won(list)}</s>` : ''}${it.quoteOnly ? '별도 견적' : won(it.price)}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="price-table">${caption ? `<caption>${esc(caption)}</caption>` : ''}<thead><tr><th scope="col">상품</th><th scope="col">기본 납기</th><th scope="col">가격(부가세 포함)</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export const STATUS_STEPS = [
  ['접수 완료', '결제가 확인되면 주문이 접수되고 예상 전달일이 정해져요.'],
  ['자료 확인', '올려 주신 원고·양식·데이터를 확인하고, 빠진 자료가 있으면 바로 말씀드려요.'],
  ['작업 준비', '연구 설계와 작업 범위를 확정해요.'],
  ['작성·분석 진행', 'AI 집필과 통계분석을 진행해요.'],
  ['박사 검수', '같은 전공 분야의 박사가 설계, 문헌, 수치, 형식을 검수하고 바로잡아요.'],
  ['전달 완료', '주문 페이지에서 결과물을 내려받고 수정을 요청할 수 있어요.'],
];

export function statusTimeline(T, active = 3) {
  return `<ol class="tl" aria-label="주문 진행 단계">${STATUS_STEPS.map((s, i) => `<li class="tl-step${i < active ? ' is-done' : i === active ? ' is-now' : ''}"><span class="tl-dot" aria-hidden="true">${i < active ? T.icon('check') : ''}</span><span class="tl-txt"><b>${esc(s[0])}</b><small>${esc(s[1])}</small></span></li>`).join('')}</ol>`;
}

export const tocList = tocHtml;

export function demoDesign(title = '간호사의 직무스트레스가 이직의도에 미치는 영향: 회복탄력성의 매개효과') {
  return buildDesign({ title, typeId: 'master', start: '2026-11-02' });
}

export const demoFacts = factsHtml;

export function heroDemo(T) {
  const d = demoDesign();
  const examples = [
    '간호사의 직무스트레스가 이직의도에 미치는 영향: 회복탄력성의 매개효과',
    '대학생의 SNS 이용과 우울의 관계에서 자기효능감의 조절효과',
    '웃음치료 프로그램이 요양시설 노인의 우울에 미치는 효과',
    '호텔 종사원의 서비스품질이 고객만족과 재방문의도에 미치는 영향',
  ];
  const chip = ['간호사 직무스트레스', '대학생 SNS 이용', '웃음치료 프로그램', '호텔 서비스품질'];
  return `<div class="demo sheet sheet-stack" id="heroDemo" data-default="${esc(examples[0])}">
<div class="sheet-label"><strong>논문 설계 미리보기</strong><span class="demo-live"><i aria-hidden="true"></i>입력하는 즉시 계산</span></div>
<div class="demo-in">
<label class="demo-lab" for="demoTitle">논문 주제나 제목을 적어 보세요</label>
<textarea class="demo-input" id="demoTitle" rows="2" spellcheck="false">${esc(examples[0])}</textarea>
<div class="demo-chips" role="group" aria-label="예시 주제">${examples.map((e, i) => `<button type="button" class="chip" data-example="${esc(e)}">${esc(chip[i])}</button>`).join('')}</div>
</div>
<div class="demo-out" aria-live="polite">
<div class="demo-read" id="demoRead">${readLine(d)}</div>
<div class="demo-model" id="demoModel">${renderModelSVG(d.model, { compact: true })}</div>
<div id="demoFacts">${demoFacts(d)}</div>
<div class="demo-toc" id="demoToc">${tocList(d.toc, { limit: 9 })}</div>
</div>
<div class="demo-foot"><a class="btn btn-primary btn-block" id="demoGo" href="${T.u('/paper/new/')}?title=${encodeURIComponent(examples[0])}">이 설계로 의뢰하기</a><p class="tiny muted">설계 미리보기는 무료예요. 의뢰하기 전까지는 비용이 전혀 들지 않아요.</p></div>
</div>`;
}

export const readLine = readLineHtml;

export { tocToText };

// 논문 완성 가격 카드(소논문·학사·학술지·석사·박사): 고르기만 하면 그 종류로 주문서가 열린다. 정가와 할인 표시(온라인 단독가)를 함께 보여 준다(동작은 js/app/tiers.js)
// 포함 내용은 다섯 종류가 같아서 카드마다 반복하지 않고 카드 아래 한 줄로 모은다
export const fullQuote = (typeId, pages) => computeQuote(DISPLAY_CATALOG, { service: 'paper', paper: { typeId, task: 'full', pages } });
const wonNum = (n) => Math.round(Number(n) || 0).toLocaleString('ko-KR');
export const TIERS = [
  { kind: '소논문', pages: 15, typeId: 'short', info: ['/ai-thesis/', 'AI 논문 자동작성 안내'], desc: '수업 과제, 학회 발표', cta: '소논문 의뢰하기' },
  { kind: '학사 졸업논문', pages: 30, typeId: 'bachelor', info: ['/thesis-writing/', '졸업논문 작성 안내'], desc: '학부 졸업 요건에 맞춰', cta: '졸업논문 의뢰하기' },
  { kind: '학술지 투고논문', pages: 20, typeId: 'journal', info: ['/journal-paper/', '학술지 논문 작성 안내'], desc: 'KCI 투고 형식, 국문·영문 초록', cta: '학술지 논문 의뢰하기' },
  { kind: '석사학위논문', pages: 80, typeId: 'master', info: ['/master-thesis/', '석사논문 작성 안내'], featured: true, desc: '연구 설계부터 결론까지', cta: '석사논문 의뢰하기' },
  { kind: '박사학위논문', pages: 130, typeId: 'doctor', info: ['/dissertation/', '박사논문 작성 안내'], desc: '장별 집필 계획까지', cta: '박사논문 의뢰하기' },
];
export const TIER_INCLUDES = ['실존 참고문헌과 본문 인용(APA 7판)', '전공 분야 박사 최종 검수', '수정 1회', '한글·워드·PDF로 전달'];

function tierCard(T, { kind, pages, typeId, desc, featured = false, cta, info }) {
  const q = fullQuote(typeId, pages);
  const code = q.lines[0] ? q.lines[0].code : '';
  const list = displayListFor(code, q.total);
  const href = `${T.u('/paper/new/')}?${new URLSearchParams({ type: typeId, task: 'full' })}`;
  return `<article class="tier${featured ? ' is-featured' : ''}" data-tier="${typeId}" data-pages="${pages}">
<div class="tier-hd"><h3 class="tier-name">${esc(kind)}<span class="tier-pg num">${pages} Page</span></h3>${featured ? '<span class="tier-flag">가장 많이 선택</span>' : ''}</div>
<p class="tier-desc">${esc(desc)}</p>
<div class="tier-buy"><p class="tier-was"${list ? '' : ' hidden'}><s class="num" data-tier-list>${list ? `${wonNum(list)}원` : ''}</s><em class="num" data-tier-off>${list ? offText(list, q.total, { short: true }) : ''}</em></p>
<p class="tier-price"><b class="num" data-tier-total>${wonNum(q.total)}</b>원</p></div>
<a class="btn ${featured ? 'btn-primary' : 'btn-dark'} btn-block tier-go" href="${href}">${esc(cta)}</a>
${info ? `<a class="tier-more" href="${T.u(info[0])}">${esc(info[1])}</a>` : ''}
</article>`;
}

// 가격판(2026-12-04 운영자 요청 '간결하게, 있어 보이게'): 가격이 두 가지라는 것을 그대로 보여 준다.
// 왼쪽 남색 판은 논문 작성(종류·분량과 관계없이 한 가격), 오른쪽은 그 밖의 모든 일(한 건에 같은 가격)과 맡길 일 목록.
// 누르면 간편 신청서가 그 일로 열린다. 금액은 가격표(P-WRITE·P-FIX·P-PPT·P-CUSTOM)에서 읽고, 운영 가격은 tiers.js가 data-code로 다시 채운다.
// 오른쪽 목록 가운데 대표 금액(P-FIX)과 다른 금액이 생기면 그 줄에만 금액을 따로 적는다
export const EASY = [
  { code: 'P-WRITE', task: 'write', name: '논문 작성', desc: '석사·박사·학사·소논문·학술지' },
  { code: 'P-FIX', task: 'fix', name: '수정·첨삭', desc: '원고 첨삭, 교수님·심사 의견 반영' },
  { code: 'P-PPT', task: 'ppt', name: 'PPT 제작', desc: '심사 발표 자료와 발표 스크립트' },
  { code: 'P-CUSTOM', task: 'research', name: '설문조사·통계분석', desc: '설문지, 응답 분석, SPSS 통계' },
  { code: 'P-CUSTOM', task: 'custom', name: '무엇이든 요청', desc: '연구계획서 등 그 밖의 일' },
];
const numOf = (code) => { const it = item(code); return it ? won(it.price).replace('원', '') : ''; };
// 정가와 할인율(2026-12-07 운영자 요청 '정가 50만 원, 나머지는 20만 원인데 할인으로'): 큰 가격 위에 줄 그은 정가와 할인 표시
const pbWas = (code) => { const it = item(code); const l = it ? displayListFor(code, it.price) : 0; return l ? `<span class="pb-was"><span>정가</span><s class="num">${won(l)}</s><em class="num">${offText(l, it.price)}</em></span>\n` : ''; };
const wasList = (code) => { const it = item(code); const l = it ? displayListFor(code, it.price) : 0; return l ? `<s class="num">${won(l)}</s> ` : ''; };
// 신청서에서 고를 수 있는 분량(서버 설정 easyPages 기본값과 같게)
const PAGE_CHOICES = [15, 20, 30, 50, 80, 100, 130];
export function easyCards(T, { trust = true } = {}) {
  const go = (task) => `${T.u('/paper/new/')}?task=${task}`;
  const base = item('P-FIX');
  const rows = EASY.slice(1).map((e) => {
    const it = item(e.code);
    const own = it && base && Number(it.price) !== Number(base.price) ? `<span class="pb-row-p"><b class="num" data-code="${e.code}">${numOf(e.code)}</b>원</span>` : '';
    return `<li><a class="pb-row" href="${go(e.task)}" data-easy="${e.code}"><span class="pb-row-t"><b>${esc(e.name)}</b><small>${esc(e.desc)}</small></span>${own}${T.icon('arrow-right')}</a></li>`;
  }).join('');
  return `<div class="pb">
<a class="pb-main" href="${go('write')}" data-easy="P-WRITE">
<span class="pb-k">논문 작성</span>
${pbWas('P-WRITE')}<span class="pb-price"><b class="num" data-code="P-WRITE">${numOf('P-WRITE')}</b>원</span>
<span class="pb-note">석사·박사·학사·소논문·학술지 모두 같은 가격이에요.</span>
<span class="pb-pages"><span class="pb-pages-k">분량(Page)은 고르기만 하면 돼요</span><span class="pb-chips">${PAGE_CHOICES.map((n) => `<span class="num">${n}</span>`).join('')}</span></span>
<ul class="pb-inc">${TIER_INCLUDES.map((x) => `<li>${T.icon('check')}<span>${esc(x)}</span></li>`).join('')}</ul>
<span class="pb-go">논문 작성 신청하기${T.icon('arrow-right')}</span>
</a>
<div class="pb-side">
<div class="pb-side-hd"><span class="pb-k">그 밖의 모든 일</span>
${pbWas('P-FIX')}<span class="pb-price"><b class="num" data-code="P-FIX">${numOf('P-FIX')}</b>원</span>
<span class="pb-note">무엇을 맡기든 한 건에 같은 가격이에요.</span></div>
<ul class="pb-list">${rows}</ul>
</div>
</div>
<p class="pb-foot">결과물을 받은 뒤 수정이 더 필요하면 추가 수정 1회 ${wasList('A-REVISION')}<b class="num" data-code="A-REVISION">${numOf('A-REVISION')}</b>원이에요. 일이 커서 금액이 더 들 때만 시작 전에 먼저 알려 드려요. 모든 가격은 부가세 포함이에요.</p>${trust ? `
<ul class="pb-trust">
<li>${T.icon('timer')}요청사항만 적는 1분 신청, 회원가입 없음</li>
<li>${T.icon('credit-card')}카드·간편결제·계좌이체</li>
<li>${T.icon('calendar-check')}받고 싶은 날 직접 선택</li>
</ul>` : ''}`;
}

export function pageTiers(T) {
  return `<div class="tiers">
${TIERS.map((t) => tierCard(T, t)).join('\n')}
</div>
<p class="tier-all"><b>모든 논문에 들어 있어요</b>${TIER_INCLUDES.map((x) => `<span>${T.icon('check')}${esc(x)}</span>`).join('')}</p>
<ul class="tier-trust">
<li>${T.icon('timer')}1분 주문, 회원가입 없음</li>
<li>${T.icon('credit-card')}카드·간편결제·계좌이체</li>
<li>${T.icon('receipt-text')}부가세 포함</li>
</ul>`;
}

// 큼직한 상품 구성: 고객에게는 '무엇을 맡길지' 다섯 갈래로만 보여 준다.
// 세부 상품 코드(가격표·결제 상품)는 그대로 두고, 고르는 단위만 크게 묶는다. 가격은 가격표에서 읽는다.
// levels: [이름, 상품 코드, 추천 표시(신청서에서 이미 추천하는 단계만)]. 일반 연구보고서·청소년 탐구논문·개인 관심연구와 심화 분석, 학습용 시뮬레이션,
// 추가 분량 단위 같은 세부 상품은 목록에 따로 내세우지 않고 주문서에서 고르면 금액이 자동으로 계산된다.
export const LINEUP = [
  { key: 'proposal', icon: 'clipboard-list', name: '연구계획서 작성', desc: '계획서 심사에서 받을 질문에 답할 수 있게 연구 목적, 이론, 방법, 일정을 정리해 드려요.', levels: [['학사', 'P-BACHELOR-PROP'], ['석사', 'P-MASTER-PROP'], ['박사', 'P-DOCTOR-PROP']], href: '/paper/new/?task=proposal', cta: '연구계획서 의뢰하기', info: '/research-proposal/' },
  { key: 'edit', icon: 'file-pen-line', name: '논문 첨삭·교정', desc: '이미 쓴 원고의 맞춤법과 문장을 다듬고 고친 곳을 표시해 드려요. 더 손봐야 할 작업은 원고를 보고 금액을 먼저 알려 드려요.', levels: [['학사', 'P-BACHELOR-EDIT'], ['학술지', 'P-JOURNAL-EDIT'], ['석사', 'P-MASTER-EDIT'], ['박사', 'P-DOCTOR-EDIT']], href: '/paper/new/?task=edit', cta: '첨삭 의뢰하기', info: '/thesis-editing/' },
  { key: 'feedback', icon: 'message-square-text', name: '교수님 피드백 반영', desc: '의견이 몇 개든 한 가격으로 모두 반영하고, 무엇을 고쳤는지 수정표로 정리해 드려요.', levels: [['학사', 'P-BACHELOR-FB'], ['학술지', 'P-JOURNAL-FB'], ['석사·박사', 'P-MASTER-FB']], href: '/paper/new/?task=feedback', cta: '피드백 반영 의뢰하기', info: '/professor-feedback/' },
  { key: 'survey', icon: 'list-checks', name: '설문조사', desc: '설문지 작성부터 온라인 설문, 결과 정리와 통계 해석까지 한 번에 맡길 수 있어요.', levels: [['원스톱(작성부터 해석까지)', 'S-FULL', true], ['설문지 작성', 'S-NEW']], href: '/survey/new/', cta: '설문조사 의뢰하기', info: '/survey/' },
  { key: 'stats', icon: 'chart-column', name: '통계분석', desc: '데이터만 올리면 주제에 맞는 분석 방법을 정해 APA 통계표와 결과 해석까지 드려요.', levels: [['기본형', 'T-BASIC'], ['표준형(결과 해석)', 'T-INTERP', true], ['연구결과 작성까지', 'T-CHAPTER']], href: '/statistics/new/', cta: '통계분석 의뢰하기', info: '/statistics/' },
];
// 필요할 때만 더하는 옵션(한 줄로만 안내)
export const LINEUP_OPTIONS = [['우선 처리', 'A-PRIORITY'], ['학교·학술지 양식 적용', 'A-FORMAT'], ['추가 수정 1회', 'A-REVISION'], ['심사 발표 PPT·PDF', 'A-PPT']];
// 상품 묶음의 시작 가격(목록에 보이는 단계 가운데 가장 낮은 값)
export function lineupFrom(l) { const ps = l.levels.map(([, c]) => item(c)).filter(Boolean).map((x) => x.price); return ps.length ? Math.min(...ps) : 0; }

export function lineupCards(T, { keys = null, help = false } = {}) {
  const list = keys ? LINEUP.filter((l) => keys.includes(l.key)) : LINEUP;
  return `<div class="lu-grid">${list.map((l) => {
    const from = lineupFrom(l);
    const one = l.levels.length === 1;
    const lv = l.levels.map(([n, c, rec]) => { const it = item(c); return it ? `<li${rec ? ' class="is-rec"' : ''}><span>${esc(n)}${rec ? '<em>추천</em>' : ''}</span><b class="num" data-price="${esc(c)}">${it.quoteOnly ? '별도 견적' : won(it.price)}</b></li>` : ''; }).join('');
    return `<article class="lu" id="lu-${l.key}">
<div class="lu-hd"><span class="lu-ic">${T.icon(l.icon)}</span><h3 class="lu-name">${esc(l.name)}</h3></div>
<p class="lu-desc">${esc(l.desc)}</p>
<p class="lu-from"><b class="num">${won(from).replace('원', '')}</b>원${one ? '' : '부터'}</p>
<ul class="lu-lv">${lv}</ul>
<a class="btn btn-dark btn-block lu-go" href="${T.u(l.href)}">${esc(l.cta)}</a>
${l.info ? `<a class="lu-more" href="${T.u(l.info)}">자세히 보기</a>` : ''}
</article>`;
  }).join('\n')}${help ? `
<article class="lu lu-help">
<div class="lu-hd"><span class="lu-ic">${T.icon('compass')}</span><h3 class="lu-name">무엇을 맡길지 모르겠다면</h3></div>
<p class="lu-desc">지금 어디서 막혔는지만 알려 주세요. 주제 선정, 계획서, 설문과 통계, 원고, 심사 대응 가운데 막힌 단계부터 정리해 필요한 것만 안내해 드려요.</p>
<div class="lu-help-go"><a class="btn btn-dark btn-block" href="${T.u('/consulting/')}">논문 컨설팅 보기</a><a class="btn btn-ghost btn-block" href="${T.u('/free/')}">무료 논문 설계 먼저 보기</a></div>
</article>` : ''}</div>`;
}

export function lineupOptions(T) {
  return `<p class="lu-opts"><b>필요하면 더할 수 있어요</b>${LINEUP_OPTIONS.map(([n, c]) => { const it = item(c); return it ? `<span>${esc(n)} <i class="num" data-price="${esc(c)}">${won(it.price)}</i></span>` : ''; }).join('')}</p>`;
}

// 참고문헌 실존 검증 배지: 파란 인증 마크(가장자리가 물결진 원 + 흰 체크)
export function verifiedBadge({ size = 40, color = '#2346E8', cls = 'vbadge' } = {}) {
  const pts = [];
  for (let i = 0; i < 24; i++) {
    const a = (Math.PI * 2 * i) / 24 - Math.PI / 2;
    const r = i % 2 ? 15.4 : 18.2;
    pts.push(`${(20 + r * Math.cos(a)).toFixed(2)},${(20 + r * Math.sin(a)).toFixed(2)}`);
  }
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true" focusable="false"><polygon points="${pts.join(' ')}" fill="${color}" stroke="${color}" stroke-width="2.6" stroke-linejoin="round"/><path d="M13.2 20.4l4.6 4.6 9-9.4" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
export function verifiedCard({ title = '참고문헌 100% 실존 검증', sub = 'DOI · KCI · RISS 원문과 한 편씩 대조', cls = '' } = {}) {
  return `<div class="vcard${cls ? ` ${cls}` : ''}">${verifiedBadge({ size: 40 })}<span><b>${esc(title)}</b><small>${esc(sub)}</small></span></div>`;
}
