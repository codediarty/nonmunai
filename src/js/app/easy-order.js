// 간편 신청서(2026-12-04 운영자 요청 '그냥 자유롭게 적을 수 있게, 파일 업로드도 선택, 필요 납기만 본인이 선택,
// 완전 단일가, 페이지는 고객이 고르게, 편하게 신청하게 요청사항만 구구절절')
// 논문 작성(분량과 관계없이 한 가격)·PPT 제작·무엇이든 요청 가운데 하나를 고르고, 요청사항은 길게 자유롭게 적는다.
// 고르는 것은 분량(논문 작성만, 금액은 그대로)과 받고 싶은 날뿐. 파일은 선택. 연락처는 결과물 받을 곳이라 받는다.
// 논문 작성·PPT는 결제 화면으로 바로, 무엇이든 요청은 담당자가 요청을 보고 금액과 결제 링크를 보낸다.
// 결제는 아임웹 결제 완료 메일로 자동 확인된다. 예전 한 화면 주문은 ?old=1, 단계별 신청서는 ?detail=1로 그대로 열린다.
import { submitOrder, ICON } from './wizard.js';
import { loadConfig, peekConfig } from './api.js';
import { computeQuote, findItem, etaDate, includesFor, DEFAULT_CATALOG, listPriceFor, offText } from '../core/pricing.js';
import { PAPER_TYPES } from '../core/kb.js';
import { $, $$, esc, store, debounce, url, toast } from '../ui/dom.js';
import { won } from '../core/render.js';
import { putBlob, delBlob, checkFile, MAX_FILES, extOf, fmtSize } from './files.js';

const KEY = 'draft:easy';
const REQ_MAX = 8000;
export const EASY_KINDS = [
  { v: 'write', code: 'P-WRITE', t: '논문 작성', sub: '분량과 관계없이 한 가격', name: '논문 작성', pages: true,
    ph: '예: 행정학 전공 학사 졸업논문이에요. 주제는 자유인데 지역 행정 쪽으로 써 주세요.\n학교 양식은 A4, 한글 파일, 40자 25행이에요(양식 파일을 올렸어요).\n교수님이 국내 논문 위주로 인용하고 서론-이론-방법-결과-결론 순서로 쓰라고 하셨어요.' },
  { v: 'fix', code: 'P-FIX', t: '수정·첨삭', sub: '원고 첨삭·교수님 피드백 반영', name: '수정·첨삭',
    ph: '예: 석사논문 3장을 교수님 의견대로 고쳐 주세요. 원고와 의견 메모를 올렸어요.\n문장도 자연스럽게 다듬어 주시고, 고친 곳은 표시해 주세요.' },
  { v: 'ppt', code: 'P-PPT', t: 'PPT 제작', sub: '발표 자료와 스크립트', name: '발표 PPT 제작',
    ph: '예: 석사 학위논문 심사 발표 자료예요. 발표 시간은 15분이고 20장 안팎으로 만들어 주세요.\n논문 파일을 올렸어요. 연구모형 그림과 결과 표가 잘 보이게 해 주세요.' },
  { v: 'custom', code: 'P-CUSTOM', t: '무엇이든 요청', sub: '연구계획서·설문·통계 등', name: '무엇이든 요청',
    ph: '예: 설문지를 만들고 응답 분석까지 맡기고 싶어요. 대상은 간호사 200명이에요.\n또는: 연구계획서를 써 주세요. 주제는 정했고 다음 주 금요일이 제출일이에요.' },
];
const DEF_PAGES = [15, 20, 30, 50, 80, 100, 130];
const DEF = { v: 1, kind: 'write', request: '', pages: '', due: '', files: [], links: [], contact: { name: '', email: '', phone: '' }, hp: '' };

let CONFIG = { catalog: null, settings: {} };
let S = null;
let ROOT = null;

const clone = (o) => JSON.parse(JSON.stringify(o));
const save = debounce(() => store.set(KEY, { ...S, saved: Date.now() }), 250);
const kind = () => EASY_KINDS.find((k) => k.v === S.kind) || EASY_KINDS[0];
const catalog = () => (CONFIG.catalog && findItem(CONFIG.catalog, kind().code) ? CONFIG.catalog : DEFAULT_CATALOG);
const itemOf = (k) => findItem(catalog(), k.code) || findItem(DEFAULT_CATALOG, k.code);
// 금액을 나중에 안내하는 일(가격표에서 무엇이든 요청을 견적형으로 돌려 둔 경우만). 2026-12-04부터 무엇이든 요청도 49,000원
const isQuote = () => { const it = itemOf(kind()); return !!(it && (it.quoteOnly || !it.price)); };
const hol = () => String((CONFIG.settings || {}).holidays || '').split(/[,\s]+/).filter(Boolean);
// 고를 수 있는 분량: 설정 easyPages(쉼표로 구분)가 있으면 그것
function pageList() {
  const raw = String((CONFIG.settings || {}).easyPages || '').split(/[,\s]+/).map(Number).filter((n) => n > 0 && n < 1000);
  return raw.length ? raw : DEF_PAGES;
}
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const korDay = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일(${'일월화수목금토'[d.getDay()]})`;
// 가장 빨리 받을 수 있는 날: 상품의 작업일(영업일) 뒤
function earliest() {
  const it = itemOf(kind());
  const days = Math.max(1, Number(it && it.days) || (isQuote() ? 2 : 3));
  return etaDate(new Date(), days, hol());
}

function quoteInput() {
  return { service: 'paper', paper: { typeId: 'master', task: S.kind, pages: S.kind === 'write' && S.pages ? Number(S.pages) : null }, addons: {} };
}
const quote = () => computeQuote(catalog(), quoteInput());

/* ------------------------------------------------------------------ 화면 */
function shell(root) {
  root.innerHTML = `<div class="qo eo">
<div class="qo-hero"><div class="wrap qo-hero-in"><h1 class="qo-h1">필요한 걸 편하게 적어 주세요</h1><p class="qo-lead">적어 주신 요청은 그대로 담당 박사에게 전달돼요. 고르는 건 받고 싶은 날뿐이에요.</p></div></div>
<div class="wrap qo-grid">
<form class="qo-form" id="eoForm" novalidate autocomplete="off">
<section class="qo-sec" data-sec="kind"></section>
<section class="qo-sec qo-sec-req" data-sec="req"></section>
<section class="qo-sec" data-sec="when"></section>
<section class="qo-sec" data-sec="files"></section>
<section class="qo-sec" data-sec="who"></section>
<input type="text" name="hp" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true" data-k="hp">
<div class="qo-go"><p class="qo-err" id="eoErr" role="alert"></p>
<button class="btn btn-primary btn-lg btn-block qo-submit" type="submit" id="eoSubmit"></button>
<p class="qo-safe">${ICON.check}<span id="eoSafe"></span></p>
<p class="qo-safe qo-secret">${ICON.shield}<span>작업은 이름 대신 주문번호로 하고, 전달 후 90일이 지나면 자료를 모두 지워요.</span></p></div>
</form>
<aside class="qo-side" aria-label="결제 금액"><div class="qo-side-in"><div class="qo-sum" id="eoSum"></div></div></aside>
</div>
<div class="qo-mbar" id="eoBar"></div>
</div>`;
}

const sec = (k) => $(`[data-sec="${k}"]`, ROOT);
const head = (title, opt = '') => `<h2 class="qo-h"><span class="qo-n"></span>${title}${opt ? `<span class="qo-h-opt">${opt}</span>` : ''}</h2>`;

function kindHtml() {
  return `${head('무엇을 맡기시나요?')}
<div class="qo-pkgs eo-kinds" role="radiogroup" aria-label="맡길 일">${EASY_KINDS.map((k) => {
    const it = itemOf(k);
    const on = S.kind === k.v;
    // 정가와 할인율(2026-12-07): 한 건 가격 위에 줄 그은 정가
    const list = it && !it.quoteOnly && it.price ? listPriceFor(it.code, it.price) : 0;
    const was = list ? `<span class="qo-pkg-was"><s class="num">${won(list)}</s><em>${offText(list, it.price, { short: true })}</em></span>` : '';
    const price = it && !it.quoteOnly && it.price ? `${was}<b class="eo-price num">${won(it.price)}</b>` : '<b class="eo-price">요청 보고 안내</b>';
    return `<label class="qo-pkg eo-kind${on ? ' is-on' : ''}"><input type="radio" name="eoKind" value="${k.v}"${on ? ' checked' : ''}><span class="qo-pkg-hd"><b>${esc(k.t)}</b></span>${price}<span class="eo-sub">${esc(k.sub)}</span></label>`;
  }).join('')}</div>`;
}

function reqHtml() {
  const k = kind();
  const help = {
    write: '주제, 전공, 학교 양식, 교수님 요청, 꼭 넣을 내용, 피하고 싶은 것까지 말하듯 길게 적어 주세요. 주제가 없으면 관심 분야만 적어도 돼요.',
    fix: '고칠 부분, 교수님이나 심사위원 의견, 학교 기준을 말하듯 적어 주세요. 고칠 원고와 의견 파일을 함께 올려 주세요(나중에 메일로 보내셔도 돼요).',
    ppt: '발표 종류와 시간, 원하는 장수, 꼭 넣을 그림이나 표를 말하듯 적어 주세요. 논문이나 원고 파일을 함께 올려 주시면 좋아요.',
    custom: '무엇을 맡기고 싶은지 말하듯 적어 주세요. 연구계획서, 설문지, 통계분석 무엇이든 한 건에 같은 가격이에요. 작업이 커서 금액이 더 들 때만 시작 전에 먼저 알려 드려요.',
  }[k.v];
  return `${head('요청사항<span class="req" aria-hidden="true">*</span>')}
<p class="qo-help">${help}</p>
<div class="field qo-req"><textarea class="textarea qo-req-ta eo-req" id="eoReq" rows="9" data-k="request" aria-required="true" maxlength="${REQ_MAX}" aria-label="요청사항" placeholder="${esc(k.ph)}">${esc(S.request)}</textarea>
<p class="qo-req-foot"><span>적은 그대로 담당자에게 전달돼요. 결제 뒤에 생각난 것은 안내 메일에 답장으로 보내 주세요.</span><span class="qo-req-n num${S.request.length > REQ_MAX * 0.9 ? ' is-near' : ''}" id="eoReqN">${reqCount()}</span></p></div>`;
}
const reqCount = () => `${S.request.length.toLocaleString('ko-KR')} / ${REQ_MAX.toLocaleString('ko-KR')}자`;

function whenHtml() {
  const min = earliest();
  const pages = kind().pages
    ? `<div class="field eo-pages"><span class="label" id="eoPagesL">분량 <span class="qo-opt">(금액은 그대로예요)</span></span>
<div class="qo-seg eo-seg" role="radiogroup" aria-labelledby="eoPagesL">${pageList().map((n) => `<label class="qo-seg-i${String(S.pages) === String(n) ? ' is-on' : ''}"><input type="radio" name="eoPages" value="${n}"${String(S.pages) === String(n) ? ' checked' : ''}>${n} Page</label>`).join('')}<label class="qo-seg-i${!S.pages ? ' is-on' : ''}"><input type="radio" name="eoPages" value=""${!S.pages ? ' checked' : ''}>잘 모르겠어요</label></div></div>`
    : '';
  return `${head(kind().pages ? '분량과 받고 싶은 날' : '받고 싶은 날')}
${pages}
<div class="field eo-due"><label class="label" for="eoDue">받고 싶은 날<span class="req">*</span></label>
<input class="input" id="eoDue" type="date" min="${ymd(min)}" data-k="due" value="${esc(S.due)}">
<p class="hint">가장 빠르면 <b>${korDay(min)}</b>까지 받으실 수 있어요${isQuote() ? '. 금액을 안내할 때 일정도 함께 알려 드려요' : ''}.</p></div>`;
}

// 자료는 한 칸에 무엇이든: SPSS 파일(sav·sps·spv)은 데이터 칸으로, 나머지는 참고 자료 칸으로 저장한다
const DATA_EXT = ['sav', 'sps', 'spv'];
const slotOf = (name) => (DATA_EXT.includes(extOf(name)) ? 'data' : 'materials');
function filesHtml() {
  const files = S.files || [];
  const link = (S.links || []).find((l) => l.slot === 'materials');
  return `${head('자료 파일', '선택')}
<div class="up" data-up="materials">
${files.length ? `<div class="up-hd"><b>올린 파일</b><span class="up-count">${files.length}개</span></div>` : ''}
<label class="drop" data-drop="materials"><input type="file" multiple data-file="materials"><span class="drop-ic">${ICON.up}</span><span class="drop-t">파일을 끌어 놓거나 <u>선택</u>하세요</span><span class="drop-h">원고, 학교 양식, 교수님 의견, 데이터 등 무엇이든. 파일당 20MB까지, 여러 개 올릴 수 있어요</span></label>
${files.length ? `<ul class="up-list">${files.map((f) => `<li class="up-item" data-fid="${f.id}"><span class="up-ic">${ICON.file}</span><span class="up-name">${esc(f.name)}</span><span class="up-size">${fmtSize(f.size)}</span><button type="button" class="up-del" data-del="${f.id}" aria-label="${esc(f.name)} 삭제">${ICON.x}</button></li>`).join('')}</ul>` : ''}
<div class="up-err" role="alert" data-err="materials"></div>
<details class="up-link"${link && link.url ? ' open' : ''}><summary>20MB가 넘는 파일은 링크로 보내기</summary><input class="input" type="url" placeholder="구글 드라이브·네이버 MYBOX 등 공유 링크" data-link="materials" value="${esc(link ? link.url : '')}"></details>
</div>`;
}

function whoHtml() {
  const terms = `<p class="consent-note">신청하면 <a href="${url('/terms/')}" target="_blank">이용약관</a>, <a href="${url('/privacy/')}" target="_blank">개인정보 처리방침</a>, <a href="${url('/refund/')}" target="_blank">환불 규정</a>에 동의한 것으로 봐요. 결과물은 연구를 돕는 참고 자료예요.</p>`;
  return `${head('결과물은 어디로 보내 드릴까요?')}
<div class="qo-contact">
<div class="field"><label class="label" for="eoName">이름<span class="req">*</span></label><input class="input" id="eoName" data-k="contact.name" maxlength="40" autocomplete="name" value="${esc(S.contact.name)}" placeholder="홍길동"></div>
<div class="field"><label class="label" for="eoPhone">휴대전화<span class="req">*</span></label><input class="input" id="eoPhone" data-k="contact.phone" type="tel" inputmode="tel" maxlength="20" autocomplete="tel" value="${esc(S.contact.phone)}" placeholder="010-0000-0000"></div>
<div class="field qo-mail"><label class="label" for="eoEmail">이메일<span class="req">*</span></label><input class="input" id="eoEmail" data-k="contact.email" type="email" maxlength="120" autocomplete="email" value="${esc(S.contact.email)}" placeholder="you@example.com"></div>
</div>
<p class="qo-note">진행 안내와 결과물을 이 메일로 보내 드려요. 결제 화면에는 이 연락처가 미리 채워져요. 주문 조회 비밀번호는 휴대전화 뒤 4자리예요.</p>
${terms}`;
}

function goLabel(q) { return isQuote() ? '요청 보내기' : `${won(q.total)} 결제하고 신청하기`; }

function summaryHtml(q) {
  const k = kind();
  const inc = includesFor(q.includes || [], S.kind === 'write' ? S.pages : null).filter((x) => !/^요청 내용을 확인한 뒤/.test(x));
  const due = S.due ? new Date(`${S.due}T12:00:00`) : null;
  const it = itemOf(k);
  const list = !isQuote() && it ? listPriceFor(it.code, q.total) : 0;
  return `<div class="qo-sum-hd"><span>${isQuote() ? '금액' : '결제 금액'}</span><span class="qo-sum-price">${isQuote() ? '<b>요청을 보고 안내</b>' : `${list ? `<s class="num">${won(list)}</s><em>${offText(list, q.total, { short: true })}</em>` : ''}<b class="num">${won(q.total)}</b>`}</span></div>
<p class="qo-sum-name"><b>${esc(k.name)}</b><span>${esc(k.sub)}${S.kind === 'write' && S.pages ? ` · ${esc(S.pages)} Page` : ''}</span></p>
${due && !isNaN(due) ? `<p class="qo-sum-eta">${ICON.check}<span><b>${korDay(due)}</b>까지 받기를 원하셨어요</span></p>` : ''}
${isQuote() ? '<p class="qo-sum-inc"><b>이렇게 진행돼요</b>요청을 확인해 금액과 일정을 메일로 먼저 알려 드려요 · 안내받은 금액을 결제하면 바로 시작해요</p>' : inc.length ? `<p class="qo-sum-inc"><b>포함</b>${inc.map((x) => esc(x)).join(' · ')}</p>` : ''}
<button class="btn btn-primary btn-lg btn-block" type="submit" form="eoForm">${goLabel(q)}</button>
${isQuote() ? '' : '<p class="qo-sum-pay"><span>카드</span><span>간편결제</span><span>계좌이체</span></p>'}`;
}

/* ------------------------------------------------------------------ 갱신 */
function number() {
  let n = 0;
  for (const s of $$('.qo-sec', ROOT)) {
    const el = s.querySelector('.qo-n');
    if (el && !s.hidden && s.innerHTML.trim()) el.textContent = String(++n);
  }
}

function renderAll() {
  for (const k of ['kind', 'req', 'when', 'files', 'who']) {
    const el = sec(k);
    el.innerHTML = { kind: kindHtml, req: reqHtml, when: whenHtml, files: filesHtml, who: whoHtml }[k]();
  }
  number();
  refreshPrice();
}

function refreshPrice() {
  const q = quote();
  $('#eoSum', ROOT).innerHTML = summaryHtml(q);
  $('#eoSubmit', ROOT).textContent = goLabel(q);
  $('#eoSafe', ROOT).textContent = isQuote() ? '지금은 결제하지 않아요. 금액을 확인하신 뒤에 결제하시면 돼요' : '회원가입 없이 카드·간편결제·계좌이체 · 결제가 확인되면 바로 작업을 시작해요';
  $('#eoBar', ROOT).innerHTML = `<span class="qo-bar-p">${isQuote() ? '<b>금액은 요청 보고 안내</b>' : `<b class="num">${won(q.total)}</b>`}<small>${esc(kind().name)}</small></span><button class="btn btn-primary" type="submit" form="eoForm">${isQuote() ? '요청 보내기' : '결제하고 신청하기'}</button>`;
}

function reqMeta() {
  const n = $('#eoReqN', ROOT);
  if (n) { n.textContent = reqCount(); n.classList.toggle('is-near', S.request.length > REQ_MAX * 0.9); }
}

/* ------------------------------------------------------------------ 파일 */
async function addFiles(zone, list) {
  const maxMB = Number((CONFIG.settings && CONFIG.settings.maxFileMB) || 20);
  const errs = [];
  for (const file of list) {
    const slot = slotOf(file.name);
    if ((S.files || []).length >= MAX_FILES) { errs.push(`한 주문에 ${MAX_FILES}개까지 올릴 수 있어요.`); break; }
    const er = checkFile(file, slot, maxMB);
    if (er) { errs.push(`${file.name}: ${er}`); continue; }
    if ((S.files || []).some((f) => f.slot === slot && f.name === file.name && f.size === file.size)) continue;
    const id = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    await putBlob(id, file);
    S.files = [...(S.files || []), { id, slot, name: file.name, size: file.size, type: file.type || '', ext: extOf(file.name) }];
  }
  save();
  const el = sec('files');
  el.innerHTML = filesHtml();
  number();
  if (errs.length) { const er = ROOT.querySelector(`[data-err="${zone}"]`); if (er) er.textContent = errs.join(' '); }
}

/* ------------------------------------------------------------------ 검사·제출 */
// [눈에 띄게 할 칸(선택자), 안내 문구]
export function easyProblem(s) {
  const c = s.contact || {};
  if (String(s.request || '').trim().length < 5) return ['#eoReq', '요청사항을 적어 주세요. 말하듯 편하게 적으시면 돼요.'];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.due || '')) return ['#eoDue', '받고 싶은 날을 골라 주세요.'];
  if (!(c.name || '').trim()) return ['#eoName', '이름을 적어 주세요.'];
  if ((c.phone || '').replace(/\D/g, '').length < 9) return ['#eoPhone', '휴대전화 번호를 확인해 주세요.'];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((c.email || '').trim())) return ['#eoEmail', '결과물을 받을 이메일 주소를 확인해 주세요.'];
  return null;
}

export function easyInput(s) {
  const pages = s.kind === 'write' && s.pages ? Number(s.pages) : null;
  return {
    common: { purpose: '', fieldId: 'other', fieldText: '', topicKnown: '', title: '', keywords: [], method: 'auto', due: s.due || '', outputFormat: 'docx', request: String(s.request || '').trim() },
    paper: { typeId: 'master', task: s.kind, pages, feedbackItems: null, hasToc: 'no', tocText: '', hasFormat: 'no', formatName: '', feedbackText: '', editScope: '', needsData: false },
    addons: {},
  };
}

function submit() {
  const errEl = $('#eoErr', ROOT);
  errEl.textContent = '';
  for (const x of $$('.is-invalid', ROOT)) x.classList.remove('is-invalid');
  if (S.due && S.due < ymd(earliest()) && !isQuote()) {
    // 가장 빠른 날보다 앞이면 다시 고르게 한다(며칠 전에 써 둔 신청서를 이어서 낼 때)
    S.due = '';
    const d = $('#eoDue', ROOT);
    if (d) d.value = '';
  }
  const er = easyProblem(S);
  if (er) {
    const [sel, msg] = er;
    const el = ROOT.querySelector(sel);
    errEl.textContent = msg;
    if (el) {
      el.classList.add('is-invalid');
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (el.focus) setTimeout(() => el.focus({ preventScroll: true }), 350);
    }
    toast(msg, { error: true });
    return;
  }
  if (S.hp) return;
  S.pin = S.contact.phone.replace(/\D/g, '').slice(-4);
  S.consents = { privacy: true, ethics: true, withdrawal: true, marketing: false };
  submitOrder({ service: 'paper', state: S, input: easyInput(S), design: null, quote: quote(), draftKey: KEY, payNow: !isQuote() });
}

/* ------------------------------------------------------------------ 시작 */
// 서비스 페이지·홈에서 넘어온 값: task(작업), type(논문 종류), title·prompt(주제) → 고를 일과 요청사항 첫 줄
function fromParams(params) {
  const task = params.get('task') || '';
  const lines = [];
  let k = '';
  if (task === 'ppt') k = 'ppt';
  else if (task === 'full') k = 'write';
  else if (['edit', 'feedback', 'fix'].includes(task)) {
    k = 'fix';
    const what = { edit: '원고 첨삭을 맡기고 싶어요.', feedback: '교수님 피드백 반영을 맡기고 싶어요.' }[task];
    if (what) lines.push(what);
  } else if (['proposal', 'custom', 'survey', 'stats', 'research'].includes(task)) {
    // 연구계획서·설문조사·통계분석도 무엇이든 요청 한 건(2026-12-04 운영자 요청 '설문·통계도 49,000원으로 맞춰')
    k = 'custom';
    const what = { proposal: '연구계획서 작성을 맡기고 싶어요.', survey: '설문조사를 맡기고 싶어요.', stats: '통계분석을 맡기고 싶어요.', research: '설문조사·통계분석을 맡기고 싶어요.' }[task];
    if (what) lines.push(what);
  }
  const type = PAPER_TYPES.find((t) => t.id === params.get('type'));
  if (type) lines.push(`논문 종류: ${type.label}`);
  const topic = (params.get('title') || params.get('prompt') || '').trim().slice(0, 300);
  if (topic) lines.push(`주제: ${topic}`);
  return { kind: k, text: lines.join('\n') };
}

export function startEasyOrder(root) {
  ROOT = root;
  CONFIG = peekConfig();
  const params = new URLSearchParams(location.search);
  const saved = store.get(KEY);
  S = clone(DEF);
  const link = fromParams(params);
  if (saved && saved.v === DEF.v) {
    if (!link.kind && !link.text) S = { ...S, ...saved, contact: { ...DEF.contact, ...(saved.contact || {}) } };
    else S.contact = { ...DEF.contact, ...(saved.contact || {}) };
  }
  if (link.kind) S.kind = link.kind;
  if (link.text && !S.request.includes(link.text)) S.request = `${link.text}\n${S.request}`.trim() + '\n';
  if (!EASY_KINDS.some((k) => k.v === S.kind)) S.kind = 'write';
  shell(root);
  renderAll();
  bind();
  loadConfig().then((c) => {
    if (!(c && c.catalog)) return;
    CONFIG = c;
    const kd = sec('kind');
    if (kd && !kd.contains(document.activeElement)) kd.innerHTML = kindHtml();
    const wh = sec('when');
    if (wh && !wh.contains(document.activeElement)) wh.innerHTML = whenHtml();
    number();
    refreshPrice();
  });
  window.addEventListener('pageshow', (e) => { if (e.persisted) refreshPrice(); });
}

function setPath(path, v) {
  const ks = path.split('.');
  let o = S;
  for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
  o[ks[ks.length - 1]] = v;
}

function bind() {
  const form = $('#eoForm', ROOT);
  form.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.link) {
      S.links = (S.links || []).filter((l) => l.slot !== t.dataset.link);
      if (t.value.trim()) S.links.push({ slot: t.dataset.link, url: t.value.trim() });
      save();
      return;
    }
    const k = t.dataset.k;
    if (!k || t.type === 'radio') return;
    setPath(k, t.value);
    t.classList.remove('is-invalid');
    save();
    if (k === 'request') reqMeta();
    if (k === 'due') refreshPrice();
  });
  form.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.name === 'eoKind') {
      S.kind = t.value;
      save();
      renderAll();
    } else if (t.name === 'eoPages') {
      S.pages = t.value;
      save();
      for (const l of $$('.eo-pages .qo-seg-i', ROOT)) l.classList.toggle('is-on', !!l.querySelector('input:checked'));
      refreshPrice();
    } else if (t.dataset.k === 'due') {
      S.due = t.value;
      save();
      refreshPrice();
    } else if (t.dataset.file) {
      await addFiles(t.dataset.file, Array.from(t.files || []));
      t.value = '';
    }
  });
  form.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.preventDefault();
      const id = del.dataset.del;
      S.files = (S.files || []).filter((x) => x.id !== id);
      await delBlob(id);
      save();
      sec('files').innerHTML = filesHtml();
      number();
    }
  });
  form.addEventListener('dragover', (e) => { const d = e.target.closest('[data-drop]'); if (d) { e.preventDefault(); d.classList.add('is-over'); } });
  form.addEventListener('dragleave', (e) => { const d = e.target.closest('[data-drop]'); if (d) d.classList.remove('is-over'); });
  form.addEventListener('drop', async (e) => {
    const d = e.target.closest('[data-drop]');
    if (!d) return;
    e.preventDefault(); d.classList.remove('is-over');
    await addFiles(d.dataset.drop, Array.from(e.dataTransfer.files || []));
  });
  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  form.addEventListener('focusout', (e) => {
    const t = e.target;
    if (t.id !== 'eoPhone') return;
    const d = t.value.replace(/[^0-9]/g, '');
    const v = d.length === 11 ? `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}` : d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : t.value;
    if (v !== t.value) { t.value = v; S.contact.phone = v; save(); }
  });
}
