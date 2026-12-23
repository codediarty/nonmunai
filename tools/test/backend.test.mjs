// Apps Script 백엔드 API 테스트 (gas-mock 에뮬레이터 위에서 실제 Code.gs 실행)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createGasEnv } from '../gas-mock/index.mjs';
import { DEFAULT_CATALOG, computeQuote } from '../../src/js/core/pricing.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
execFileSync(process.execPath, [path.join(root, 'tools/build-backend.mjs')], { stdio: 'ignore' });
const CODE = fs.readFileSync(path.join(root, 'backend/dist/Code.gs'), 'utf8');

export const tests = [];
const t = (name, fn) => tests.push({ name, fn });

const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(300, 7)]).toString('base64');
const XLSX = DOCX;
const PDF = Buffer.from('%PDF-1.4\n% test\n1 0 obj<<>>endobj\n').toString('base64');
const EXE = Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.alloc(100, 1)]).toString('base64');
const CONSENTS = { privacy: true, ethics: true, withdrawal: true, marketing: false };
const CONTACT = { name: '김연구', email: 'kim@example.com', phone: '010-1234-5678' };

export function makeEnv({ now = '2026-11-02T10:00:00+09:00', toss = null } = {}) {
  let env;
  const fetchHandler = (url, params) => {
    if (url.startsWith('https://ntfy.sh')) return { code: 200, body: '{}', headers: {} };
    const m = url.match(/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^?]+)/);
    if (m && params.method === 'delete') {
      const id = decodeURIComponent(m[1]);
      env.state.drive.files.delete(id);
      env.state.drive.folders.delete(id);
      return { code: 204, body: '', headers: {} };
    }
    if (url.startsWith('https://api.tosspayments.com/')) {
      if (toss) return toss(url, params);
      return { code: 401, body: JSON.stringify({ code: 'UNAUTHORIZED', message: 'no key' }), headers: {} };
    }
    return { code: 404, body: 'not found', headers: {} };
  };
  env = createGasEnv({ now, ownerEmail: 'owner@skkc.test', mailQuota: 100, fetchHandler, webAppUrl: 'https://script.google.com/macros/s/TEST/exec' });
  env.load(CODE, 'Code.gs');
  const r = env.call('setup');
  const post = (action, payload = {}) => {
    const res = env.doPost({ action, ...payload });
    assert.ok(res.json, `${action}: JSON 응답이 아닙니다: ${res.text.slice(0, 200)}`);
    return res.json;
  };
  const ok = (action, payload) => {
    const j = post(action, payload);
    assert.equal(j.ok, true, `${action} 실패: ${j.error} ${j.message}`);
    return j;
  };
  const fail = (action, payload, code) => {
    const j = post(action, payload);
    assert.equal(j.ok, false, `${action}이 실패해야 하는데 성공했습니다`);
    if (code) assert.equal(j.error, code, `${action}: 오류 코드 ${j.error} (${j.message})`);
    return j;
  };
  const login = () => ok('adminLogin', { password: r.password }).adminToken;
  return { env, setup: r, post, ok, fail, login };
}

function paperOrder(x, { task = 'full', typeId = 'master', extra = {} } = {}) {
  const input = { common: { fieldId: 'edu', title: '중학생의 학업 스트레스가 학교적응에 미치는 영향: 자기효능감의 매개효과', keywords: [], method: 'auto', due: '' }, paper: { typeId, task, ...extra }, addons: {} };
  const q = computeQuote(DEFAULT_CATALOG, { service: 'paper', paper: input.paper, addons: input.addons });
  const r = x.ok('createOrder', { service: 'paper', input, contact: CONTACT, pin: '2468', consents: CONSENTS, design: { title: input.common.title, designLabel: '매개효과 모형' }, clientQuote: { total: q.total } });
  return { ...r, clientTotal: q.total };
}

t('setup: 시트·폴더·트리거를 만들고 관리자 비밀번호를 운영자 메일로 보냄', () => {
  const x = makeEnv();
  assert.ok(x.setup.spreadsheetUrl);
  assert.match(x.setup.password, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  const mail = x.env.state.mails.find((m) => /관리자 설정 완료/.test(m.subject));
  assert.ok(mail, '설정 메일이 없습니다');
  assert.ok(mail.htmlBody.includes(x.setup.password));
  assert.deepEqual(x.env.state.triggers.map((tr) => tr.handler || tr.handlerFunction).sort(), ['dailyDigest', 'hourlyJob']);
  // 두 번 실행해도 비밀번호가 바뀌지 않음
  const again = x.env.call('setup');
  assert.equal(again.password, null);
  x.ok('ping');
  const cfg = x.ok('config');
  assert.ok(cfg.catalog.items.length > 30);
  assert.equal(cfg.settings.skkcEnabled, 'true');
  assert.equal(cfg.settings.ADMIN_HASH, undefined);
});

t('주문서 검증: 필수 동의·연락처·비밀번호', () => {
  const x = makeEnv();
  const base = { service: 'paper', input: { common: {}, paper: { typeId: 'master', task: 'full' } }, contact: CONTACT, pin: '2468', consents: CONSENTS };
  x.fail('createOrder', { ...base, consents: { privacy: true, ethics: true } }, 'invalid');
  x.fail('createOrder', { ...base, consents: { ethics: true, withdrawal: true } }, 'invalid');
  x.fail('createOrder', { ...base, contact: { ...CONTACT, email: 'bad' } }, 'invalid');
  x.fail('createOrder', { ...base, pin: '12' }, 'invalid');
  x.fail('createOrder', { ...base, hp: 'bot' }, 'bad_request');
  x.fail('createOrder', { ...base, service: 'nope' }, 'bad_request');
  const r = x.ok('createOrder', base);
  assert.match(r.orderNo, /^NA\d{6}-[A-Z0-9]{4}$/);
});

t('서버 가격이 화면 가격과 같고 위조된 금액은 무시됨', () => {
  const x = makeEnv();
  const input = { common: { fieldId: 'edu' }, paper: { typeId: 'master', task: 'full', pages: 85 }, addons: { priority: true, revisions: 1 } };
  const q = computeQuote(DEFAULT_CATALOG, { service: 'paper', paper: input.paper, addons: input.addons });
  const r = x.ok('createOrder', { service: 'paper', input, contact: CONTACT, pin: '2468', consents: CONSENTS, clientQuote: { total: 1000 } });
  assert.equal(r.quote.total, q.total);
  const o = x.ok('getOrder', { orderNo: r.orderNo, token: r.token }).order;
  assert.equal(o.amount, q.total);
  const logs = x.env.sheetValues(x.env.findSpreadsheetByName('논문AI 운영 시트').getId(), '로그');
  assert.ok(logs.some((row) => row[1] === 'price_mismatch'));
});

t('파일: 형식·내용 검사, 필수 자료 없으면 제출 불가', () => {
  const x = makeEnv();
  const r = paperOrder(x, { task: 'edit' });
  const auth = { orderNo: r.orderNo, token: r.token };
  x.fail('submitOrder', auth, 'missing_files');
  x.fail('uploadFile', { ...auth, slot: 'manuscript', name: 'virus.exe', mime: 'application/octet-stream', data: EXE }, 'file_type');
  x.fail('uploadFile', { ...auth, slot: 'manuscript', name: 'fake.docx', mime: 'application/msword', data: EXE }, 'file_content');
  x.fail('uploadFile', { ...auth, slot: 'manuscript', name: 'fake.pdf', mime: 'application/pdf', data: DOCX }, 'file_content');
  const up = x.ok('uploadFile', { ...auth, slot: 'manuscript', name: '원고 초안.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX });
  assert.equal(up.file.slot, 'manuscript');
  const sub = x.ok('submitOrder', auth);
  assert.equal(sub.order.status, 'pending_payment');
  assert.equal(sub.order.amountDue, 49000);
  // 다른 주문 토큰으로는 볼 수 없음
  const r2 = paperOrder(x);
  x.fail('getOrder', { orderNo: r.orderNo, token: r2.token }, 'forbidden');
});

t('주문 흐름: 제출 → 결제 완료 알림 → 작성·분석 진행 → 결과 전달 → 내려받기 → 수정 요청', () => {
  const x = makeEnv();
  const r = paperOrder(x);
  const auth = { orderNo: r.orderNo, token: r.token };
  const sub = x.ok('submitOrder', auth).order;
  assert.equal(sub.status, 'pending_payment');
  assert.ok(x.env.state.mails.some((m) => m.to.includes(CONTACT.email) && /주문서가 접수/.test(m.subject)), '고객 접수 메일 없음');
  assert.ok(x.env.state.mails.some((m) => m.to.includes('contact@skkc.co.kr') && /신규 주문/.test(m.subject)), '운영자 알림 없음');
  // 고객이 성균관컨설팅 결제 후 "결제를 마쳤어요"
  const pay = sub.payments.find((p) => p.status === 'requested');
  const cl = x.ok('claimPayment', { ...auth, method: 'skkc', payerName: '김연구', paymentId: pay.id }).order;
  assert.equal(cl.status, 'in_progress');
  assert.ok(cl.eta, '예상 전달일 없음');
  assert.equal(cl.queuePosition, 1);
  assert.ok(cl.timeline.some((h) => h.status === 'in_progress' && /예상 전달일/.test(h.message)));
  // 관리자: 결제 확인 목록에 보이고 확인 처리
  const token = x.login();
  const dash = x.ok('adminDashboard', { adminToken: token });
  assert.equal(dash.claims.length, 1);
  assert.equal(dash.queue.length, 1);
  assert.equal(dash.claims[0].claimRef, '김연구');
  const beforePaid = x.env.state.mails.length;
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: r.orderNo, paymentId: pay.id });
  let ao = x.ok('adminGetOrder', { adminToken: token, orderNo: r.orderNo }).order;
  assert.equal(ao.payStatus, 'paid');
  // 결제 확인 메일에 납기 안심 안내(2026-12-07): 예정일 안에 전달, 예상 전달일 날짜
  const paidMail = x.env.state.mails.slice(beforePaid).find((m) => m.to.includes(CONTACT.email) && /결제가 확인/.test(m.subject));
  assert.ok(paidMail, '결제 확인 메일 없음');
  assert.ok(/예정일 안에 전달해 드려요/.test(paidMail.htmlBody) && /까지<\/b>|<\/b>까지/.test(paidMail.htmlBody), '결제 확인 메일에 납기 안심 안내 없음');
  // 진행 중 주문에 따로 보내는 납기 안심 메일(assure)
  const beforeAssure = x.env.state.mails.length;
  x.env.call('mailCustomer_', x.env.call('findOrder_', r.orderNo), 'assure');
  const am = x.env.state.mails.slice(beforeAssure).find((m) => m.to.includes(CONTACT.email));
  assert.ok(am && /예정일 안에 결과물을 전달해 드려요/.test(am.subject) && am.subject.includes(r.orderNo), '납기 안심 메일 제목');
  assert.ok(/예상 전달일/.test(am.htmlBody) && /최종 검수/.test(am.htmlBody), '납기 안심 메일 본문');
  assert.equal(ao.paidAmount, r.clientTotal);
  assert.equal(ao.contact.email, CONTACT.email);
  assert.equal(ao.workStartedAt, '');
  // 결과물 올리기(착수 자동 기록) → 전달
  const res = x.ok('adminUploadResult', { adminToken: token, orderNo: r.orderNo, name: '논문 초안 v1.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX });
  assert.equal(res.file.name, '논문 초안 v1.docx');
  assert.ok(res.order.workStartedAt, '착수 기록 없음');
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: r.orderNo, status: 'delivered' });
  assert.ok(x.env.state.mails.some((m) => m.to.includes(CONTACT.email) && /결과물이 전달/.test(m.subject)));
  const o = x.ok('getOrder', auth).order;
  assert.equal(o.status, 'delivered');
  assert.equal(o.files.results.length, 1);
  assert.ok(o.filesExpireAt);
  assert.ok(o.revisionUntil);
  assert.equal(o.allow.revision, true);
  assert.equal(o.contact.email, 'ki***@example.com');
  const f = o.files.results[0];
  const dl = x.ok('downloadFile', { orderNo: r.orderNo, fileId: f.id, ticket: f.ticket });
  assert.equal(dl.data, DOCX);
  x.fail('downloadFile', { orderNo: r.orderNo, fileId: f.id, ticket: 'forged' }, 'forbidden');
  // 수정 요청(포함 1회)
  const rv = x.ok('addMessage', { ...auth, type: 'revision', text: '2장 선행연구 3편을 보강해 주세요.' }).order;
  assert.equal(rv.status, 'revision');
  assert.equal(rv.revisions.used, 1);
  assert.equal(rv.revisions.allowed, 1);
});

// 수정본 예정일(2026-12-23): 처음 예정일보다 늦게 들어온 수정 요청이 관리자 화면에 '예정일 지남'으로 뜨던 문제
t('수정 요청: 처음 예정일이 아니라 요청일부터 영업일 3일 뒤를 수정본 예정일로 잡고, 옛 예정일로 지남을 세지 않음', () => {
  const x = makeEnv({ now: '2026-12-07T00:13:00+09:00' });
  const r = paperOrder(x);
  const auth = { orderNo: r.orderNo, token: r.token };
  x.ok('submitOrder', auth);
  x.ok('adminConfirmPayment', { adminToken: x.login(), orderNo: r.orderNo });
  const first = x.ok('getOrder', auth).order.eta;
  x.ok('adminUploadResult', { adminToken: x.login(), orderNo: r.orderNo, name: '결과물.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX });
  x.ok('adminUpdateStatus', { adminToken: x.login(), orderNo: r.orderNo, status: 'delivered' });
  // 처음 예정일이 지난 뒤(12/23 수요일 새벽)에 수정 요청
  x.env.clock.set('2026-12-23T04:48:00+09:00');
  const rv = x.ok('addMessage', { ...auth, type: 'revision', text: '목차를 고쳐 주세요.' }).order;
  assert.ok(first < '2026-12-23', '처음 예정일은 요청일보다 앞');
  assert.equal(rv.status, 'revision');
  assert.equal(rv.eta, '2026-12-29', '12/23(수)부터 영업일 3일 뒤(12/24, 성탄절 쉬고 12/28, 12/29)');
  const d = x.ok('adminDashboard', { adminToken: x.login() });
  assert.equal(d.counts.overdue, 0, '수정 요청 직후에는 예정일 지남이 아님');
  const h = x.ok('getOrder', auth).order.timeline.map((e) => e.message).join(' ');
  assert.ok(/12월 29일\(화\)까지 다시 전달/.test(h), '고객 안내에 수정본 예정일');
});

t('수정 요청은 전달 후 30일까지만', () => {
  const x = makeEnv();
  const r = paperOrder(x);
  const auth = { orderNo: r.orderNo, token: r.token };
  x.ok('submitOrder', auth);
  const token = x.login();
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: r.orderNo });
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: r.orderNo, status: 'delivered' });
  x.env.clock.advance(31 * 86400000);
  const o = x.ok('getOrder', auth).order;
  assert.equal(o.allow.revision, false);
  x.fail('addMessage', { ...auth, type: 'revision', text: '수정해 주세요' }, 'forbidden');
  x.ok('addMessage', { ...auth, type: 'question', text: '문의드립니다' });
});

t('수정 유료화(2026-12-23): 12/24부터 접수한 주문은 추가 수정을 결제해야 수정 요청을 받고, 12/23까지 접수한 주문은 포함된 1회를 그대로 씀', () => {
  const x = makeEnv({ now: '2026-12-23T23:30:00+09:00' });
  const token = x.login();
  x.ok('adminSaveSettings', { adminToken: token, settings: { skkcProducts: JSON.stringify({ 'A-REVISION': 'https://skkc.co.kr/shop_view/?idx=138' }) } });
  const old = paperOrder(x);
  const oldAuth = { orderNo: old.orderNo, token: old.token };
  x.ok('submitOrder', oldAuth);
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: old.orderNo });
  x.env.clock.set('2026-12-24T10:00:00+09:00');
  const auth = bachelorOrder(x);
  x.ok('claimPayment', { ...auth, method: 'skkc', payerName: SKY.name });
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: auth.orderNo });
  x.ok('adminUploadResult', { adminToken: token, orderNo: auth.orderNo, name: '졸업논문.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX });
  const n = x.env.state.mails.length;
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: auth.orderNo, status: 'delivered', attach: false });
  const m = x.env.state.mails.slice(n).find((v) => v.to === SKY.email);
  assert.ok(m.htmlBody.includes('추가 수정(1회 <b>49,000원</b>)으로 맡기실 수 있어요'), '전달 메일에 추가 수정 안내가 없음');
  assert.ok(m.htmlBody.includes('추가 수정 결제하기(49,000원)'), '전달 메일에 추가 수정 결제 버튼이 없음');
  let o = x.ok('getOrder', auth).order;
  assert.equal(o.revisions.allowed, 0, '12/24 주문에 수정이 포함됨');
  assert.equal(o.allow.revision, true);
  x.fail('addMessage', { ...auth, type: 'revision', text: '표 1을 고쳐 주세요.' }, 'revision_unpaid');
  assert.equal(x.ok('getOrder', auth).order.status, 'delivered', '결제하지 않은 수정 요청으로 상태가 바뀜');
  // 추가 수정을 결제하면(아임웹 결제 완료 메일) 1회가 더해지고 바로 수정 요청을 받음
  x.env.call('installMailIn');
  x.env.clock.advance(60 * 60000);
  x.env.gmail.receive(imwebMail({ no: '202612240000031', name: '박하늘', at: '2026-12-24 11:00', items: [['[논문AI] 추가 수정 1회', 1]], total: 49000, method: '카카오페이' }));
  x.env.clock.advance(5 * 60000);
  assert.equal(x.env.call('mailInJob').paid, 1);
  o = x.ok('getOrder', auth).order;
  assert.equal(o.revisions.allowed, 1, '결제한 추가 수정이 더해지지 않음');
  const rv = x.ok('addMessage', { ...auth, type: 'revision', text: '표 1을 고쳐 주세요.' }).order;
  assert.equal(rv.status, 'revision');
  // 12/23에 접수한 주문은 결제 당시 약관대로 수정 1회 포함
  x.ok('adminUploadResult', { adminToken: token, orderNo: old.orderNo, name: '결과물.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX });
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: old.orderNo, status: 'delivered', attach: false });
  assert.equal(x.ok('getOrder', oldAuth).order.revisions.allowed, 1, '12/23 주문의 포함된 수정이 사라짐');
  assert.equal(x.ok('addMessage', { ...oldAuth, type: 'revision', text: '목차를 고쳐 주세요.' }).order.status, 'revision');
  // 설정을 비우면 예전처럼 모든 주문에 수정 1회 포함
  x.ok('adminSaveSettings', { adminToken: token, settings: { revisionIncludedBefore: '' } });
  assert.equal(x.ok('getOrder', auth).order.revisions.allowed, 2);
});

t('견적형 주문: 결제 불가 → 관리자 견적 확정 → 결제 대기', () => {
  const x = makeEnv();
  const input = { common: { fieldId: 'nursing' }, survey: { mode: 'full', recruit: 'us', target: 'nurse', targetN: '200' }, addons: {} };
  const r = x.ok('createOrder', { service: 'survey', input, contact: CONTACT, pin: '1357', consents: CONSENTS });
  assert.equal(r.quote.quoteRequired, true);
  const auth = { orderNo: r.orderNo, token: r.token };
  const sub = x.ok('submitOrder', auth).order;
  assert.equal(sub.status, 'quote_requested');
  assert.equal(sub.amountDue, 0);
  assert.equal(sub.allow.pay, false);
  x.fail('claimPayment', { ...auth, method: 'skkc' }, 'no_payment');
  const token = x.login();
  const dash = x.ok('adminDashboard', { adminToken: token });
  assert.equal(dash.quotes.length, 1);
  x.ok('adminSetQuote', { adminToken: token, orderNo: r.orderNo, total: 549000, message: '간호사 200명 모집 포함 견적입니다.', days: 10 });
  const o = x.ok('getOrder', auth).order;
  assert.equal(o.status, 'pending_payment');
  assert.equal(o.amountDue, 549000);
  assert.ok(x.env.state.mails.some((m) => /확정 견적/.test(m.subject)));
});

t('무통장입금 알림은 확인 전까지 결제 확인 중, 거절하면 결제 대기로', () => {
  const x = makeEnv();
  const r = paperOrder(x);
  const auth = { orderNo: r.orderNo, token: r.token };
  x.ok('submitOrder', auth);
  const cl = x.ok('claimPayment', { ...auth, method: 'bank', payerName: '김연구' }).order;
  assert.equal(cl.status, 'payment_review');
  const token = x.login();
  const dash = x.ok('adminDashboard', { adminToken: token });
  const claim = dash.claims[0];
  x.ok('adminRejectClaim', { adminToken: token, orderNo: r.orderNo, paymentId: claim.paymentId });
  const o = x.ok('getOrder', auth).order;
  assert.equal(o.status, 'pending_payment');
  assert.equal(o.amountDue, r.clientTotal);
});

t('자료 보완 요청 → 고객 업로드 → 보완 완료로 다시 진행', () => {
  const x = makeEnv();
  const r = paperOrder(x);
  const auth = { orderNo: r.orderNo, token: r.token };
  x.ok('submitOrder', auth);
  const token = x.login();
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: r.orderNo });
  x.ok('adminRequestMaterials', { adminToken: token, orderNo: r.orderNo, items: ['학교 논문 양식 파일'], message: '학교 홈페이지의 양식 파일을 올려 주세요.' });
  let o = x.ok('getOrder', auth).order;
  assert.equal(o.status, 'needs_materials');
  assert.ok(o.messages.some((m) => m.from === 'admin' && m.type === 'materials'));
  assert.ok(x.env.state.mails.some((m) => /자료 보완/.test(m.subject)));
  x.ok('uploadFile', { ...auth, slot: 'format', name: '양식.pdf', mime: 'application/pdf', data: PDF });
  o = x.ok('addMessage', { ...auth, type: 'materials_done', text: '' }).order;
  assert.equal(o.status, 'checking');
});

t('통계 학습용 시뮬레이션: 동의 필수, 결과 파일명에 가상 데이터 표시', () => {
  const x = makeEnv();
  const input = { common: { fieldId: 'social' }, statistics: { hasData: false, noDataPath: 'simulation', output: 'interp', methods: ['regression'] }, addons: {} };
  x.fail('createOrder', { service: 'statistics', input, contact: CONTACT, pin: '1357', consents: CONSENTS }, 'invalid');
  const r = x.ok('createOrder', { service: 'statistics', input, contact: CONTACT, pin: '1357', consents: { ...CONSENTS, simulation: true } });
  assert.equal(r.quote.total, 19000);
  x.ok('submitOrder', { orderNo: r.orderNo, token: r.token });
  const token = x.login();
  const res = x.ok('adminUploadResult', { adminToken: token, orderNo: r.orderNo, name: '분석결과.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: XLSX });
  assert.equal(res.file.name, '[가상데이터_실제연구결과아님] 분석결과.xlsx');
});

t('주문 조회: 연락처+비밀번호, 틀리면 실패, 반복 실패는 잠금', () => {
  const x = makeEnv();
  const r = paperOrder(x);
  x.ok('submitOrder', { orderNo: r.orderNo, token: r.token });
  const a = x.ok('lookupOrder', { orderNo: r.orderNo, contact: '01012345678', pin: '2468' });
  x.ok('getOrder', { orderNo: r.orderNo, token: a.token });
  x.ok('lookupOrder', { orderNo: r.orderNo.toLowerCase(), contact: 'KIM@example.com', pin: '2468' });
  x.fail('lookupOrder', { orderNo: r.orderNo, contact: CONTACT.email, pin: '0000' }, 'lookup_failed');
  for (let i = 0; i < 6; i++) x.post('lookupOrder', { orderNo: r.orderNo, contact: CONTACT.email, pin: '9999' });
  const locked = x.post('lookupOrder', { orderNo: r.orderNo, contact: CONTACT.email, pin: '2468' });
  assert.equal(locked.ok, false);
  assert.equal(locked.error, 'rate_limited');
  // 조회 링크 메일: 존재 여부를 드러내지 않음
  assert.equal(x.ok('sendAccessLink', { email: 'nobody@example.com' }).sent, true);
  x.ok('sendAccessLink', { email: CONTACT.email });
  assert.ok(x.env.state.mails.some((m) => /주문 조회 링크/.test(m.subject) && m.to.includes(CONTACT.email)));
});

t('결제 전 취소는 자료를 바로 삭제(영구 삭제)', () => {
  const x = makeEnv();
  const r = paperOrder(x, { task: 'edit' });
  const auth = { orderNo: r.orderNo, token: r.token };
  const up = x.ok('uploadFile', { ...auth, slot: 'manuscript', name: '원고.docx', mime: 'application/octet-stream', data: DOCX });
  x.ok('submitOrder', auth);
  assert.ok(x.env.state.drive.files.has(up.file.id));
  const o = x.ok('cancelOrder', auth).order;
  assert.equal(o.status, 'cancelled');
  assert.equal(o.deleted, true);
  assert.equal(x.env.state.drive.files.has(up.file.id), false, 'Drive에서 영구 삭제되지 않았습니다');
  assert.ok(x.env.state.fetches.some((f) => f.url.includes('/drive/v3/files/') && f.params.method === 'delete'));
});

t('자동 정리: 미제출 3일(개인정보까지), 미결제 30일, 전달 후 90일', () => {
  const x = makeEnv();
  const draft = paperOrder(x);
  const unpaid = paperOrder(x, { task: 'edit' });
  const up = x.ok('uploadFile', { orderNo: unpaid.orderNo, token: unpaid.token, slot: 'manuscript', name: 'a.docx', mime: '', data: DOCX });
  x.ok('submitOrder', { orderNo: unpaid.orderNo, token: unpaid.token });
  const done = paperOrder(x);
  x.ok('submitOrder', { orderNo: done.orderNo, token: done.token });
  const token = x.login();
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: done.orderNo });
  const res = x.ok('adminUploadResult', { adminToken: token, orderNo: done.orderNo, name: 'r.docx', mime: '', data: DOCX });
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: done.orderNo, status: 'delivered' });

  x.env.clock.advance(4 * 86400000);
  x.env.call('maintenance_');
  let a = x.ok('adminGetOrder', { adminToken: x.login(), orderNo: draft.orderNo }).order;
  assert.equal(a.status, 'cancelled');
  assert.equal(a.contact.email, '');
  assert.equal(a.contact.name, '');
  x.fail('lookupOrder', { orderNo: draft.orderNo, contact: CONTACT.email, pin: '2468' }, 'lookup_failed');

  x.env.clock.advance(27 * 86400000);
  x.env.call('maintenance_');
  a = x.ok('adminGetOrder', { adminToken: x.login(), orderNo: unpaid.orderNo }).order;
  assert.equal(a.status, 'cancelled');
  assert.equal(x.env.state.drive.files.has(up.file.id), false);
  assert.equal(a.contact.email, CONTACT.email, '결제 전이라도 제출한 주문의 거래 기록은 남김');

  assert.ok(x.env.state.drive.files.has(res.file.id));
  x.env.clock.advance(60 * 86400000);
  x.env.call('maintenance_');
  assert.equal(x.env.state.drive.files.has(res.file.id), false, '보관 기간 만료 파일이 남아 있습니다');
});

t('관리자: 로그인 실패 제한, 토큰 없으면 거부, 비밀번호 변경 후 이전 토큰 무효', () => {
  const x = makeEnv();
  x.fail('adminDashboard', {}, 'admin_required');
  x.fail('adminLogin', { password: 'wrong' }, 'login_failed');
  const token = x.login();
  x.ok('adminDashboard', { adminToken: token });
  x.fail('adminChangePassword', { adminToken: token, current: x.setup.password, next: 'short' }, 'invalid');
  x.fail('adminChangePassword', { adminToken: token, current: x.setup.password, next: '1234567' }, 'invalid');
  // 8자리면 숫자만으로도 됨(2026-12-01)
  const ch = x.ok('adminChangePassword', { adminToken: token, current: x.setup.password, next: '20261201' });
  x.fail('adminDashboard', { adminToken: token }, 'admin_required');
  x.ok('adminDashboard', { adminToken: ch.adminToken });
  x.ok('adminLogin', { password: '20261201' });
  // 잊었을 때: 편집기에서 resetAdminPassword를 실행하면 새 임시 비밀번호가 운영자 메일로 가고 이전 비밀번호·로그인은 풀림
  const before = x.env.state.mails.length;
  x.env.call('resetAdminPassword');
  const m = x.env.state.mails.slice(before).find((mm) => /관리자 임시 비밀번호/.test(mm.subject));
  assert.ok(m, '임시 비밀번호 메일 없음');
  const temp = (m.htmlBody.match(/>([a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4})</) || [])[1];
  assert.ok(temp, '메일에 임시 비밀번호 없음');
  x.fail('adminLogin', { password: '20261201' }, 'login_failed');
  x.fail('adminDashboard', { adminToken: ch.adminToken }, 'admin_required');
  x.ok('adminLogin', { password: temp });
});

t('관리자 설정 저장: 공개 설정에 반영, 비밀 키는 공개되지 않음', () => {
  const x = makeEnv();
  const token = x.login();
  const s = x.ok('adminGetSettings', { adminToken: token });
  assert.ok(s.settings || s.items);
  x.ok('adminSaveSettings', { adminToken: token, settings: { bankEnabled: 'true', bankName: '국민은행', bankAccount: '000-00-0000', dailyCapacity: '2' } });
  const cfg = x.ok('config');
  assert.equal(cfg.settings.bankEnabled, 'true');
  assert.equal(cfg.settings.bankName, '국민은행');
  assert.equal(JSON.stringify(cfg).includes('TOSS_SECRET'), false);
});

t('가격표 편집이 서버 견적에 바로 반영', () => {
  const x = makeEnv();
  const token = x.login();
  const cat = x.ok('adminGetCatalog', { adminToken: token }).catalog;
  const item = cat.items.find((i) => i.code === 'P-MASTER-FULL');
  item.price = 459000;
  item.payUrl = 'https://skkc.co.kr/shop_view/?idx=99';
  x.ok('adminSaveCatalog', { adminToken: token, catalog: cat });
  const r = paperOrder(x);
  assert.equal(r.quote.total, 459000);
  const cfg = x.ok('config');
  assert.equal(cfg.catalog.items.find((i) => i.code === 'P-MASTER-FULL').payUrl, 'https://skkc.co.kr/shop_view/?idx=99');
});

t('가격표 문구 맞추기(syncCatalogText): 이름·포함 문구만 기본값으로, 가격과 결제 링크는 유지', () => {
  const x = makeEnv();
  const token = x.login();
  const cat = x.ok('adminGetCatalog', { adminToken: token }).catalog;
  const item = cat.items.find((i) => i.code === 'P-MASTER-FULL');
  item.name = '석사학위논문 옛 이름'; item.includes = ['옛 포함 문구']; item.price = 459000; item.payUrl = 'https://skkc.co.kr/shop_view/?idx=99';
  x.ok('adminSaveCatalog', { adminToken: token, catalog: cat });
  cat.items = cat.items.filter((i) => i.code !== 'A-PPT');
  x.ok('adminSaveCatalog', { adminToken: token, catalog: cat });
  const res = x.env.call('syncCatalogText');
  assert.deepEqual(res.changed, ['P-MASTER-FULL']);
  assert.deepEqual(res.added, ['A-PPT']);
  const ppt = x.ok('config').catalog.items.find((i) => i.code === 'A-PPT');
  assert.equal(ppt.price, DEFAULT_CATALOG.items.find((i) => i.code === 'A-PPT').price);
  const after = x.ok('config').catalog.items.find((i) => i.code === 'P-MASTER-FULL');
  const def = DEFAULT_CATALOG.items.find((i) => i.code === 'P-MASTER-FULL');
  assert.equal(after.name, def.name);
  assert.deepEqual(after.includes, def.includes);
  assert.equal(after.price, 459000);
  assert.equal(after.payUrl, 'https://skkc.co.kr/shop_view/?idx=99');
  const again = x.env.call('syncCatalogText');
  assert.deepEqual([again.changed, again.added], [[], []]);
});

t('토스페이먼츠: 승인 성공 시 결제 확정, 금액 위조 거부', () => {
  const x = makeEnv({
    toss: (url, params) => {
      if (url.endsWith('/v1/payments/confirm')) {
        const body = JSON.parse(params.payload);
        return { code: 200, body: JSON.stringify({ status: 'DONE', orderId: body.orderId, totalAmount: body.amount, paymentKey: body.paymentKey }), headers: {} };
      }
      return { code: 404, body: '{}', headers: {} };
    },
  });
  const token = x.login();
  const saved = x.ok('adminSaveSettings', { adminToken: token, settings: { tossEnabled: 'true', tossClientKey: 'test_gck_x' }, tossSecretKey: 'test_gsk_x' });
  assert.equal(saved.secrets.tossSecretKey, 'set');
  assert.equal(JSON.stringify(saved).includes('test_gsk_x'), false, '비밀 키가 응답에 노출됨');
  const r = paperOrder(x);
  const auth = { orderNo: r.orderNo, token: r.token };
  const o = x.ok('submitOrder', auth).order;
  const pay = o.payments[0];
  x.fail('confirmToss', { ...auth, paymentKey: 'pk_1', tossOrderId: `${r.orderNo}-${pay.id}`, amount: 1000, paymentId: pay.id }, 'amount_mismatch');
  const ok = x.ok('confirmToss', { ...auth, paymentKey: 'pk_1', tossOrderId: `${r.orderNo}-${pay.id}`, amount: pay.amount, paymentId: pay.id }).order;
  assert.equal(ok.payStatus, 'paid');
  assert.equal(ok.status, 'in_progress');
});

t('예약 작업: 아침 작업과 매시간 작업이 오류 없이 실행, 오늘의 작업 브리핑은 기본으로 보내지 않고 켜면 보냄', () => {
  const x = makeEnv({ now: '2026-11-02T07:30:00+09:00' });
  const r = paperOrder(x);
  x.ok('submitOrder', { orderNo: r.orderNo, token: r.token });
  x.ok('claimPayment', { orderNo: r.orderNo, token: r.token, method: 'skkc' });
  const before = x.env.state.mails.length;
  x.env.clock.advance(60 * 60 * 1000);
  const ran = x.env.runTriggers();
  assert.ok(ran.includes('dailyDigest') || ran.includes('hourlyJob'));
  x.env.call('dailyDigest');
  assert.ok(!x.env.state.mails.slice(before).some((m) => /오늘의 작업/.test(m.subject)), '끈 브리핑 메일이 감');
  x.ok('adminSaveSettings', { adminToken: x.login(), settings: { dailyBriefing: 'true' } });
  x.env.call('dailyDigest');
  assert.ok(x.env.state.mails.slice(before).some((m) => /오늘의 작업/.test(m.subject)), '켠 브리핑 메일 없음');
});

t('아침 메일은 전달 예정일에만: 오늘이 예정일인 진행 중 주문만 주문마다 알림(내용 전체, 답장은 고객에게), 같은 날 다시 보내지 않음', () => {
  const x = makeEnv({ now: '2026-11-24T14:00:00+09:00' });
  const token = x.login();
  const make = () => {
    const r = paperOrder(x);
    x.ok('submitOrder', { orderNo: r.orderNo, token: r.token });
    x.ok('claimPayment', { orderNo: r.orderNo, token: r.token, method: 'skkc', payerName: CONTACT.name });
    return { ...r, eta: x.ok('getOrder', { orderNo: r.orderNo, token: r.token }).order.eta };
  };
  const a = make(), b = make(), c = make();
  assert.ok(a.eta && a.eta === b.eta && a.eta === c.eta, `예정일: ${a.eta} ${b.eta} ${c.eta}`);
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: b.orderNo, status: 'completed', notify: false });
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: c.orderNo, status: 'review' });
  const due = (m) => /오늘 전달 예정/.test(m.subject);
  const morning = (ymd) => x.env.clock.set(`${ymd}T08:00:00+09:00`);
  // 예정일 전날 아침: 아무 메일도 없음
  const prev = new Date(new Date(`${a.eta}T00:00:00+09:00`).getTime() - 86400000);
  morning(new Date(prev.getTime() + 9 * 3600000).toISOString().slice(0, 10));
  let before = x.env.state.mails.length;
  x.env.call('dailyDigest');
  assert.equal(x.env.state.mails.slice(before).filter((m) => m.to.includes('contact@skkc.co.kr')).length, 0, '예정일 전날 운영자 메일이 감');
  // 예정일 아침: 진행 중인 a와 검토 중인 c만, 주문마다 한 통
  morning(a.eta);
  before = x.env.state.mails.length;
  x.env.call('dailyDigest');
  const sent = x.env.state.mails.slice(before).filter(due);
  assert.equal(sent.length, 2, sent.map((m) => m.subject).join(' / '));
  for (const r of [a, c]) {
    const m = sent.find((k) => k.htmlBody.includes(r.orderNo));
    assert.ok(m, `${r.orderNo} 알림 없음`);
    assert.ok(m.subject.includes(CONTACT.name), m.subject);
    assert.equal(m.replyTo, CONTACT.email);
    for (const s of ['고객 정보', '의뢰 내용', '요청 사항', '주문·결제', '오늘(']) assert.ok(m.htmlBody.includes(s), `알림 본문에 '${s}' 없음`);
  }
  assert.ok(!sent.some((m) => m.htmlBody.includes(b.orderNo)), '완료한 주문도 알림');
  assert.ok(!x.env.state.mails.slice(before).some((m) => /오늘의 작업/.test(m.subject)), '브리핑 메일이 감');
  // 같은 날 다시 돌려도 또 보내지 않음, 다음 날도 보내지 않음(예정일에만)
  before = x.env.state.mails.length;
  x.env.call('dailyDigest');
  x.env.clock.advance(86400000);
  x.env.call('dailyDigest');
  assert.equal(x.env.state.mails.slice(before).filter(due).length, 0, '같은 날 또는 다음 날 다시 보냄');
});

t('운영자 알림 메일: 받는 주소 여러 개, 고객 정보(이름·이메일·연락처)와 의뢰 내용·요청 사항을 한 번에, 브리핑도 주문마다 같은 내용', () => {
  const x = makeEnv({ now: '2026-11-24T14:00:00+09:00' });
  const token = x.login();
  x.ok('adminSaveSettings', { adminToken: token, settings: { operatorEmails: 'contact@skkc.co.kr, owner@example.com' } });
  const input = { service: 'paper', common: { fieldId: 'media', fieldText: '미디어커뮤니케이션', school: '', dept: '', purpose: '', topicKnown: 'free', title: '숏폼 콘텐츠의 협찬 고지 방식이 브랜드 진정성 인식에 미치는 영향', keywords: ['숏폼 콘텐츠의 협찬 고지 방식', '브랜드 진정성 인식'], due: '', outputFormat: 'docx', request: '졸업 논문은 공백 포함 16,000자 이상\n학과 양식은 따로 보낼게요', method: 'auto' }, paper: { typeId: 'bachelor', task: 'full', pages: 30, hasToc: 'no', tocText: '', hasFormat: 'no', formatName: '', feedbackText: '', editScope: '', needsData: false }, addons: {} };
  const q = computeQuote(DEFAULT_CATALOG, { service: 'paper', paper: input.paper, addons: input.addons });
  const r = x.ok('createOrder', { service: 'paper', input, contact: CONTACT, pin: '5678', consents: CONSENTS, design: null, clientQuote: { total: q.total } });
  x.ok('submitOrder', { orderNo: r.orderNo, token: r.token });
  x.ok('claimPayment', { orderNo: r.orderNo, token: r.token, method: 'skkc', payerName: CONTACT.name });
  const must = ['고객 정보', CONTACT.name, CONTACT.email, CONTACT.phone, '의뢰 내용', '관심 주제', '숏폼 콘텐츠의 협찬 고지 방식이 브랜드 진정성 인식에 미치는 영향', '미디어커뮤니케이션', '30쪽', '워드(docx)', '요청 사항', '졸업 논문은 공백 포함 16,000자 이상<br>학과 양식은 따로 보낼게요', '주문·결제', r.orderNo];
  for (const ev of ['신규 주문', '결제 확인 요청']) {
    const m = x.env.state.mails.find((k) => new RegExp(ev).test(k.subject) && k.to.includes('owner@example.com'));
    assert.ok(m, `${ev} 메일이 두 번째 주소로 가지 않음`);
    assert.ok(m.to.includes('contact@skkc.co.kr'), `${ev} 메일이 첫 번째 주소로 가지 않음`);
    assert.ok(m.subject.includes(CONTACT.name), `${ev} 메일 제목에 고객 이름 없음: ${m.subject}`);
    for (const s of must) assert.ok(m.htmlBody.includes(s), `${ev} 메일 본문에 '${s}' 없음`);
  }
  const before = x.env.state.mails.length;
  x.ok('adminSaveSettings', { adminToken: token, settings: { dailyBriefing: 'true' } });
  x.env.call('dailyDigest');
  const dg = x.env.state.mails.slice(before).find((m) => /오늘의 작업/.test(m.subject));
  assert.ok(dg, '켠 브리핑 메일 없음');
  assert.ok(/주문 1건/.test(dg.subject), `브리핑 제목의 주문 수: ${dg.subject}`);
  for (const s of must) assert.ok(dg.htmlBody.includes(s), `브리핑 본문에 '${s}' 없음`);
});

t('긴 요청 사항: 맡겨 둔 전문을 주문에 붙이고(한 번 쓰면 지움), 못 찾으면 앞부분만 왔다고 적음', () => {
  const x = makeEnv();
  const full = `${'가'.repeat(2990)}\n끝`;
  x.fail('stashRequest', { text: '   ' }, 'invalid');
  const k = x.ok('stashRequest', { text: full }).key;
  assert.match(k, /^[A-Z0-9]{24}$/);
  const input = (common) => ({ common: { fieldId: 'edu', title: '긴 요청 사항 확인 주제', keywords: [], method: 'auto', due: '', request: `${full.slice(0, 900)}…`, requestCut: true, ...common }, paper: { typeId: 'master', task: 'full' }, addons: {} });
  const make = (common) => { const r = x.ok('createOrder', { service: 'paper', input: input(common), contact: CONTACT, pin: '2468', consents: CONSENTS }); return x.ok('getOrder', { orderNo: r.orderNo, token: r.token }).order; };
  const o = make({ requestKey: k });
  assert.equal(o.input.common.request, full);
  assert.equal(o.input.common.requestKey, undefined);
  const o2 = make({ requestKey: k });
  assert.ok(o2.input.common.request.startsWith(full.slice(0, 900)));
  assert.ok(o2.input.common.request.endsWith('(요청 사항이 길어 앞부분만 전달됨)'), o2.input.common.request.slice(-40));
  const o3 = make({});
  assert.ok(o3.input.common.request.endsWith('(요청 사항이 길어 앞부분만 전달됨)'));
  // 2026-12-04부터 요청 사항은 8,000자까지(간편 신청서에서 길게 적게)
  const k4 = x.ok('stashRequest', { text: 'ㄱ'.repeat(9000) }).key;
  assert.equal(make({ requestKey: k4, requestCut: false }).input.common.request.length, 8000);
});

t('운영자 알림 메일은 답장하면 고객에게 가고, 고객 메시지는 전문과 주문 정보를 함께 보냄', () => {
  const x = makeEnv({ now: '2026-11-24T16:40:00+09:00' });
  const r = paperOrder(x);
  x.ok('submitOrder', { orderNo: r.orderNo, token: r.token });
  x.ok('claimPayment', { orderNo: r.orderNo, token: r.token, method: 'skkc', payerName: CONTACT.name });
  const paid = x.env.state.mails.find((m) => /결제 확인 요청/.test(m.subject));
  assert.ok(paid, '결제 확인 요청 메일 없음');
  assert.equal(paid.replyTo, CONTACT.email);
  assert.ok(paid.htmlBody.includes(`주문자(${CONTACT.email})에게 바로 갑니다`));
  assert.ok(!/AI 프롬프트/.test(paid.htmlBody), '답장에 따라갈 본문에 내부용 표현');
  const cust = x.env.state.mails.find((m) => m.to.includes(CONTACT.email) && /작업 순서에 배정/.test(m.subject));
  assert.ok(cust, '고객 안내 메일 없음');
  assert.equal(cust.replyTo, 'contact@skkc.co.kr');
  assert.ok(cust.htmlBody.includes('이 메일에 답장해 주세요'));
  const long = `3장 연구 방법은 설문 대신 문헌연구로 바꿔 주세요.\n${'참고문헌은 최근 5년 국내 학술지 위주로 넣어 주시고, 표 번호는 장별로 매겨 주세요. '.repeat(4)}\n마지막 줄입니다.`;
  x.ok('addMessage', { orderNo: r.orderNo, token: r.token, type: 'question', text: long });
  const q = x.env.state.mails.find((m) => /고객 문의/.test(m.subject));
  assert.ok(q, '고객 문의 메일 없음');
  assert.equal(q.replyTo, CONTACT.email);
  assert.ok(q.subject.includes(CONTACT.name), q.subject);
  assert.ok(q.htmlBody.includes('마지막 줄입니다.'), '문의 전문이 실리지 않음');
  for (const s of ['고객 정보', '의뢰 내용', '요청 사항', '주문·결제']) assert.ok(q.htmlBody.includes(s), `문의 메일에 '${s}' 없음`);
});

t('대기열에 쌓인 운영자 알림도 보낼 때 답장 주소(고객)를 지킴', () => {
  const x = makeEnv();
  const r = paperOrder(x);
  x.env.state.mailQuota.used = 100;
  x.ok('submitOrder', { orderNo: r.orderNo, token: r.token });
  const ssId = x.env.findSpreadsheetByName('논문AI 운영 시트').getId();
  const row = x.env.sheetValues(ssId, '메일대기').slice(1).find((v) => /신규 주문/.test(v[2]));
  assert.ok(row && row[4] === 'queued', '운영자 알림이 대기열에 없음');
  const before = x.env.state.mails.length;
  x.env.clock.advance(25 * 3600 * 1000);
  x.env.call('hourlyJob');
  const sent = x.env.state.mails.slice(before).find((m) => /신규 주문/.test(m.subject));
  assert.ok(sent, '대기열 운영자 알림이 발송되지 않음');
  assert.equal(sent.replyTo, CONTACT.email);
  assert.ok(!sent.htmlBody.includes('nm-reply'), '답장 주소 표시가 본문에 남음');
});

t('작업 착수 안내(2026-12-23): 결제 확인 뒤 1시간 45분이 지나면 매시간 작업이 한 번만 보내고, 하루 넘은 주문·끈 설정에는 보내지 않음', () => {
  const x = makeEnv({ now: '2026-12-23T10:00:00+09:00' });
  const token = x.login();
  const r = paperOrder(x);
  const auth = { orderNo: r.orderNo, token: r.token };
  x.ok('submitOrder', auth);
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: r.orderNo });
  const kick = (from) => x.env.state.mails.slice(from).filter((m) => m.to === CONTACT.email && /작업에 착수했어요/.test(m.subject));
  let n = x.env.state.mails.length;
  x.env.clock.advance(60 * 60000);
  x.env.call('hourlyJob');
  assert.equal(kick(n).length, 0, '1시간 만에 착수 안내가 감');
  x.env.clock.advance(60 * 60000);
  x.env.call('hourlyJob');
  const m = kick(n);
  assert.equal(m.length, 1, '2시간 뒤 착수 안내가 한 통이 아님');
  assert.ok(m[0].htmlBody.includes('담당 연구진이 배정되어 작업을 시작했어요'));
  assert.ok(m[0].htmlBody.includes('예상 전달일은'), '예상 전달일 안내가 없음');
  x.env.clock.advance(60 * 60000);
  x.env.call('hourlyJob');
  assert.equal(kick(n).length, 1, '착수 안내를 또 보냄');
  // 끈 설정
  x.ok('adminSaveSettings', { adminToken: x.login(), settings: { kickoffMail: 'false' } });
  const r2 = paperOrder(x);
  x.ok('submitOrder', { orderNo: r2.orderNo, token: r2.token });
  x.ok('adminConfirmPayment', { adminToken: x.login(), orderNo: r2.orderNo });
  n = x.env.state.mails.length;
  x.env.clock.advance(2 * 60 * 60000);
  x.env.call('hourlyJob');
  assert.equal(kick(n).length, 0, '끈 설정인데 착수 안내를 보냄');
  // 결제한 지 하루가 넘은 주문에는 켜도 보내지 않음
  x.ok('adminSaveSettings', { adminToken: x.login(), settings: { kickoffMail: 'true' } });
  x.env.clock.advance(25 * 60 * 60000);
  x.env.call('hourlyJob');
  assert.equal(kick(n).length, 0, '하루 넘은 주문에 착수 안내를 보냄');
});

t('메일 할당량이 바닥나면 대기열에 쌓았다가 다음 날 보냄', () => {
  const x = makeEnv();
  const used = x.env.state.mails.length;
  x.env.state.mailQuota.used = 100 - 2;
  const r = paperOrder(x);
  x.ok('submitOrder', { orderNo: r.orderNo, token: r.token });
  const ssId = x.env.findSpreadsheetByName('논문AI 운영 시트').getId();
  const queued = x.env.sheetValues(ssId, '메일대기').slice(1).filter((row) => row[4] === 'queued');
  assert.ok(queued.length >= 1, '대기열에 쌓이지 않았습니다');
  x.env.clock.advance(25 * 3600 * 1000);
  x.env.call('hourlyJob');
  const after = x.env.sheetValues(ssId, '메일대기').slice(1).filter((row) => row[4] === 'sent');
  assert.ok(after.length >= 1, '대기열 메일이 발송되지 않았습니다');
  assert.ok(x.env.state.mails.length > used);
});

// ---------------------------------------------------------------- 2026-11-26 첨삭 단계 · 결제 금액 바꾸기 · 맞춤 견적 결제
const MANUSCRIPT = { slot: 'manuscript', name: '졸업논문 원고.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX };
function editOrder(x, { level, pages = 20, typeId = 'bachelor', request = '' } = {}) {
  const r = paperOrder(x, { task: 'edit', typeId, extra: { pages, editLevel: level, editScope: '원고 전체' } });
  x.ok('uploadFile', { orderNo: r.orderNo, token: r.token, ...MANUSCRIPT });
  x.ok('submitOrder', { orderNo: r.orderNo, token: r.token });
  return r;
}
const pick = (xs, re) => xs.filter((m) => re.test(m.subject));

t('첨삭 단계: 서버도 같은 금액(학사 20 Page 완성도 보완 30만 원), 운영자 메일에 단계 표시', () => {
  const x = makeEnv();
  const r = editOrder(x, { level: 'complete' });
  assert.equal(r.quote.total, 300000);
  assert.equal(r.quote.mainCode, 'P-BACHELOR-EDIT3');
  const o = x.ok('getOrder', { orderNo: r.orderNo, token: r.token }).order;
  assert.equal(o.amountDue, 300000);
  assert.equal(o.productName, '학사·졸업논문 완성도 보완');
  assert.match(o.summary, /완성도 보완/);
  assert.equal(o.revisions.allowed, 1, '완성도 보완은 수정 1회 포함');
  const op = pick(x.env.state.mails, /신규 주문/).pop();
  assert.ok(op.htmlBody.includes('첨삭 단계') && op.htmlBody.includes('완성도 보완'));
  // 잘못된 단계 값은 기본 교정으로
  const b = paperOrder(x, { task: 'edit', typeId: 'bachelor', extra: { pages: 20, editLevel: 'hack' } });
  assert.equal(b.quote.total, 29000);
});

t('결제 금액 바꾸기(결제 전): 사유·포함 범위·바로 결제 버튼이 담긴 메일, 단계도 함께 변경', () => {
  const x = makeEnv();
  const r = editOrder(x, { level: 'basic' });
  const token = x.login();
  x.fail('adminChangeAmount', { adminToken: token, orderNo: r.orderNo, amount: 300000 }, 'invalid');
  const reason = '요청하신 AI 문체 교정, 흐름·구조 검토, 내용 보완, 인용 점검은 기본 교정(29,000원) 범위를 넘어 완성도 보완 단계로 진행해요.';
  const before = x.env.state.mails.length;
  const res = x.ok('adminChangeAmount', { adminToken: token, orderNo: r.orderNo, amount: 300000, reason, level: 'complete' }).order;
  assert.equal(res.amount, 300000);
  assert.equal(res.amountDue, 300000);
  assert.equal(res.status, 'pending_payment');
  assert.equal(res.productName, '학사·졸업논문 완성도 보완');
  assert.equal(res.quote.mainCode, 'P-BACHELOR-EDIT3');
  assert.ok(res.quote.includes.some((x2) => /보완 집필/.test(x2)));
  const ps = res.paymentsAll;
  assert.deepEqual(ps.map((p) => [p.amount, p.status]).sort(), [[29000, 'cancelled'], [300000, 'requested']].sort());
  const mail = x.env.state.mails.slice(before).find((m) => m.to.includes(CONTACT.email));
  assert.ok(mail, '고객 메일 없음');
  assert.match(mail.subject, /결제 금액 안내 300,000원/);
  assert.ok(mail.htmlBody.includes('금액이 바뀐 이유') && mail.htmlBody.includes('완성도 보완 단계로 진행해요'));
  assert.ok(mail.htmlBody.includes('29,000원') && mail.htmlBody.includes('300,000원 결제하기'));
  assert.ok(mail.htmlBody.includes('보완 집필'), '포함 범위가 메일에 없음');
  const link = (mail.htmlBody.match(/href="([^"]*\/checkout\/[^"]*)"/) || [])[1] || '';
  assert.match(link.replace(/&amp;/g, '&'), /\/checkout\/\?o=NA\d{6}-[A-Z0-9]{4}&t=[^&]+&pay=1$/);
  // 고객 화면: 진행 기록에 사유가 보이고 수정 1회가 생김
  const o = x.ok('getOrder', { orderNo: r.orderNo, token: r.token }).order;
  assert.ok(o.timeline.some((h) => /300,000원으로 바뀌었습니다/.test(h.message) && h.message.includes('AI 문체 교정')));
  assert.equal(o.revisions.allowed, 1);
  assert.equal(o.quote.changes.length, 1);
  assert.equal(o.quote.changes[0].before, 29000);
  // 고객이 결제 완료를 알린 뒤에는 바로 바꿀 수 없음(확인 먼저)
  x.ok('claimPayment', { orderNo: r.orderNo, token: r.token, method: 'bank', payerName: '김연구' });
  x.fail('adminChangeAmount', { adminToken: token, orderNo: r.orderNo, amount: 400000, reason: '분량 추가' }, 'claimed');
  // 메일 안 보내기
  const y = makeEnv();
  const r2 = editOrder(y, { level: 'deep' });
  const t2 = y.login();
  const n = y.env.state.mails.length;
  y.ok('adminChangeAmount', { adminToken: t2, orderNo: r2.orderNo, amount: 200000, reason: '분량이 41 Page예요.', notify: false });
  assert.equal(y.env.state.mails.slice(n).filter((m) => m.to.includes(CONTACT.email)).length, 0);
});

t('결제 금액 바꾸기(결제 후): 낸 금액은 두고 추가 결제로 요청', () => {
  const x = makeEnv();
  const r = editOrder(x, { level: 'basic' });
  const token = x.login();
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: r.orderNo });
  const before = x.env.state.mails.length;
  const o = x.ok('adminChangeAmount', { adminToken: token, orderNo: r.orderNo, amount: 300000, reason: '내용 보완 집필이 필요해 완성도 보완으로 바꿔요.', level: 'complete' }).order;
  assert.equal(o.paidAmount, 29000);
  assert.equal(o.amount, 329000);
  assert.equal(o.amountDue, 300000);
  assert.equal(o.paymentsAll.filter((p) => p.kind === 'extra' && p.status === 'requested').length, 1);
  assert.equal(o.quote.lines.reduce((a, l) => a + l.amount, 0), 329000);
  const mail = x.env.state.mails.slice(before).find((m) => m.to.includes(CONTACT.email));
  assert.match(mail.subject, /추가 결제 안내 300,000원/);
  assert.ok(mail.htmlBody.includes('결제 완료') && mail.htmlBody.includes('329,000원'));
  x.fail('adminChangeAmount', { adminToken: token, orderNo: r.orderNo, amount: 0, reason: 'x' }, 'invalid');
});

t('아임웹 결제 화면 주문자 정보 미리 채우기: 결제 연결표가 맞을 때만, 연결표 하나에 다섯 번까지', () => {
  const x = makeEnv();
  const r = editOrder(x, {});
  const tk = x.ok('payTicket', { orderNo: r.orderNo, token: r.token }).ticket;
  const c = x.ok('payTicketContact', { ticket: tk }).contact;
  assert.equal(c.name, CONTACT.name);
  assert.equal(c.email, CONTACT.email);
  assert.equal(c.phone.replace(/\D/g, ''), CONTACT.phone.replace(/\D/g, ''));
  assert.equal(x.ok('payTicketContact', { ticket: 'A'.repeat(24) }).contact, null, '없는 연결표');
  assert.equal(x.ok('payTicketContact', { ticket: '' }).contact, null, '빈 연결표');
  assert.equal(x.ok('payTicketContact', { ticket: '../x' }).contact, null, '형식이 틀린 연결표');
  for (let i = 0; i < 4; i++) x.ok('payTicketContact', { ticket: tk });
  assert.equal(x.ok('payTicketContact', { ticket: tk }).contact, null, '다섯 번 넘게는 주지 않음');
});

t('맞춤 견적 결제 완료 알림: 결제 연결표면 바로 연결, 연락처가 같으면 결제 확인 중, 아니면 운영자에게만', () => {
  const x = makeEnv();
  const r = editOrder(x, { level: 'complete' });
  const tk = x.ok('payTicket', { orderNo: r.orderNo, token: r.token }).ticket;
  assert.match(tk, /^[A-Za-z0-9]{24}$/);
  x.fail('payTicket', { orderNo: r.orderNo, token: 'bad' }, 'forbidden');
  // 1) 결제 연결표: 연락처가 달라도 연결, advanceOnClaim(skkc)이라 작업 대기열로
  const res = x.ok('claimShopPayment', { orderNo: r.orderNo, ticket: tk, amount: 300000, label: '학사·졸업논문 완성도 보완', contact: { name: '김부모', phone: '010-9999-0000', email: 'parent@example.com' } });
  assert.equal(res.linked, true);
  assert.equal(res.order, undefined, '응답에 주문 내용을 싣지 않음');
  let o = x.ok('getOrder', { orderNo: r.orderNo, token: r.token }).order;
  assert.equal(o.payments.find((p) => p.amount === 300000).status, 'claimed');
  assert.ok(['in_progress', 'received', 'needs_materials'].includes(o.status), o.status);
  assert.ok(x.env.state.mails.some((m) => /결제 확인 요청/.test(m.subject) && m.htmlBody.includes('아임웹 결제 완료')));
  // 2) 연락처로만 확인: 결제 확인 중(작업은 운영자 확인 뒤)
  const y = makeEnv();
  const r2 = editOrder(y, { level: 'deep' });
  const res2 = y.ok('claimShopPayment', { orderNo: r2.orderNo.toLowerCase(), amount: 100000, contact: { name: '김연구', phone: '01012345678', email: 'other@example.com' } });
  assert.equal(res2.linked, true);
  o = y.ok('getOrder', { orderNo: r2.orderNo, token: r2.token }).order;
  assert.equal(o.status, 'payment_review');
  // 3) 연락처가 다르고 연결표도 없음: 주문은 그대로, 운영자에게 확인 요청
  const z = makeEnv();
  const r3 = editOrder(z, { level: 'deep' });
  const n = z.env.state.mails.length;
  const res3 = z.ok('claimShopPayment', { orderNo: r3.orderNo, amount: 100000, contact: { name: '박모름', phone: '010-0000-1111', email: 'x@example.com' } });
  assert.equal(res3.linked, false);
  assert.equal(z.ok('getOrder', { orderNo: r3.orderNo, token: r3.token }).order.status, 'pending_payment');
  const warn = z.env.state.mails.slice(n).find((m) => /주문 연결 확인 필요/.test(m.subject));
  assert.ok(warn && warn.htmlBody.includes('박모름') && warn.htmlBody.includes('100,000원'));
  assert.equal(warn.replyTo, 'x@example.com');
  // 4) 주문번호 없이 결제: 운영자에게만
  const res4 = z.ok('claimShopPayment', { orderNo: '', amount: 500000, contact: { name: '최견적', phone: '010-2222-3333', email: 'q@example.com' } });
  assert.equal(res4.linked, false);
  assert.ok(z.env.state.mails.some((m) => /주문 연결 확인 필요/.test(m.subject) && m.htmlBody.includes('주문번호 없이')));
  z.fail('claimShopPayment', { orderNo: '', amount: 1, hp: 'bot' }, 'bad_request');
});

t('운영 가격표에 첨삭 단계 상품 추가(syncCatalogText): 기본 교정 문구도 범위가 보이게', () => {
  const x = makeEnv();
  const token = x.login();
  const cat = x.ok('adminGetCatalog', { adminToken: token }).catalog;
  cat.items = cat.items.filter((i) => !/-EDIT[23]$/.test(i.code)).map((i) => (i.code === 'P-BACHELOR-EDIT' ? { ...i, includes: ['원고 첨삭(기준 20쪽)', '수정 내역 표시본'], price: 33000 } : i));
  x.ok('adminSaveCatalog', { adminToken: token, catalog: cat });
  // 단계 상품이 없을 때 완성도 보완을 고르면 결제받지 않고 견적 확인
  const old = paperOrder(x, { task: 'edit', typeId: 'bachelor', extra: { pages: 20, editLevel: 'complete' } });
  assert.equal(old.quote.quoteRequired, true);
  const res = x.env.call('syncCatalogText');
  assert.ok(res.added.includes('P-BACHELOR-EDIT3') && res.added.includes('P-DOCTOR-EDIT2'));
  assert.ok(res.changed.includes('P-BACHELOR-EDIT'));
  const items = x.ok('config').catalog.items;
  const basic = items.find((i) => i.code === 'P-BACHELOR-EDIT');
  assert.equal(basic.price, 33000, '가격은 그대로');
  assert.ok(basic.includes.includes('맞춤법·띄어쓰기·비문 바로잡기'));
  const e3 = items.find((i) => i.code === 'P-BACHELOR-EDIT3');
  assert.equal(e3.price, 300000);
  assert.equal(e3.unitPrice, 100000);
  const now = paperOrder(x, { task: 'edit', typeId: 'bachelor', extra: { pages: 20, editLevel: 'complete' } });
  assert.equal(now.quote.total, 300000);
  assert.equal(now.quote.quoteRequired, false);
});

/* ------------------------------------------------------------------ 결제 장부(2026-12-01) */
t('결제 장부 정정: 견적을 30만 원으로 바꾼 직후 누른 결제 확인을 바로잡아 실제 받은 29,000원만 남김(고객 메일·단계 변화 없음)', () => {
  const x = makeEnv({ now: '2026-11-26T18:49:00+09:00' });
  const r = editOrder(x, { level: 'basic' });
  let token = x.login();
  x.ok('adminSetQuote', { adminToken: token, orderNo: r.orderNo, total: 300000, eta: '2026-12-01', message: '결제는 30만원으로 부탁드립니다.' });
  const wrong = x.ok('adminConfirmPayment', { adminToken: token, orderNo: r.orderNo }).order;
  assert.equal(wrong.paidAmount, 300000, '금액 없이 누르면 요청 금액이 받은 돈으로 잡힘(재현)');
  const p300 = wrong.paymentsAll.find((p) => p.amount === 300000);
  const p29 = wrong.paymentsAll.find((p) => p.amount === 29000);
  assert.equal(p29.status, 'cancelled');
  x.env.clock.set(new Date('2026-12-01T08:40:00+09:00'));
  token = x.login();
  const mails = x.env.state.mails.length;
  x.fail('adminFixPayment', { adminToken: token, orderNo: r.orderNo, paymentId: p300.id, op: 'void' }, 'invalid');
  x.fail('adminFixPayment', { orderNo: r.orderNo, paymentId: p300.id, op: 'void', note: 'x' }, 'admin_required');
  x.ok('adminFixPayment', { adminToken: token, orderNo: r.orderNo, paymentId: p300.id, op: 'void', note: '30만 원은 받지 않음. 견적 직후 결제 확인을 잘못 누름' });
  x.fail('adminFixPayment', { adminToken: token, orderNo: r.orderNo, paymentId: p300.id, op: 'void', note: '두 번' }, 'invalid');
  x.ok('adminFixPayment', { adminToken: token, orderNo: r.orderNo, paymentId: p29.id, op: 'received', date: '2026-11-26T18:55:40+09:00', method: 'skkc', note: '아임웹 주문 내역에서 29,000원 결제 확인' });
  const fixed = x.ok('adminFixPayment', { adminToken: token, orderNo: r.orderNo, op: 'total', amount: 29000, note: '30만 원 견적은 결제되지 않아 처음 금액으로' }).order;
  assert.deepEqual([fixed.amount, fixed.paidAmount, fixed.payStatus, fixed.amountDue], [29000, 29000, 'paid', 0]);
  assert.equal(fixed.quote.total, 29000);
  assert.deepEqual(fixed.quote.lines.map((l) => l.amount), [29000]);
  assert.deepEqual(fixed.paymentsAll.map((p) => [p.amount, p.status]).sort(), [[29000, 'confirmed'], [300000, 'cancelled']].sort());
  assert.equal(fixed.status, 'in_progress', '정정은 단계를 바꾸지 않음');
  assert.match(fixed.paidAt, /^2026-11-26T18:55:40/);
  assert.equal(x.env.state.mails.slice(mails).filter((m) => m.to.includes(CONTACT.email)).length, 0, '정정은 고객 메일 없음');
  assert.ok(fixed.historyAll.some((h) => /결제 장부 정정: 받음 → 받지 않음\(취소\) 300,000원/.test(h.internal)));
  assert.ok(fixed.paymentsAll.find((p) => p.amount === 300000).memoAll.includes('정정 12/1'));
  // 고객 화면: 취소된 결제는 보이지 않고 29,000원 결제만, 정정 기록도 보이지 않음
  const c = x.ok('getOrder', { orderNo: r.orderNo, token: r.token }).order;
  assert.deepEqual(c.payments.map((p) => [p.amount, p.status]), [[29000, 'confirmed']]);
  assert.equal(c.amount, 29000);
  assert.ok(!c.timeline.some((h) => /정정/.test(h.message)));
  assert.ok(!(c.quote.changes || []).length, '고객 화면 금액 변경 사유에 싣지 않음');
  // 대시보드·장부: 11월에 받은 돈 29,000원
  const d = x.ok('adminDashboard', { adminToken: token });
  assert.deepEqual([d.money.prev.key, d.money.prev.sum, d.money.month.key, d.money.month.sum], ['2026-11', 29000, '2026-12', 0]);
  assert.equal(d.counts.issues, 0);
  assert.equal(d.counts.dueToday, 1, '예정일(12/1)은 그대로');
  const l = x.ok('adminLedger', { adminToken: token, month: '2026-11' });
  assert.deepEqual([l.totals.received, l.totals.cancelled, l.orders.length], [29000, 300000, 1]);
  assert.equal(l.orders[0].paidAmount, 29000);
  assert.ok(l.months.some((m) => m.key === '2026-11' && m.sum === 29000));
  assert.equal(x.ok('adminLedger', { adminToken: token, month: '2026-12' }).entries.length, 0);
  assert.equal(x.ok('adminLedger', { adminToken: token }).entries.length, 2);
  // 되돌리기도 됨: 다시 결제 대기로 → 받을 돈 271,000원(작업 중 주문)
  const back = x.ok('adminFixPayment', { adminToken: token, orderNo: r.orderNo, paymentId: p300.id, op: 'pending', note: '시험' }).order;
  assert.equal(back.amountDue, 300000);
  const d2 = x.ok('adminDashboard', { adminToken: token });
  assert.equal(d2.money.receivable, 300000);
  assert.equal(d2.counts.issues, 0);
  x.ok('adminFixPayment', { adminToken: token, orderNo: r.orderNo, paymentId: p300.id, op: 'void', note: '시험 끝' });
  // 받은 결제 직접 추가와 금액 정정
  const add = x.ok('adminFixPayment', { adminToken: token, orderNo: r.orderNo, op: 'add', amount: 10000, kind: 'extra', date: '2026-11-30', note: '통장 입금 추가' }).order;
  assert.deepEqual([add.paidAmount, add.payStatus], [39000, 'paid']);
  assert.equal(x.ok('adminDashboard', { adminToken: token }).issues[0].issue.kind, 'over');
  const pAdd = add.paymentsAll.find((p) => p.amount === 10000);
  const fixedAmt = x.ok('adminFixPayment', { adminToken: token, orderNo: r.orderNo, paymentId: pAdd.id, op: 'amount', amount: 1000, note: '금액 오기' }).order;
  assert.equal(fixedAmt.paidAmount, 30000);
  x.fail('adminFixPayment', { adminToken: token, orderNo: r.orderNo, op: 'nope', note: 'x' }, 'invalid');
});

t('결제 확인: 실제 받은 금액을 적으면 그만큼만 받은 돈으로, 남은 금액은 결제 대기로 두거나 받지 않기로 하면 주문 금액을 낮춤', () => {
  const x = makeEnv();
  const token = x.login();
  const a = editOrder(x, { level: 'complete' });
  const pa = x.ok('adminGetOrder', { adminToken: token, orderNo: a.orderNo }).order.paymentsAll[0];
  assert.equal(pa.amount, 300000);
  x.fail('adminConfirmPayment', { adminToken: token, orderNo: a.orderNo, paymentId: pa.id, amount: 0 }, 'invalid');
  const o1 = x.ok('adminConfirmPayment', { adminToken: token, orderNo: a.orderNo, paymentId: pa.id, amount: 29000, date: '2026-11-01' }).order;
  assert.deepEqual([o1.amount, o1.paidAmount, o1.amountDue, o1.payStatus, o1.status], [300000, 29000, 271000, 'partial', 'in_progress']);
  assert.match(o1.paymentsAll.find((p) => p.status === 'confirmed').confirmedAt, /^2026-11-01T12:00/);
  assert.ok(o1.paymentsAll.some((p) => p.status === 'requested' && p.amount === 271000 && /남은 금액/.test(p.memoAll)));
  const b = editOrder(x, { level: 'complete' });
  const o2 = x.ok('adminConfirmPayment', { adminToken: token, orderNo: b.orderNo, amount: 29000, rest: 'drop' }).order;
  assert.deepEqual([o2.amount, o2.paidAmount, o2.amountDue, o2.payStatus], [29000, 29000, 0, 'paid']);
  assert.equal(o2.quote.total, 29000);
  x.fail('adminConfirmPayment', { adminToken: token, orderNo: b.orderNo, amount: 1000 }, 'no_payment');
  // 미래 날짜는 오늘로
  const c = editOrder(x, { level: 'basic' });
  const o3 = x.ok('adminConfirmPayment', { adminToken: token, orderNo: c.orderNo, amount: 29000, date: '2027-05-01' }).order;
  assert.match(o3.paidAt, /^2026-11-02/);
});

t('오늘의 작업: 결제 확인·오늘 전달·지난 예정일·장부 확인과 돈 요약, 따로 보낸 주문은 고객 메일 없이 전달 완료', () => {
  const x = makeEnv({ now: '2026-11-24T14:00:00+09:00' });
  let token = x.login();
  const a = editOrder(x, { level: 'basic' });
  x.ok('claimPayment', { orderNo: a.orderNo, token: a.token, method: 'skkc', payerName: '김연구' });
  x.ok('adminSetEta', { adminToken: token, orderNo: a.orderNo, eta: '2026-11-27' });
  const b = editOrder(x, { level: 'basic' });
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: b.orderNo, amount: 29000 });
  x.ok('adminSetEta', { adminToken: token, orderNo: b.orderNo, eta: '2026-12-01' });
  const c = editOrder(x, { level: 'basic' });
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: c.orderNo, status: 'in_progress', notify: false });
  x.env.clock.set(new Date('2026-12-01T08:30:00+09:00'));
  token = x.login();
  const d = x.ok('adminDashboard', { adminToken: token });
  assert.equal(d.today, '2026-12-01');
  assert.deepEqual([d.counts.payment, d.claims[0].orderNo, d.claims[0].claimAmount], [1, a.orderNo, 29000]);
  assert.deepEqual([d.counts.overdue, d.counts.dueToday], [1, 1]);
  assert.deepEqual(d.due.map((v) => v.orderNo), [a.orderNo, b.orderNo]);
  assert.deepEqual(d.issues.map((v) => [v.orderNo, v.issue.kind]), [[c.orderNo, 'nopay']]);
  assert.deepEqual([d.money.prev.sum, d.money.month.sum, d.money.claimed, d.money.receivable], [29000, 0, 29000, 29000]);
  assert.equal(d.revenue.month, 0);
  assert.ok(d.queue.length >= 3);
  // 따로 보낸 주문: 보낸 날을 적고 고객 메일 없이 전달 완료로 표시
  const n = x.env.state.mails.length;
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: b.orderNo, status: 'delivered', notify: false, date: '2026-11-30', internal: '메일로 따로 보냄' });
  assert.equal(x.env.state.mails.slice(n).filter((m) => m.to.includes(CONTACT.email)).length, 0);
  const ob = x.ok('getOrder', { orderNo: b.orderNo, token: b.token }).order;
  assert.match(ob.deliveredAt, /^2026-11-30/);
  assert.ok(ob.timeline.some((h) => h.status === 'delivered' && h.message === '결과물을 전달했습니다.'));
  const d2 = x.ok('adminDashboard', { adminToken: token });
  assert.equal(d2.counts.dueToday, 0);
  assert.equal(d2.counts.delivered30, 1);
  // 결과물 파일을 올리고 전달하면 예전처럼 내려받기 안내와 메일
  x.ok('adminUploadResult', { adminToken: token, orderNo: a.orderNo, name: '결과.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX });
  const m2 = x.env.state.mails.length;
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: a.orderNo, status: 'delivered' });
  assert.ok(x.env.state.mails.slice(m2).some((m) => m.to.includes(CONTACT.email)));
  assert.ok(x.ok('getOrder', { orderNo: a.orderNo, token: a.token }).order.timeline.some((h) => /내려받으실 수 있습니다/.test(h.message)));
});

// 2026-12-01 운영자 요청: 결과물을 올려 전달하면 고객 메일에 파일을 첨부한다
t('전달 메일: 결과물을 첨부하고, 수정본은 새 파일만, 용량을 넘거나 끄면 내려받기 버튼만', () => {
  const x = makeEnv();
  const MIME_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const r = paperOrder(x);
  const auth = { orderNo: r.orderNo, token: r.token };
  x.ok('submitOrder', auth);
  const token = x.login();
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: r.orderNo });
  x.ok('adminUploadResult', { adminToken: token, orderNo: r.orderNo, name: '최종본.docx', mime: MIME_DOCX, data: DOCX });
  const toCustomer = (from) => x.env.state.mails.slice(from).filter((m) => m.to.includes(CONTACT.email));
  let n = x.env.state.mails.length;
  const d1 = x.ok('adminUpdateStatus', { adminToken: token, orderNo: r.orderNo, status: 'delivered', message: '표와 각주까지 확인해 주세요.' });
  let m = toCustomer(n);
  assert.equal(m.length, 1);
  assert.match(m[0].subject, /^\[논문AI\] 결과물이 전달되었습니다/);
  assert.deepEqual(m[0].attachments.map((a) => a.name), ['최종본.docx']);
  assert.equal(m[0].attachments[0].data.toString('base64'), DOCX);
  assert.match(m[0].htmlBody, /이 메일에 첨부해 보내 드립니다/);
  assert.match(m[0].htmlBody, /표와 각주까지 확인해 주세요/);
  assert.deepEqual(d1.mail.attached, ['최종본.docx']);
  assert.equal(d1.mail.to, 'ki***@example.com');
  assert.equal(x.ok('getOrder', auth).order.files.results.length, 1);
  // 수정 요청 → 수정본을 올려 다시 전달: 새로 올린 파일만 첨부, 제목은 '수정한 결과물'
  x.env.clock.advance(60 * 1000);
  x.ok('addMessage', { ...auth, type: 'revision', text: '표 2를 고쳐 주세요.' });
  x.env.clock.advance(60 * 1000);
  x.ok('adminUploadResult', { adminToken: token, orderNo: r.orderNo, name: '최종본_수정.docx', mime: MIME_DOCX, data: DOCX });
  n = x.env.state.mails.length;
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: r.orderNo, status: 'delivered' });
  m = toCustomer(n);
  assert.match(m[0].subject, /수정한 결과물이 전달되었습니다/);
  assert.deepEqual(m[0].attachments.map((a) => a.name), ['최종본_수정.docx']);
  assert.equal(x.ok('getOrder', auth).order.files.results.length, 2);
  // 첨부 용량을 넘으면 첨부 없이 내려받기 버튼만
  x.ok('adminSaveSettings', { adminToken: token, settings: { mailAttachMB: '0' } });
  n = x.env.state.mails.length;
  const d3 = x.ok('adminUpdateStatus', { adminToken: token, orderNo: r.orderNo, status: 'delivered' });
  m = toCustomer(n);
  assert.equal(m[0].attachments.length, 0);
  assert.match(m[0].subject, /^\[논문AI\] 결과물이 전달되었습니다/, '새 파일 없이 다시 보내면 그냥 결과물');
  assert.match(m[0].htmlBody, /아래 버튼을 눌러 내려받아 주세요/);
  assert.doesNotMatch(m[0].htmlBody, /첨부해 보내 드립니다/);
  assert.equal(d3.mail.skipped, 'size');
  // attach:false면 첨부하지 않음
  x.ok('adminSaveSettings', { adminToken: token, settings: { mailAttachMB: '18' } });
  n = x.env.state.mails.length;
  const d4 = x.ok('adminUpdateStatus', { adminToken: token, orderNo: r.orderNo, status: 'delivered', attach: false });
  assert.equal(toCustomer(n)[0].attachments.length, 0);
  assert.equal(d4.mail.skipped, 'off');
  // 따로 보냄(notify:false)은 메일 없음
  n = x.env.state.mails.length;
  const d5 = x.ok('adminUpdateStatus', { adminToken: token, orderNo: r.orderNo, status: 'delivered', notify: false });
  assert.equal(toCustomer(n).length, 0);
  assert.equal(d5.mail, null);
  assert.ok(x.ok('adminGetOrder', { adminToken: token, orderNo: r.orderNo }).order.historyAll.some((h) => /전달 메일: 파일 1개 첨부/.test(h.internal || '')));
  // 전달 뒤(수정 요청 없이) 파일을 더 올려 보내면 '추가 결과물', 새 파일만 첨부
  x.env.clock.advance(60 * 1000);
  x.ok('adminUploadResult', { adminToken: token, orderNo: r.orderNo, name: '부록.docx', mime: MIME_DOCX, data: DOCX });
  n = x.env.state.mails.length;
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: r.orderNo, status: 'delivered' });
  m = toCustomer(n);
  assert.match(m[0].subject, /추가 결과물이 전달되었습니다/);
  assert.deepEqual(m[0].attachments.map((a) => a.name), ['부록.docx']);
});

// 2026-12-01 운영자 요청: 로그인 화면에서 운영자 메일 확인 코드로 비밀번호(8자 이상)를 직접 정한다
t('비밀번호 새로 정하기: 운영자 메일 코드, 8자 이상, 5번 틀리면 무효, 15분 만료, 바꾸면 예전 로그인 풀림', () => {
  const x = makeEnv();
  const oldToken = x.login();
  const codeOf = () => x.env.state.mails.filter((m) => /관리자 비밀번호 확인 코드/.test(m.subject)).pop().subject.match(/(\d{6})$/)[1];
  const other = (c) => (c === '111111' ? '222222' : '111111');
  x.fail('adminResetPassword', { code: '123456', next: 'abcd1234' }, 'code_expired');
  const req = x.ok('adminResetRequest', {});
  assert.equal(req.sent, true);
  assert.ok(req.to.length && req.to.every((e) => /\*\*\*@/.test(e)), '받는 주소는 가려서 보여 줌');
  const code = codeOf();
  const mail = x.env.state.mails.filter((m) => /관리자 비밀번호 확인 코드/.test(m.subject)).pop();
  assert.ok(mail.htmlBody.includes(code));
  assert.ok(!mail.to.includes(CONTACT.email), '고객에게 가면 안 됨');
  x.fail('adminResetPassword', { code, next: '1234567' }, 'invalid');
  x.fail('adminResetPassword', { code: other(code), next: 'abcd1234' }, 'code_wrong');
  const done = x.ok('adminResetPassword', { code, next: '12345678' });
  assert.ok(done.adminToken);
  x.fail('adminDashboard', { adminToken: oldToken }, 'admin_required');
  x.ok('adminDashboard', { adminToken: done.adminToken });
  x.ok('adminLogin', { password: '12345678' });
  x.fail('adminLogin', { password: x.setup.password }, 'login_failed');
  x.fail('adminResetPassword', { code, next: 'zzzz9999' }, 'code_expired');
  assert.ok(x.env.state.mails.some((m) => /관리자 비밀번호가 바뀌었습니다/.test(m.subject)));
  // 5번 틀리면 그 코드는 무효
  x.env.clock.advance(16 * 60 * 1000);
  x.ok('adminResetRequest', {});
  const code2 = codeOf();
  for (let i = 0; i < 4; i++) x.fail('adminResetPassword', { code: other(code2), next: 'abcd1234' }, 'code_wrong');
  x.fail('adminResetPassword', { code: other(code2), next: 'abcd1234' }, 'code_expired');
  x.fail('adminResetPassword', { code: code2, next: 'abcd1234' }, 'code_expired');
  // 15분이 지나면 만료, 코드 요청은 한 시간에 3번까지
  x.env.clock.advance(16 * 60 * 1000);
  x.ok('adminResetRequest', {});
  const code3 = codeOf();
  x.env.clock.advance(16 * 60 * 1000);
  x.fail('adminResetPassword', { code: code3, next: 'abcd1234' }, 'code_expired');
  x.fail('adminResetRequest', {}, 'rate_limited');
  x.ok('adminLogin', { password: '12345678' });
});

t('비밀번호 확인 코드: 메일 한도를 다 쓰면 코드를 만들지 않고 이유를 알림', () => {
  const x = makeEnv();
  const env = x.env;
  // 남은 한도를 다 씀
  env.load(`function burnQuota_() { var n = MailApp.getRemainingDailyQuota(); for (var i = 0; i < n; i++) MailApp.sendEmail('burn' + i + '@example.com', 's', 'b'); return MailApp.getRemainingDailyQuota(); }`, 'burn.gs');
  assert.equal(env.call('burnQuota_'), 0);
  const j = x.fail('adminResetRequest', {}, 'mail_failed');
  assert.match(j.message, /메일 보내기 한도/);
  x.fail('adminResetPassword', { code: '123456', next: 'abcd1234' }, 'code_expired');
});

// 2026-12-01: 주문 목록(adminListOrders)이 두 번째 주문부터 오류 나던 것(adminRow_에 순번이 결제 기록 자리로 들어감)
t('관리자 주문 목록: 주문이 여러 개여도 열리고 받은 금액은 결제 장부 기준', () => {
  const x = makeEnv();
  const token = x.login();
  const a = paperOrder(x);
  x.ok('submitOrder', { orderNo: a.orderNo, token: a.token });
  const b = paperOrder(x);
  x.ok('submitOrder', { orderNo: b.orderNo, token: b.token });
  const c = paperOrder(x);
  x.ok('submitOrder', { orderNo: c.orderNo, token: c.token });
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: b.orderNo });
  for (const status of ['', 'active', 'all', 'pending_payment']) {
    const l = x.ok('adminListOrders', { adminToken: token, status });
    assert.ok(l.orders.length >= (status === 'pending_payment' ? 2 : 3), `${status || '기본'}: ${l.orders.length}개`);
  }
  const rows = x.ok('adminListOrders', { adminToken: token, status: 'all' }).orders;
  const rb = rows.find((r) => r.orderNo === b.orderNo);
  assert.equal(rb.paidAmount, b.clientTotal);
  assert.equal(rows.find((r) => r.orderNo === a.orderNo).paidAmount, 0);
});

// 2026-12-01 운영자 요청: 대시보드에서 의뢰인 파일 받기·요청 확인·결과물 올리기를 한 번에
t('대시보드 작업할 주문: 의뢰인 파일, 주문서 요청, 답하지 않은 고객 메시지, 자료 보완 대기 주문까지 함께 보냄', () => {
  const x = makeEnv();
  const token = x.login();
  const input = { common: { fieldId: 'edu', title: '대시보드 확인 주제', keywords: [], method: 'auto', due: '', request: '표는 APA 7판, 참고문헌은 최근 5년 위주로 부탁드려요.' }, paper: { typeId: 'master', task: 'full' }, addons: {} };
  const q = computeQuote(DEFAULT_CATALOG, { service: 'paper', paper: input.paper, addons: input.addons });
  const r = x.ok('createOrder', { service: 'paper', input, contact: CONTACT, pin: '2468', consents: CONSENTS, design: { title: input.common.title }, clientQuote: { total: q.total } });
  const auth = { orderNo: r.orderNo, token: r.token };
  x.ok('uploadFile', { ...auth, slot: 'materials', name: '참고자료.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX });
  x.ok('submitOrder', auth);
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: r.orderNo });
  x.ok('addMessage', { ...auth, type: 'question', text: '그림 번호도 넣어 주세요.' });
  const m = paperOrder(x);
  x.ok('submitOrder', { orderNo: m.orderNo, token: m.token });
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: m.orderNo });
  x.ok('adminRequestMaterials', { adminToken: token, orderNo: m.orderNo, items: ['학교 양식'], message: '' });
  const d = x.ok('adminDashboard', { adminToken: token });
  const w = d.queue.find((v) => v.orderNo === r.orderNo);
  assert.ok(w, '작업할 주문에 없음');
  assert.deepEqual(w.files.customer.map((f) => f.name), ['참고자료.docx']);
  assert.ok(w.files.customer[0].id);
  assert.equal(w.files.results, 0);
  assert.equal(w.input.common.request, input.common.request);
  assert.equal(w.email, CONTACT.email);
  assert.deepEqual(w.msgs.map((v) => v.text), ['그림 번호도 넣어 주세요.']);
  const wm = d.queue.find((v) => v.orderNo === m.orderNo);
  assert.ok(wm && wm.status === 'needs_materials', '자료 보완 대기 주문');
  // 받은 파일은 대시보드의 id로 바로 내려받음
  const dl = x.ok('adminDownloadFile', { adminToken: token, orderNo: r.orderNo, fileId: w.files.customer[0].id });
  assert.equal(dl.data, DOCX);
});

t('요청 흐름: 주문서 다음의 고객 문의, 여러 파일(알림 한 번), 메일로 받은 요청·첨부, 운영자 답장을 시간순으로 이어서 보여 주고 알림 메일에도 전부', () => {
  const x = makeEnv({ now: '2026-12-03T14:47:00+09:00' });
  const token = x.login();
  const input = { common: { fieldId: 'admin', fieldText: '행정학', title: '지역 행정 서비스의 주민 만족도 연구', keywords: [], method: 'auto', due: '', request: '논문 양식: 40자 25행, 한글, 각주 9p' }, paper: { typeId: 'bachelor', task: 'full', pages: 30 }, addons: {} };
  const q = computeQuote(DEFAULT_CATALOG, { service: 'paper', paper: input.paper, addons: input.addons });
  const r = x.ok('createOrder', { service: 'paper', input, contact: CONTACT, pin: '2468', consents: CONSENTS, design: { title: input.common.title }, clientQuote: { total: q.total } });
  const auth = { orderNo: r.orderNo, token: r.token };
  x.ok('uploadFile', { ...auth, slot: 'materials', name: '처음 낸 자료.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX });
  x.ok('submitOrder', auth);
  x.ok('claimPayment', { ...auth, method: 'skkc', payerName: CONTACT.name });
  x.env.clock.advance(10 * 60000);
  x.ok('addMessage', { ...auth, type: 'question', text: 'AI 유사도나 표절률도 검사해서 보내 주시나요?' });
  x.env.clock.advance(3 * 60000);
  const before = x.env.state.mails.length;
  x.ok('uploadFile', { ...auth, slot: 'other', name: '연구계획서 수정본.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX, batch: true });
  x.ok('uploadFile', { ...auth, slot: 'other', name: '교수님 메모.pdf', mime: 'application/pdf', data: PDF, batch: true });
  assert.equal(x.env.state.mails.length, before, '파일마다 운영자 메일을 보내면 안 됨(batch)');
  const fa = x.ok('filesAdded', auth);
  assert.equal(fa.sent, true);
  assert.equal(fa.files, 2);
  assert.equal(x.ok('filesAdded', auth).sent, false, '같은 파일을 두 번 알림');
  const fileMails = x.env.state.mails.slice(before).filter((m) => /자료 추가/.test(m.subject));
  assert.equal(fileMails.length, 1, '자료 추가 메일은 한 통');
  const fm = fileMails[0];
  assert.ok(fm.subject.includes(CONTACT.name), fm.subject);
  assert.equal(fm.replyTo, CONTACT.email);
  for (const s of ['고객이 올린 자료', '연구계획서 수정본.docx', '교수님 메모.pdf', '요청 사항', '논문 양식: 40자 25행', '주문서 다음에 들어온 요청 3건(시간순)', 'AI 유사도나 표절률도', '새로 온 내용']) assert.ok(fm.htmlBody.includes(s), `자료 추가 메일에 '${s}' 없음`);
  assert.ok(!fm.htmlBody.includes('처음 낸 자료.docx</td>') || fm.htmlBody.indexOf('주문서 다음에 들어온 요청') > 0);
  // 메일로 받은 요청 붙이기: 관리자만, 내용이나 파일이 있어야
  x.fail('adminAddRequest', { orderNo: r.orderNo, text: '권한 없음' }, 'admin_required');
  x.fail('adminAddRequest', { adminToken: token, orderNo: r.orderNo, text: '  ' }, 'invalid');
  x.env.clock.advance(5 * 60000);
  const mailsBefore = x.env.state.mails.length;
  const got = new Date(Date.parse('2026-12-03T15:03:00+09:00')).toISOString();
  const add = x.ok('adminAddRequest', { adminToken: token, orderNo: r.orderNo, text: '3장에 사례 연구 5개를 꼭 넣어 주세요.\n국내 문헌 위주로요.', receivedAt: got, files: [{ name: '학교 양식.hwp', mime: 'application/x-hwp', data: DOCX }] });
  assert.equal(x.env.state.mails.length, mailsBefore, '메일로 받은 요청을 붙여도 고객·운영자에게 메일을 보내지 않음');
  const th = add.order.thread;
  assert.deepEqual(th.map((v) => v.label), ['추가 요청·문의', '자료 추가', '자료 추가', '메일로 받은 요청', '메일로 받은 자료']);
  assert.ok(th.every((v, k) => k === 0 || String(th[k - 1].at) <= String(v.at)), '시간순이 아님');
  assert.equal(th[3].at, '2026-12-03T15:03:00+09:00', '받은 때를 적으면 그 시각으로');
  assert.equal(th[4].name, '학교 양식.hwp');
  assert.ok(th[4].fileId);
  assert.ok(!th.some((v) => v.name === '처음 낸 자료.docx'), '주문서와 함께 낸 자료는 흐름에 넣지 않음');
  // 대시보드 작업할 주문에도 같은 흐름, 메일로 받은 요청은 '답하지 않은 메시지'로 세지 않음
  const d = x.ok('adminDashboard', { adminToken: token });
  const w = d.queue.find((v) => v.orderNo === r.orderNo);
  assert.ok(w, '작업할 주문에 없음');
  assert.deepEqual(w.thread.map((v) => v.label), th.map((v) => v.label));
  assert.ok(!d.unread.some((u) => /사례 연구 5개/.test(u.text)), '붙인 메일이 답하지 않은 메시지로 잡힘');
  assert.ok(d.unread.some((u) => /AI 유사도/.test(u.text)));
  // 운영자 답장도 흐름에, 고객이 또 물으면 알림 메일에 지금까지 전부 + 새로 온 내용 표시
  x.ok('adminSendMessage', { adminToken: token, orderNo: r.orderNo, text: 'AI 유사도 검사는 포함되지 않지만 표절 점검은 해 드려요.' });
  x.env.clock.advance(60000);
  const m2 = x.env.state.mails.length;
  x.ok('addMessage', { ...auth, type: 'question', text: '목차는 서론-본론-결론으로 부탁드려요.' });
  const ask = x.env.state.mails.slice(m2).find((m) => /고객 문의/.test(m.subject));
  assert.ok(ask, '고객 문의 메일 없음');
  for (const s of ['주문서 다음에 들어온 요청 7건(시간순)', 'AI 유사도나 표절률도', '연구계획서 수정본.docx', '3장에 사례 연구 5개', '학교 양식.hwp', '운영자 답장', '목차는 서론-본론-결론으로', '새로 온 내용']) assert.ok(ask.htmlBody.includes(s), `고객 문의 메일에 '${s}' 없음`);
  assert.ok(ask.htmlBody.indexOf('3장에 사례 연구') < ask.htmlBody.lastIndexOf('목차는 서론-본론-결론으로'), '흐름이 시간순이 아님');
  // 관리자 주문 화면에도 흐름, 고객 화면에는 흐름 없이 본인 메시지만(메일로 보낸 요청 포함)
  const ao = x.ok('adminGetOrder', { adminToken: token, orderNo: r.orderNo }).order;
  assert.equal(ao.thread.length, 7);
  assert.equal(ao.thread[5].label, '운영자 답장');
  const co = x.ok('getOrder', auth).order;
  assert.equal(co.thread, undefined, '고객 화면에 관리자용 흐름이 나감');
  assert.ok(co.messages.some((m) => m.type === 'email' && /사례 연구 5개/.test(m.text)));
  // 예전 화면(batch 없이 올림)은 파일마다 알림(10분에 한 번)
  x.env.clock.advance(11 * 60000);
  const m3 = x.env.state.mails.length;
  x.ok('uploadFile', { ...auth, slot: 'other', name: '예전 화면.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX });
  assert.equal(x.env.state.mails.slice(m3).filter((m) => /자료 추가/.test(m.subject)).length, 1);
});

t('요청 흐름: 주문서를 내기 전(작성 중) 파일은 흐름에 없고 filesAdded도 알리지 않음', () => {
  const x = makeEnv();
  const r = paperOrder(x);
  const auth = { orderNo: r.orderNo, token: r.token };
  x.ok('uploadFile', { ...auth, slot: 'materials', name: '작성 중 자료.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: DOCX, batch: true });
  assert.equal(x.ok('filesAdded', auth).sent, false);
  x.ok('submitOrder', auth);
  const token = x.login();
  const o = x.ok('adminGetOrder', { adminToken: token, orderNo: r.orderNo }).order;
  assert.deepEqual(o.thread, []);
  const mail = x.env.state.mails.find((m) => /신규 주문/.test(m.subject));
  assert.ok(mail && !mail.htmlBody.includes('주문서 다음에 들어온 요청'), '추가 요청이 없으면 흐름 칸을 넣지 않음');
});

t('메일로 받은 요청 붙이기: 받은 때가 주문서보다 앞이어도 첨부까지 흐름 맨 앞에, 미래·너무 옛날 시각은 붙인 시각으로', () => {
  const x = makeEnv({ now: '2026-12-03T17:15:00+09:00' });
  const token = x.login();
  const r = paperOrder(x);
  x.ok('submitOrder', { orderNo: r.orderNo, token: r.token });
  x.env.clock.advance(30 * 60000);
  const early = new Date(Date.parse('2026-12-03T16:50:00+09:00')).toISOString();
  const a = x.ok('adminAddRequest', { adminToken: token, orderNo: r.orderNo, text: '주문 전에 보낸 메일입니다.', receivedAt: early, files: [{ name: '미리 보낸 양식.pdf', mime: 'application/pdf', data: PDF }] }).order;
  assert.deepEqual(a.thread.map((v) => v.label), ['메일로 받은 요청', '메일로 받은 자료']);
  assert.equal(a.thread[0].at, '2026-12-03T16:50:00+09:00');
  const future = new Date(Date.parse('2026-12-04T09:00:00+09:00')).toISOString();
  const b = x.ok('adminAddRequest', { adminToken: token, orderNo: r.orderNo, text: '미래 시각', receivedAt: future }).order;
  assert.equal(b.thread[b.thread.length - 1].at, '2026-12-03T17:45:00+09:00', '미래 시각은 붙인 시각으로');
  const old = new Date(Date.parse('2026-11-20T09:00:00+09:00')).toISOString();
  const c = x.ok('adminAddRequest', { adminToken: token, orderNo: r.orderNo, text: '너무 옛날', receivedAt: old }).order;
  assert.equal(c.thread[c.thread.length - 1].text, '너무 옛날');
  assert.equal(c.thread[c.thread.length - 1].at, '2026-12-03T17:45:00+09:00', '주문 하루 전보다 앞선 시각은 붙인 시각으로');
  // 내가 메일로 보낸 답장도 붙이기: 운영자 메일 답장, 고객 화면에는 없음, 파일은 안 됨
  x.fail('adminAddRequest', { adminToken: token, orderNo: r.orderNo, from: 'admin', text: '첨부 포함', files: [{ name: 'x.pdf', mime: 'application/pdf', data: PDF }] }, 'invalid');
  const d = x.ok('adminAddRequest', { adminToken: token, orderNo: r.orderNo, from: 'admin', text: '배정되었고 기한 안에 보내 드릴게요.' }).order;
  const last = d.thread[d.thread.length - 1];
  assert.equal(last.label, '운영자 메일 답장');
  assert.equal(last.from, 'admin');
  const co = x.ok('getOrder', { orderNo: r.orderNo, token: r.token }).order;
  assert.ok(!co.messages.some((m) => /기한 안에 보내 드릴게요/.test(m.text)), '메일로 보낸 답장이 고객 화면에 나감');
});

// ---------------------------------------------------------------- contact@ 메일 자동 붙이기(45_mailin)
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 3)]);
const HWP = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(3000, 5)]);
const quoteOf = (orderNo, to) => `\n\n-----Original Message-----\nFrom: "논문AI"<owner@skkc.test>\nTo: <${to}>;\nCc:\nSent: 2026-12-03 (목) 14:48:13 (GMT+09:00)\nSubject: [논문AI] 작업 순서에 배정되었습니다 (${orderNo})\n\n논문AI\n\n작업 순서에 배정되었습니다\n\n주문번호\t${orderNo}\n이 메일에 답장하시면 담당자에게 전달됩니다.`;
const paidOrder = (x, contact = CONTACT) => {
  const input = { common: { fieldId: 'admin', fieldText: '행정학', title: '지역 행정 연구', keywords: [], method: 'auto', due: '', request: '40자 25행, 한글' }, paper: { typeId: 'bachelor', task: 'full', pages: 30 }, addons: {} };
  const q = computeQuote(DEFAULT_CATALOG, { service: 'paper', paper: input.paper, addons: input.addons });
  const r = x.ok('createOrder', { service: 'paper', input, contact, pin: '2468', consents: CONSENTS, design: { title: input.common.title }, clientQuote: { total: q.total } });
  const auth = { orderNo: r.orderNo, token: r.token };
  x.ok('submitOrder', auth);
  x.ok('claimPayment', { ...auth, method: 'skkc', payerName: contact.name });
  return auth;
};
const msgRows = (x) => x.env.sheetValues(x.env.call('prop_', 'SPREADSHEET_ID'), '메시지').slice(1);

t('메일 자동 붙이기: 주문 고객이 contact@로 보낸 답장은 본문(인용 뺌)과 첨부까지 흐름에 붙고 알림 한 통, 다른 메일·되돌아온 알림은 무시, 다시 읽어도 한 번만', () => {
  const x = makeEnv({ now: '2026-12-03T14:47:00+09:00' });
  const token = x.login();
  const auth = paidOrder(x);
  const res0 = x.env.call('installMailIn');
  assert.equal(res0.checked, 0);
  assert.ok(x.env.state.triggers.some((tr) => (tr.handler || tr.handlerFunction) === 'mailInJob'), '5분 트리거가 없음');
  x.env.clock.advance(4 * 60000);
  const at = Date.parse('2026-12-03T14:51:00+09:00');
  x.env.gmail.receive({ from: '김연구 <kim@example.com>', to: 'contact@skkc.co.kr', subject: `RE: [논문AI] 작업 순서에 배정되었습니다 (${auth.orderNo})`, date: at,
    body: '학교 양식을 보내드립니다.' + quoteOf(auth.orderNo, 'kim@example.com'), attachments: [{ name: 'format.jpeg', contentType: 'image/jpeg', data: JPEG }, { name: 'logo.png', inline: true, data: 'x' }] });
  x.env.gmail.receive({ from: '성균관컨설팅 <contact@skkc.co.kr>', to: 'owner@skkc.test', subject: '[성균관컨설팅] [202600000000001] 주문에 대한 결제가 완료되었습니다.', body: '결제정보 59,000원 kim@example.com', date: at });
  x.env.gmail.receive({ from: '최가람 <stranger@example.org>', to: 'contact@skkc.co.kr', subject: '다른 서비스 결제 문의', body: '확인 부탁드립니다', date: at });
  x.env.gmail.receive({ from: '논문AI <owner@skkc.test>', to: 'contact@skkc.co.kr', replyTo: 'kim@example.com', subject: '[논문AI] 고객 문의 · 김연구 · 학사', body: '이 메일에 답장하면 주문자(kim@example.com)에게 바로 갑니다.', date: at });
  x.env.gmail.receive({ from: 'contact@skkc.co.kr', to: 'contact@skkc.co.kr', replyTo: 'kim@example.com', subject: '[논문AI] 메일로 받은 요청 · 김연구', body: 'kim@example.com', date: at, headers: { 'X-Original-From': 'owner@skkc.test' } });
  const before = x.env.state.mails.length;
  const rows0 = msgRows(x).length;
  x.env.clock.advance(5 * 60000);
  assert.ok(x.env.runTriggers().includes('mailInJob'));
  const rows = msgRows(x).slice(rows0);
  assert.equal(rows.length, 1, `붙은 메시지가 ${rows.length}개`);
  assert.equal(rows[0][0], auth.orderNo);
  assert.equal(rows[0][2], 'customer');
  assert.equal(rows[0][3], 'email');
  assert.ok(rows[0][4].startsWith('학교 양식을 보내드립니다.'));
  assert.ok(rows[0][4].includes('[첨부] format.jpeg (2KB): 고객 자료에 저장함'), rows[0][4]);
  assert.ok(!/Original Message|작업 순서에 배정/.test(rows[0][4]), '인용한 이전 메일이 들어감');
  assert.ok(!rows[0][4].includes('logo.png'), '본문 그림(서명 등)까지 저장함');
  const ao = x.ok('adminGetOrder', { adminToken: token, orderNo: auth.orderNo }).order;
  assert.deepEqual(ao.thread.map((v) => v.label), ['메일로 받은 요청', '메일로 받은 자료']);
  assert.equal(ao.thread[0].at, '2026-12-03T14:51:00+09:00');
  assert.equal(ao.thread[1].name, 'format.jpeg');
  assert.ok(ao.files.customer.some((f) => f.name === 'format.jpeg'));
  const sent = x.env.state.mails.slice(before);
  assert.equal(sent.length, 1, `메일 ${sent.length}통: ${sent.map((m) => m.subject).join(' / ')}`);
  assert.ok(sent[0].subject.startsWith('[논문AI] 메일로 받은 요청 · 김연구 · '), sent[0].subject);
  assert.equal(sent[0].replyTo, 'kim@example.com');
  for (const s of ['고객이 메일로 보낸 내용(주문에 붙임)', '학교 양식을 보내드립니다.', 'format.jpeg', '요청 사항', '40자 25행, 한글', '주문서 다음에 들어온 요청 2건(시간순)', '새로 온 내용']) assert.ok(sent[0].htmlBody.includes(s), `알림 메일에 '${s}' 없음`);
  const all = JSON.stringify(msgRows(x)) + JSON.stringify(x.env.state.logs);
  assert.ok(!/stranger|다른 서비스 결제 문의|202600000000001/.test(all), '주문 고객이 아닌 메일 내용이 남음');
  // 다시 읽어도(겹쳐 읽는 구간) 한 번만
  x.env.clock.advance(5 * 60000);
  const again = x.env.call('mailInJob');
  assert.equal(again.attached, 0);
  assert.equal(msgRows(x).length, rows0 + 1);
  assert.equal(x.env.state.mails.length, before + 1);
});

t('메일 자동 붙이기: 주문번호 없는 새 메일은 보낸 주소의 진행 중 주문에, 운영자가 전달(FW)한 고객 메일과 보낸 답장도 붙고, 같은 파일은 다시 저장 안 함, 작성 중 주문·끄면 무시', () => {
  const x = makeEnv({ now: '2026-12-03T17:10:00+09:00' });
  const token = x.login();
  const done = paidOrder(x);
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: done.orderNo, status: 'completed', notify: false });
  x.env.clock.advance(60000);
  const auth = paidOrder(x);
  x.ok('uploadFile', { ...auth, slot: 'proposal', name: '연구계획서 (수정본).hwp', mime: 'application/x-hwp', data: HWP.toString('base64'), batch: true });
  x.ok('addMessage', { ...auth, type: 'question', text: 'AI 유사도도 검사해 주시나요?' });
  const lee = { name: '이초안', email: 'lee@example.com', phone: '010-2222-3333' };
  x.ok('createOrder', { service: 'paper', input: { common: { fieldId: 'edu', title: '초안', keywords: [], method: 'auto', due: '' }, paper: { typeId: 'master', task: 'full' }, addons: {} }, contact: lee, pin: '2468', consents: CONSENTS, design: { title: '초안' }, clientQuote: { total: 0 } });
  x.env.call('installMailIn');
  const rows0 = msgRows(x).length;
  const t0 = Date.parse('2026-12-03T17:17:00+09:00');
  x.env.clock.set(t0 + 60000);
  // 1) 제목에 주문번호 없는 새 메일 + 사이트로 이미 올린 같은 파일 → 진행 중 주문(완료된 주문 말고)에, 파일은 다시 저장 안 함
  x.env.gmail.receive({ from: 'KIM@example.com', to: 'contact@skkc.co.kr', subject: '추가 요청드립니다', date: t0,
    body: '계획서대로 진행해 주세요.\n\n2026년 12월 3일 (목) 오후 5:15, 논문AI <owner@skkc.test>님이 작성:\n> 작업 순서에 배정되었습니다', attachments: [{ name: '연구계획서 (수정본).hwp', contentType: 'application/x-hwp', data: HWP }] });
  // 2) 운영자가 전달(FW)한 고객 메일 → 원래 보낸 때로
  x.env.gmail.receive({ from: '성균관컨설팅 | 카피클린 <contact@skkc.co.kr>', to: 'owner@skkc.test', subject: `FW: RE: [논문AI] 작업 순서에 배정되었습니다 (${auth.orderNo})`, date: t0 + 30000,
    body: `\n\n-----Original Message-----\nFrom: "김연구"<kim@example.com>\nTo: <contact@skkc.co.kr>;\nCc:\nSent: 2026-12-03 (목) 14:51:00 (GMT+09:00)\nSubject: RE: [논문AI] 작업 순서에 배정되었습니다 (${auth.orderNo})\n\n학교 양식을 보내드립니다.` + quoteOf(auth.orderNo, 'kim@example.com'),
    attachments: [{ name: 'format.jpeg', contentType: 'image/jpeg', data: JPEG }] });
  // 3) 운영자가 고객에게 보낸 답장(숨은참조) → 운영자 메일 답장, 고객 문의는 답함으로
  x.env.gmail.receive({ from: 'contact@skkc.co.kr', to: 'kim@example.com', subject: 'RE: [논문AI] 고객 문의 · 김연구 · 학사', date: t0 + 40000,
    body: '검사 결과지는 따로 보내 드리지 않아요\n\n-----Original Message-----\nFrom: 논문AI <owner@skkc.test>\nTo: <contact@skkc.co.kr>\n\n고객이 보낸 내용' });
  // 4) 작성 중(제출 전) 주문만 있는 사람의 메일 → 무시
  x.env.gmail.receive({ from: 'lee@example.com', to: 'contact@skkc.co.kr', subject: '문의', body: '제출 전 문의', date: t0 + 50000 });
  const before = x.env.state.mails.length;
  const res = x.env.call('mailInJob');
  assert.equal(res.attached, 2, JSON.stringify(res));
  assert.equal(res.replies, 1, JSON.stringify(res));
  const rows = msgRows(x).slice(rows0);
  assert.deepEqual(rows.map((r) => [r[0], r[2], r[3]]), [[auth.orderNo, 'customer', 'email'], [auth.orderNo, 'customer', 'email'], [auth.orderNo, 'admin', 'mail_reply']]);
  assert.ok(rows[0][4].startsWith('계획서대로 진행해 주세요.'));
  assert.ok(!rows[0][4].includes('작업 순서에 배정'), '인용(님이 작성:) 아래가 들어감');
  assert.ok(rows[0][4].includes('[첨부] 연구계획서 (수정본).hwp (3KB): 같은 파일이 이미 고객 자료에 있음'), rows[0][4]);
  assert.ok(rows[1][4].startsWith('학교 양식을 보내드립니다.'), rows[1][4]);
  assert.ok(!rows[1][4].includes('Original Message'));
  assert.ok(rows[2][4].startsWith('검사 결과지는 따로'));
  const ao = x.ok('adminGetOrder', { adminToken: token, orderNo: auth.orderNo }).order;
  assert.equal(ao.files.customer.filter((f) => f.name === '연구계획서 (수정본).hwp').length, 1, '같은 파일을 또 저장함');
  assert.ok(ao.files.customer.some((f) => f.name === 'format.jpeg'));
  const th = ao.thread;
  const fw = th.find((v) => v.kind === 'msg' && /학교 양식/.test(v.text));
  assert.equal(fw.at, '2026-12-03T14:51:00+09:00', '전달한 메일은 원래 보낸 때로');
  assert.ok(th.some((v) => v.label === '운영자 메일 답장' && /검사 결과지는/.test(v.text)));
  assert.ok(th.filter((v) => v.label === '추가 요청·문의').every((v) => v.done), '운영자가 메일로 답했는데 답하지 않음으로 남음');
  assert.ok(!msgRows(x).some((r) => r[0] === done.orderNo && r[3] === 'email'), '끝난 주문에 붙음');
  assert.ok(!JSON.stringify(msgRows(x)).includes('제출 전 문의'), '작성 중 주문에 붙음');
  const co = x.ok('getOrder', auth).order;
  assert.ok(!co.messages.some((m) => /검사 결과지는/.test(m.text)), '운영자 메일 답장이 고객 화면에 나감');
  assert.ok(co.messages.some((m) => m.type === 'email' && /계획서대로 진행/.test(m.text)));
  assert.equal(x.env.state.mails.slice(before).filter((m) => /메일로 받은 요청/.test(m.subject)).length, 2, '고객 메일마다 알림 한 통');
  // 끄면(설정 mailIn=false) 아무것도 하지 않음
  x.ok('adminSaveSettings', { adminToken: token, settings: { mailIn: 'false' } });
  x.env.gmail.receive({ from: 'kim@example.com', subject: '하나 더', body: '꺼졌을 때', date: x.env.clock.now() });
  x.env.clock.advance(60000);
  assert.deepEqual(x.env.call('mailInJob'), { off: true });
  assert.ok(!JSON.stringify(msgRows(x)).includes('꺼졌을 때'));
});

t('메일 머리 날짜와 인용 떼기: 네이버·Gmail·영문 형식', () => {
  const x = makeEnv();
  const iso = (s) => { const d = x.env.call('parseMailDate_', s); return d ? new Date(d).toISOString() : null; };
  assert.equal(iso('2026-12-03 (목) 14:51:00 (GMT+09:00)'), '2026-12-03T05:51:00.000Z');
  assert.equal(iso('2026년 12월 3일 (목) 오후 2:51'), '2026-12-03T05:51:00.000Z');
  assert.equal(iso('2026. 12. 3. 오전 12:05'), '2026-12-02T15:05:00.000Z');
  assert.equal(iso('Thu, Dec 3, 2026 at 2:51 PM GMT+9'), '2026-12-03T05:51:00.000Z');
  assert.equal(iso('알 수 없음'), null);
  const strip = (s) => x.env.call('stripQuoted_', s);
  assert.equal(strip('본문입니다\n\n-----Original Message-----\nFrom: a@b.co'), '본문입니다');
  assert.equal(strip('네 알겠습니다\nOn Thu, Dec 3, 2026 at 2:48 PM 논문AI <a@b.co> wrote:\n> 이전'), '네 알겠습니다');
  assert.equal(strip('첫 줄\n> 인용\n둘째 줄'), '첫 줄\n둘째 줄');
  assert.equal(strip('2026년까지 작성 예정입니다\n고맙습니다'), '2026년까지 작성 예정입니다\n고맙습니다', '본문 속 날짜를 인용으로 오해함');
  assert.equal(strip('답장\n________________________________\nFrom: 논문AI'), '답장');
  const fb = x.env.call('forwardedBlock_', '메모\n-----Original Message----- From: "박하늘"<haneul@example.com> To: <contact@skkc.co.kr>; Sent: 2026-12-03 (목) 14:51:00 (GMT+09:00) Subject: RE: 양식\n\n학교 양식입니다');
  assert.equal(fb.from, 'haneul@example.com');
  assert.deepEqual(fb.to, ['contact@skkc.co.kr']);
  assert.equal(fb.subject, 'RE: 양식');
  assert.equal(new Date(fb.date).toISOString(), '2026-12-03T05:51:00.000Z');
  assert.equal(fb.body, '학교 양식입니다');
});

// ---------------------------------------------------------------- 아임웹 결제 완료 메일로 결제 자동 확인(46_imweb)
const wonText = (n) => `${Number(n).toLocaleString('ko-KR')}원`;
// 아임웹 운영자 알림 메일(결제 완료)의 본문 모양 그대로(값은 지어낸 것)
const imwebMail = ({ no, name, at, items, total, method = '토스페이', labels }) => ({
  from: '성균관컨설팅 | 카피클린 <contact@skkc.co.kr>', to: 'owner@skkc.test', labels,
  subject: `[성균관컨설팅 | AI 작성률 낮추기 · 카피클린] [${no}] 주문에 대한 결제가 완료되었습니다.`,
  date: Date.parse(`${at.replace(' ', 'T')}:00+09:00`) + 60000,
  body: `성균관컨설팅 | 카피클린\n\n새로운 주문이 접수되었습니다.\n\n\t\n  \t\n주문 정보\n고객명\t${name}\n\n주문번호\t${no}\n\n주문일자\t${at}\n\t  \n\n  \t\n상품정보\n\n\t\n`
    + items.map(([n, q]) => `${n}${q ? `\n수량\t${q}개` : ''}\n본 상품은 디지털상품입니다.\n주문/배송 조회에서 다운 받으실 수 있습니다.`).join('\n\n')
    + `\n\n\t\n\n  \t\n결제정보\n\n주문금액\t${wonText(total)}\n\n배송비\t0원\n기본 배송비\t0원\n도서산간 배송비\t0원\n\n할인 (-)\t0원\n등급\t0원\n쿠폰\t0원\n포인트\t0원\n\n결제수단\t${method}\n\n결제\t${wonText(total)}\n\n총 결제금액\t${wonText(total)}\n\n\t  \n\n  \t\n주문 관리하기\n\n© 성균관컨설팅 | 카피클린`,
});
const SKY = { name: '박하늘', email: 'haneul@example.com', phone: '010-3333-4444' };
const bachelorOrder = (x, contact = SKY, submit = true) => {
  const input = { common: { fieldId: 'admin', fieldText: '행정학', title: '지역 행정 연구', keywords: [], method: 'auto', due: '', request: '' }, paper: { typeId: 'bachelor', task: 'full', pages: 30 }, addons: {} };
  const q = computeQuote(DEFAULT_CATALOG, { service: 'paper', paper: input.paper, addons: input.addons });
  const r = x.ok('createOrder', { service: 'paper', input, contact, pin: '2468', consents: CONSENTS, design: { title: input.common.title }, clientQuote: { total: q.total } });
  const auth = { orderNo: r.orderNo, token: r.token };
  if (submit) x.ok('submitOrder', auth);
  return auth;
};
const logText = (x) => JSON.stringify(x.env.sheetValues(x.env.call('prop_', 'SPREADSHEET_ID'), '로그'));

t('아임웹 결제 완료 메일: 고객명·금액이 맞는 결제는 자동으로 받음 확인(작업 시작 메일), 같은 메일은 한 번만, 다른 사업 결제는 아무것도 남기지 않음', () => {
  const x = makeEnv({ now: '2026-12-04T10:00:00+09:00' });
  const token = x.login();
  const auth = bachelorOrder(x);
  x.env.call('installMailIn');
  x.env.clock.advance(3 * 60000);
  x.env.gmail.receive(imwebMail({ no: '202612040000001', name: '박 하늘', at: '2026-12-04 10:02', items: [['[논문AI] 학사 졸업논문 30 Page 완성']], total: 59000 }));
  x.env.gmail.receive(imwebMail({ no: '202612040000002', name: '최가람', at: '2026-12-04 10:02', items: [['[카피클린] AI 작성률 낮추기']], total: 19900 }));
  const before = x.env.state.mails.length;
  x.env.clock.advance(5 * 60000);
  const res = x.env.call('mailInJob');
  assert.equal(res.paid, 1, JSON.stringify(res));
  const ao = x.ok('adminGetOrder', { adminToken: token, orderNo: auth.orderNo }).order;
  assert.equal(ao.payStatus, 'paid');
  assert.equal(ao.status, 'in_progress');
  assert.equal(ao.paidAmount, 59000);
  const p = ao.paymentsAll.find((v) => v.kind === 'main');
  assert.equal(p.status, 'confirmed');
  assert.equal(p.method, 'skkc');
  assert.ok(p.memoAll.includes('아임웹 주문 202612040000001'), p.memoAll);
  assert.equal(p.confirmedAt, '2026-12-04T10:02:00+09:00', '받은 때는 아임웹 주문일자');
  const sent = x.env.state.mails.slice(before);
  assert.ok(sent.some((m) => m.to === SKY.email && /결제가 확인되어 작업이 시작되었습니다/.test(m.subject)), sent.map((m) => m.subject).join(' / '));
  const op = sent.find((m) => /결제 확인됨/.test(m.subject));
  assert.ok(op && op.htmlBody.includes('아임웹 결제 완료 메일로 자동 확인'), '운영자 알림에 자동 확인 표시가 없음');
  assert.ok(!/202612040000002|최가람|19,900/.test(logText(x) + JSON.stringify(sent.map((m) => m.subject))), '다른 사업 결제가 남음');
  // 겹쳐 읽기·지난 메일 다시 읽기에도 한 번만
  x.env.clock.advance(5 * 60000);
  assert.equal(x.env.call('mailInJob').paid, 0);
  const bf = x.env.call('imwebBackfill', 7);
  assert.equal(bf.paid, 0, JSON.stringify(bf));
  assert.equal(bf.dup, 1, JSON.stringify(bf));
  assert.equal(x.ok('adminGetOrder', { adminToken: token, orderNo: auth.orderNo }).order.paymentsAll.length, 1);
});

t('아임웹 결제 완료 메일: 결제 완료 화면 알림으로 확인 필요가 된 결제는 결제자 이름이 달라도 금액이 하나로 맞으면 확인, 이미 작업 중이면 결제 확인 메일', () => {
  const x = makeEnv({ now: '2026-12-04T11:00:00+09:00' });
  const token = x.login();
  const auth = bachelorOrder(x);
  x.ok('claimPayment', { ...auth, method: 'skkc', payerName: '박부모' });
  assert.equal(x.ok('getOrder', auth).order.status, 'in_progress');
  x.env.call('installMailIn');
  x.env.clock.advance(4 * 60000);
  x.env.gmail.receive(imwebMail({ no: '202612040000011', name: '박부모', at: '2026-12-04 11:03', items: [['[논문AI] 학사 졸업논문 30 Page 완성']], total: 59000, method: '신용카드' }));
  const before = x.env.state.mails.length;
  x.env.clock.advance(5 * 60000);
  assert.equal(x.env.call('mailInJob').paid, 1);
  const ao = x.ok('adminGetOrder', { adminToken: token, orderNo: auth.orderNo }).order;
  assert.equal(ao.payStatus, 'paid');
  assert.ok(ao.paymentsAll[0].memoAll.includes('결제자 박부모'));
  const sent = x.env.state.mails.slice(before);
  assert.ok(sent.some((m) => m.to === SKY.email && /\[논문AI\] 결제가 확인되었습니다/.test(m.subject)), sent.map((m) => m.subject).join(' / '));
  assert.ok(!sent.some((m) => /작업이 시작되었습니다/.test(m.subject)), '이미 시작한 작업을 또 시작 메일로');
});

t('아임웹 결제 완료 메일: 전달 뒤 추가 수정만 따로 결제하면 가장 최근 전달 주문에 받은 추가 결제와 수정 횟수가 더해지고 수정 요청 안내 메일', () => {
  const x = makeEnv({ now: '2026-12-04T12:00:00+09:00' });
  const token = x.login();
  const auth = bachelorOrder(x);
  x.ok('claimPayment', { ...auth, method: 'skkc', payerName: SKY.name });
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: auth.orderNo });
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: auth.orderNo, status: 'delivered', notify: false });
  const o0 = x.ok('getOrder', auth).order;
  assert.equal(o0.revisions.allowed, 1);
  x.env.call('installMailIn');
  x.env.clock.advance(60 * 60000);
  x.env.gmail.receive(imwebMail({ no: '202612040000021', name: '박하늘', at: '2026-12-04 13:00', items: [['[논문AI] 추가 수정 1회', 2]], total: 98000, method: '카카오페이' }));
  const before = x.env.state.mails.length;
  x.env.clock.advance(5 * 60000);
  assert.equal(x.env.call('mailInJob').paid, 1);
  const o = x.ok('getOrder', auth).order;
  assert.equal(o.revisions.allowed, 3, '추가 수정 2회가 더해지지 않음');
  const ao = x.ok('adminGetOrder', { adminToken: token, orderNo: auth.orderNo }).order;
  assert.equal(ao.amount, 59000 + 98000);
  assert.equal(ao.paidAmount, 59000 + 98000);
  assert.equal(ao.payStatus, 'paid');
  const ex = ao.paymentsAll.find((v) => v.kind === 'extra');
  assert.equal(ex.status, 'confirmed');
  assert.equal(ex.amount, 98000);
  assert.ok(ao.quote.lines.some((l) => l.code === 'A-REVISION' && l.qty === 2 && l.amount === 98000), JSON.stringify(ao.quote.lines));
  const mail = x.env.state.mails.slice(before).find((m) => m.to === SKY.email);
  assert.ok(mail && /결제가 확인되었습니다/.test(mail.subject));
  assert.ok(mail.htmlBody.includes('추가 수정 2회 결제가 확인되었어요') && mail.htmlBody.includes('수정 요청 남기기'), '수정 요청 안내가 없음');
  // 수정 요청을 세 번까지 남길 수 있음
  for (let i = 0; i < 3; i++) {
    x.ok('addMessage', { ...auth, type: 'revision', text: `${i + 1}번째 수정 요청` });
    x.ok('adminUpdateStatus', { adminToken: token, orderNo: auth.orderNo, status: 'delivered', notify: false });
  }
  const last = x.env.state.mails.filter((m) => /수정 요청/.test(m.subject)).pop();
  assert.ok(last && !last.htmlBody.includes('포함 횟수 초과'), '산 횟수 안의 수정 요청이 초과로 표시됨');
});

t('아임웹 결제 완료 메일: 후보가 여럿이거나 못 찾으면 아무것도 바꾸지 않고 운영자 알림 한 통, 지난 메일 다시 읽기로 늦게 온 결제도 확인', () => {
  const x = makeEnv({ now: '2026-12-04T14:00:00+09:00' });
  const token = x.login();
  const a = bachelorOrder(x);
  const b = bachelorOrder(x);
  x.env.call('installMailIn');
  x.env.clock.advance(5 * 60000);
  x.env.gmail.receive(imwebMail({ no: '202612040000031', name: '박하늘', at: '2026-12-04 14:03', items: [['[논문AI] 학사 졸업논문 30 Page 완성']], total: 59000 }));
  x.env.gmail.receive(imwebMail({ no: '202612040000032', name: '이모름', at: '2026-12-04 14:03', items: [['[논문AI] 석사학위논문 80 Page 완성']], total: 99000 }));
  const before = x.env.state.mails.length;
  x.env.clock.advance(5 * 60000);
  const res = x.env.call('mailInJob');
  assert.equal(res.paid, 0, JSON.stringify(res));
  for (const auth of [a, b]) assert.equal(x.ok('adminGetOrder', { adminToken: token, orderNo: auth.orderNo }).order.payStatus, 'unpaid');
  const sent = x.env.state.mails.slice(before);
  const warn = sent.filter((m) => /아임웹 결제 확인 필요/.test(m.subject));
  assert.equal(warn.length, 2, sent.map((m) => m.subject).join(' / '));
  assert.ok(warn[0].htmlBody.includes(a.orderNo) && warn[0].htmlBody.includes(b.orderNo), '살펴볼 주문이 없음');
  assert.ok(warn[1].htmlBody.includes('같은 고객명의 논문AI 주문이 없어요'));
  assert.ok(!sent.some((m) => m.to === SKY.email), '고객에게 메일이 감');
  // 다시 읽어도 알림을 또 보내지 않음
  assert.equal(x.env.call('imwebBackfill', 7).unmatched || 0, 0);
  assert.equal(x.env.state.mails.filter((m) => /아임웹 결제 확인 필요/.test(m.subject)).length, 2);
  // 메일 읽기 전에 온 결제(설치 전): 지난 메일 다시 읽기로 확인
  const x2 = makeEnv({ now: '2026-12-03T14:00:00+09:00' });
  const c = bachelorOrder(x2);
  x2.ok('claimPayment', { ...c, method: 'skkc', payerName: SKY.name });
  x2.env.gmail.receive(imwebMail({ no: '202612030000041', name: '박하늘', at: '2026-12-03 14:02', items: [['[논문AI] 학사 졸업논문 30 Page 완성']], total: 59000 }));
  x2.env.gmail.receive(imwebMail({ no: '202612030000042', name: '박하늘', at: '2026-12-03 14:02', items: [['[논문AI] 학사 졸업논문 30 Page 완성']], total: 59000, labels: ['spam'] }));
  x2.env.clock.set(Date.parse('2026-12-04T20:00:00+09:00'));
  const bf = x2.env.call('imwebBackfill', 7);
  assert.equal(bf.paid, 1, JSON.stringify(bf));
  assert.equal(x2.ok('adminGetOrder', { adminToken: x2.login(), orderNo: c.orderNo }).order.payStatus, 'paid');
});

t('아임웹 결제 메일 읽기: 항목·수량·금액·여러 줄 형식', () => {
  const x = makeEnv();
  const parse = (subject, body) => x.env.call('parseImwebPaid_', subject, body);
  const m = imwebMail({ no: '202612049999999', name: '박하늘', at: '2026-12-04 09:15', items: [['[논문AI] 학사 졸업논문 30 Page 완성'], ['[논문AI] 추가 수정 1회', 2], ['[카피클린] 다른 상품']], total: 157000, method: '네이버페이' });
  const p = parse(m.subject, m.body);
  assert.equal(p.no, '202612049999999');
  assert.equal(p.name, '박하늘');
  assert.equal(p.total, 157000);
  assert.equal(p.method, '네이버페이');
  assert.equal(new Date(p.orderedAt).toISOString(), '2026-12-04T00:15:00.000Z');
  assert.deepEqual(p.items.map((i) => [i.name, i.qty]), [['학사 졸업논문 30 Page 완성', 1], ['추가 수정 1회', 2]]);
  // 값이 다음 줄에 있거나 ':'로 구분된 형식, 상품 줄 끝의 (2개)
  const q = parse('[202612048888888] 주문에 대한 결제가 완료되었습니다.', '고객명\n이모름 님\n주문일자 : 2026-12-04 21:05\n상품정보\n[논문AI] 심사 발표 PPT·PDF 제작 (2개)\n결제정보\n결제수단 : 무통장입금\n총 결제금액 : 98,000 원');
  assert.equal(q.name, '이모름');
  assert.equal(q.total, 98000);
  assert.equal(q.method, '무통장입금');
  assert.deepEqual(q.items, [{ name: '심사 발표 PPT·PDF 제작', qty: 2 }]);
  assert.deepEqual(parse('[1] 주문에 대한 결제가 완료되었습니다.', '결제정보 59,000원').items, []);
});

t('전달 메일: 보낸 파일 목록(첨부 안 해도), 남은 수정과 수정 기한, 추가 수정 결제 버튼', () => {
  const x = makeEnv({ now: '2026-12-04T15:00:00+09:00' });
  const token = x.login();
  x.ok('adminSaveSettings', { adminToken: token, settings: { skkcProducts: JSON.stringify({ 'A-REVISION': 'https://skkc.co.kr/shop_view/?idx=138' }) } });
  const auth = bachelorOrder(x);
  x.ok('claimPayment', { ...auth, method: 'skkc', payerName: SKY.name });
  x.ok('adminConfirmPayment', { adminToken: token, orderNo: auth.orderNo });
  const MIME_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  for (const name of ['졸업논문_최종본.docx', '목차.docx', '참고문헌.docx']) x.ok('adminUploadResult', { adminToken: token, orderNo: auth.orderNo, name, mime: MIME_DOCX, data: DOCX });
  let n = x.env.state.mails.length;
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: auth.orderNo, status: 'delivered', attach: false });
  let m = x.env.state.mails.slice(n).find((v) => v.to === SKY.email);
  for (const s of ['파일 3개', '졸업논문_최종본.docx', '목차.docx', '참고문헌.docx', '수정 요청이 <b>1회</b> 남아 있어요', '1월 3일(일)</b>까지', '추가 수정 1회를 <b>49,000원</b>', 'https://skkc.co.kr/shop_view/?idx=138', '추가 수정 결제하기(49,000원)']) assert.ok(m.htmlBody.includes(s), `전달 메일에 '${s}' 없음`);
  // 포함된 수정을 다 쓰면 추가 수정 결제 안내(2026-12-23 수정 유료화)
  x.ok('addMessage', { ...auth, type: 'revision', text: '표 1을 고쳐 주세요.' });
  n = x.env.state.mails.length;
  x.ok('adminUpdateStatus', { adminToken: token, orderNo: auth.orderNo, status: 'delivered', attach: false });
  m = x.env.state.mails.slice(n).find((v) => v.to === SKY.email);
  assert.ok(m.htmlBody.includes('추가 수정(1회 <b>49,000원</b>)으로 맡기실 수 있어요'), '남은 수정 0회 안내가 없음');
  assert.ok(!m.htmlBody.includes('무상 수정'), '무상 수정이라는 말이 남음');
});

t('메일 자동 붙이기: 이미 붙인 메일을 운영자가 첨부와 함께 다시 전달하면 본문은 그대로 두고 첨부만 고객 자료에 저장', () => {
  const x = makeEnv({ now: '2026-12-03T14:47:00+09:00' });
  const token = x.login();
  const auth = paidOrder(x);
  // 자동 붙이기 전에 운영자가 손으로 붙여 둔 메일(본문만)
  x.ok('adminAddRequest', { adminToken: token, orderNo: auth.orderNo, text: '학교 양식 관련 내용 송부드립니다.\n(첨부 이미지: 40자 25행, 한글)', receivedAt: new Date(Date.parse('2026-12-03T14:51:00+09:00')).toISOString() });
  x.env.clock.set(Date.parse('2026-12-04T20:40:00+09:00'));
  const token2 = x.login();
  x.env.call('installMailIn');
  const rows0 = msgRows(x).length;
  x.env.gmail.receive({ from: '성균관컨설팅 | 카피클린 <contact@skkc.co.kr>', to: 'owner@skkc.test', subject: `FW: RE: [논문AI] 작업 순서에 배정되었습니다 (${auth.orderNo})`, date: x.env.clock.now(),
    body: `\n\n-----Original Message-----\nFrom: "김연구"<kim@example.com>\nTo: <contact@skkc.co.kr>;\nCc:\nSent: 2026-12-03 (목) 14:51:20 (GMT+09:00)\nSubject: RE: [논문AI] 작업 순서에 배정되었습니다 (${auth.orderNo})\n\n학교 양식 관련 내용 송부드립니다.` + quoteOf(auth.orderNo, 'kim@example.com'),
    attachments: [{ name: 'IMG_0001.jpeg', contentType: 'image/jpeg', data: JPEG }] });
  const res = x.env.call('mailInJob');
  assert.equal(res.attached, 1, JSON.stringify(res));
  assert.equal(msgRows(x).length, rows0, '같은 메일 본문을 또 붙임');
  const ao = x.ok('adminGetOrder', { adminToken: token2, orderNo: auth.orderNo }).order;
  const f = ao.files.customer.find((v) => v.name === 'IMG_0001.jpeg');
  assert.ok(f, '첨부가 고객 자료에 없음');
  const th = ao.thread.find((v) => v.kind === 'file' && v.name === 'IMG_0001.jpeg');
  assert.ok(th && th.at === '2026-12-03T14:51:20+09:00', '첨부가 메일 받은 때로 흐름에 들어가지 않음');
  // 같은 전달을 또 받아도 아무것도 늘지 않음
  x.env.gmail.receive({ from: 'contact@skkc.co.kr', to: 'owner@skkc.test', subject: `FW: RE: [논문AI] 작업 순서에 배정되었습니다 (${auth.orderNo})`, date: x.env.clock.now() + 60000,
    body: `\n-----Original Message-----\nFrom: "김연구"<kim@example.com>\nTo: <contact@skkc.co.kr>;\nSent: 2026-12-03 (목) 14:51:20 (GMT+09:00)\nSubject: RE: 양식\n\n학교 양식 관련 내용 송부드립니다.`, attachments: [{ name: 'IMG_0001.jpeg', contentType: 'image/jpeg', data: JPEG }] });
  x.env.clock.advance(5 * 60000);
  assert.equal(x.env.call('mailInJob').attached, 0);
  assert.equal(x.ok('adminGetOrder', { adminToken: token2, orderNo: auth.orderNo }).order.files.customer.filter((v) => v.name === 'IMG_0001.jpeg').length, 1);
});

// ---------------------------------------------------------------- 간편 신청서(2026-12-04)
const easyIn = (task, extra = {}) => ({ common: { fieldId: 'other', title: '', keywords: [], method: 'auto', due: extra.due || '', request: extra.request || 'E2E 요청사항입니다.' }, paper: { typeId: 'master', task, pages: extra.pages ?? null }, addons: {} });
t('간편 신청서: 논문 작성은 분량과 관계없이 99,000원(무상 수정 1회), 수정·첨삭·PPT·무엇이든 요청은 49,000원, 받고 싶은 날이 전달 예정일', () => {
  const x = makeEnv({ now: '2026-12-04T21:00:00+09:00' });
  const token = x.login();
  const longReq = `행정학 졸업논문이에요.\n${'교수님 요청을 길게 적어요. '.repeat(300)}`.trim();
  assert.ok(longReq.length > 3000 && longReq.length < 8000);
  const mk = (task, extra, contact = SKY) => {
    const q = computeQuote(DEFAULT_CATALOG, { service: 'paper', paper: easyIn(task, extra).paper, addons: {} });
    const r = x.ok('createOrder', { service: 'paper', input: easyIn(task, extra), contact, pin: '4444', consents: CONSENTS, design: null, clientQuote: { total: q.total } });
    x.ok('submitOrder', { orderNo: r.orderNo, token: r.token });
    return { r, q, o: x.ok('adminGetOrder', { adminToken: token, orderNo: r.orderNo }).order };
  };
  for (const pages of [15, 80, 130, null]) {
    const { q, o } = mk('write', { pages, due: '2026-12-18' });
    assert.equal(q.total, 99000, `분량 ${pages}`);
    assert.equal(o.amount, 99000);
    assert.equal(o.productName, '논문 작성');
    assert.equal(o.status, 'pending_payment');
    assert.equal(o.revisions.allowed, 1);
    if (pages) assert.ok(q.includes[0].includes(`(${pages} Page)`), q.includes[0]);
  }
  const w = mk('write', { pages: 30, due: '2026-12-18', request: longReq });
  assert.equal(w.o.input.common.request, longReq, '긴 요청사항이 잘림');
  assert.ok(String(w.o.eta).startsWith('2026-12-18'), `전달 예정일: ${w.o.eta}`);
  assert.ok(w.o.summary.startsWith('논문 작성 · 30쪽 · 12/18까지 · 행정학 졸업논문이에요.'), w.o.summary);
  const fix = mk('fix', { due: '2026-12-10' });
  assert.equal(fix.o.amount, 49000);
  assert.equal(fix.o.productName, '수정·첨삭');
  assert.equal(fix.o.revisions.allowed, 0);
  const ppt = mk('ppt', { due: '2026-12-10' });
  assert.equal(ppt.o.amount, 49000);
  assert.equal(ppt.o.revisions.allowed, 1);
  const cu = mk('custom', { due: '2026-12-11', request: '연구계획서를 맡기고 싶어요.' });
  assert.equal(cu.q.quoteRequired, false);
  assert.equal(cu.o.status, 'pending_payment');
  assert.equal(cu.o.amount, 49000);
  assert.equal(cu.o.productName, '무엇이든 요청');
  // 운영자 알림에 요청사항 전문
  const op = x.env.state.mails.filter((m) => /신규 주문/.test(m.subject) && m.htmlBody.includes('행정학 졸업논문이에요.'));
  assert.ok(op.length, '운영자 알림에 요청사항이 없음');
  assert.equal((op[0].htmlBody.match(/교수님 요청을 길게 적어요/g) || []).length, 300, '운영자 알림의 요청사항이 잘림');
  // 결제 완료 메일로 자동 확인되면 고른 날이 그대로 전달 예정일
  // 같은 이름·금액(49,000원)의 결제 대기가 둘(수정·첨삭, PPT)이어도 결제한 상품으로 골라 자동 확인, 상품을 모르면(1,000원 단위 결제) 운영자에게 묻는다
  x.env.call('installMailIn');
  x.env.gmail.receive(imwebMail({ no: '202612049000001', name: '박하늘', at: '2026-12-04 21:05', items: [['[논문AI] 수정·첨삭']], total: 49000 }));
  x.env.gmail.receive(imwebMail({ no: '202612049000002', name: '박하늘', at: '2026-12-04 21:06', items: [['[논문AI] 심사 발표 PPT·PDF 제작']], total: 49000 }));
  x.env.clock.advance(6 * 60000);
  assert.equal(x.env.call('mailInJob').paid, 2);
  const tok2 = x.login();
  assert.equal(x.ok('adminGetOrder', { adminToken: tok2, orderNo: fix.r.orderNo }).order.payStatus, 'paid', '수정·첨삭 결제');
  const pp = x.ok('adminGetOrder', { adminToken: tok2, orderNo: ppt.r.orderNo }).order;
  assert.equal(pp.payStatus, 'paid', 'PPT 결제');
  assert.ok(String(pp.eta).startsWith('2026-12-10'), `작업을 시작해도 전달 예정일은 고른 날: ${pp.eta}`);
  // 같은 이름으로 다른 메일 주소(주문 제한은 메일 주소마다 시간당 8건)
  const sky2 = { ...SKY, email: 'haneul.two@example.com' };
  const w2 = mk('fix', { due: '2026-12-12' }, sky2);
  const w3 = mk('fix', { due: '2026-12-13' }, sky2);
  x.env.gmail.receive(imwebMail({ no: '202612049000003', name: '박하늘', at: '2026-12-04 21:20', items: [['[논문AI] 주문 결제 (1,000원 단위)', 49]], total: 49000 }));
  x.env.clock.advance(6 * 60000);
  assert.equal(x.env.call('mailInJob').paid, 0);
  assert.ok(x.env.state.mails.some((m) => /아임웹 결제 확인 필요 · 49,000원/.test(m.subject)), '고르지 못했는데 운영자 알림이 없음');
  for (const v of [w2, w3]) assert.equal(x.ok('adminGetOrder', { adminToken: tok2, orderNo: v.r.orderNo }).order.payStatus, 'unpaid');
});

// ---------------------------------------------------------------- 결제 안내 메일(2026-12-14 구매 전환 개선)
t('결제 안내: 주문서만 내고 결제하지 않은 주문에 다음 날 아침 한 번(10시간 전·결제 확인 요청·두 번째·끈 설정·7일 지난 주문은 보내지 않음)', () => {
  const x = makeEnv({ now: '2026-12-14T15:00:00+09:00' });
  const mk = (task, contact, due = '2026-12-21') => {
    const q = computeQuote(DEFAULT_CATALOG, { service: 'paper', paper: easyIn(task, { due }).paper, addons: {} });
    const r = x.ok('createOrder', { service: 'paper', input: easyIn(task, { due }), contact, pin: '4444', consents: CONSENTS, design: null, clientQuote: { total: q.total } });
    const sub = x.ok('submitOrder', { orderNo: r.orderNo, token: r.token }).order;
    return { r, sub };
  };
  const a = mk('write', CONTACT);
  const b = mk('fix', { ...SKY });
  // b는 결제하고 "결제를 마쳤어요"를 눌렀음(결제 확인 기다림)
  const pay = b.sub.payments.find((p) => p.status === 'requested');
  x.ok('claimPayment', { orderNo: b.r.orderNo, token: b.r.token, method: 'skkc', payerName: SKY.name, paymentId: pay.id });
  // 같은 날 오후: 주문서를 낸 지 10시간이 안 돼서 보내지 않음
  assert.equal(x.env.call('payReminders_'), 0);
  // 다음 날 아침 8시 아침 알림 때 보냄
  x.env.clock.advance(17 * 3600000);
  const before = x.env.state.mails.length;
  x.env.call('dailyDigest');
  const sent = x.env.state.mails.slice(before).filter((m) => /결제만 하시면 바로 시작해요/.test(m.subject));
  assert.equal(sent.length, 1, '결제 안내는 결제하지 않은 주문에만 한 통');
  assert.ok(sent[0].to.includes(CONTACT.email) && sent[0].subject.includes(a.r.orderNo), '결제 안내 받는 사람·제목');
  assert.ok(/checkout\/\?o=/.test(sent[0].htmlBody) && /결제하고 작업 시작하기/.test(sent[0].htmlBody), '결제 링크 버튼');
  assert.ok(/받고 싶은 날/.test(sent[0].htmlBody) && /한 번만 보내 드려요/.test(sent[0].htmlBody), '받고 싶은 날과 한 번만 안내');
  assert.ok(x.ok('adminGetOrder', { adminToken: x.login(), orderNo: a.r.orderNo }).order.status === 'pending_payment', '결제 안내 뒤에도 주문 상태는 그대로');
  // 두 번째 아침: 다시 보내지 않음
  assert.equal(x.env.call('payReminders_'), 0);
  // 설정을 끄면 새 주문에도 보내지 않음
  const c = mk('ppt', { ...CONTACT, email: 'third@example.com', name: '최셋' });
  x.ok('adminSaveSettings', { adminToken: x.login(), settings: { payReminder: 'false' } });
  x.env.clock.advance(24 * 3600000);
  assert.equal(x.env.call('payReminders_'), 0, '끈 설정');
  // 다시 켜면 그 주문에 보냄, 7일이 지난 주문에는 보내지 않음
  x.ok('adminSaveSettings', { adminToken: x.login(), settings: { payReminder: 'true' } });
  assert.equal(x.env.call('payReminders_'), 1);
  const d = mk('custom', { ...CONTACT, email: 'fourth@example.com', name: '정넷' });
  x.env.clock.advance(8 * 86400000);
  assert.equal(x.env.call('payReminders_'), 0, '7일 지난 주문');
  assert.ok(c.r.orderNo && d.r.orderNo);
});
