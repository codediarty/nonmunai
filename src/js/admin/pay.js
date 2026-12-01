// 결제 장부 공통 창(2026-12-01): 결제 확인(실제 받은 금액), 장부 정정, 받은 결제 직접 기록, 주문 금액 정정,
// 따로 보낸 주문 전달 완료, 예정일 바꾸기. 대시보드·결제 장부·주문 화면이 같은 창을 쓴다
import { aapi, esc, won, fmtAt, confirmBox, METHOD_LABEL, daysLeft } from './core.js';

export const PAY_ST = { requested: '결제 대기', claimed: '확인 필요', confirmed: '받음', refunded: '환불', cancelled: '취소' };
export const payChip = (s) => `<em class="ps ps-${esc(s)}">${esc(PAY_ST[s] || s)}</em>`;
export const KIND_LABEL = { main: '본 결제', extra: '추가 결제' };

export function todayYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const methodSel = (cur) => `<select class="select" id="pyM" name="method">${['skkc', 'bank', 'toss'].map((m) => `<option value="${m}"${(cur || 'skkc') === m ? ' selected' : ''}>${METHOD_LABEL[m]}</option>`).join('')}</select>`;
const NOTE_HINT = '<p class="hint">고객에게는 메일이 가지 않고 진행 단계도 그대로예요. 고친 내용은 결제 메모와 진행 기록(내부)에 남아요.</p>';

// 주문 하나의 장부 합계(주문 화면의 paymentsAll 기준). 서버의 payTotals_와 같은 계산
export function ledgerOf(o) {
  const t = { paid: 0, claimed: 0, due: 0 };
  for (const p of o.paymentsAll || o.payments || []) {
    if (p.status === 'confirmed') t.paid += p.amount;
    else if (p.status === 'claimed') t.claimed += p.amount;
    else if (p.status === 'requested') t.due += p.amount;
  }
  t.amount = o.amount || 0;
  t.balance = Math.max(0, t.amount - t.paid);
  t.over = Math.max(0, t.paid - t.amount);
  return t;
}

// 장부를 다시 봐야 하는 주문인지(서버 ledgerIssue_와 같은 기준). 없으면 ''
export function ledgerIssueText(o) {
  const t = ledgerOf(o);
  if (o.status === 'cancelled') return t.paid > 0 ? `취소된 주문인데 받은 돈 ${won(t.paid)}이 장부에 있어요. 환불했으면 장부를 고쳐 주세요.` : '';
  const past = ['received', 'checking', 'preparing', 'in_progress', 'needs_materials', 'review', 'revision', 'delivered', 'completed'].includes(o.status);
  if (past && !t.paid && !t.claimed) return '작업을 시작한 주문인데 받은 돈이 기록돼 있지 않아요. 받았다면 아래에서 받은 결제를 기록해 주세요.';
  if (t.amount > 0 && t.paid > t.amount) return `주문 금액보다 ${won(t.paid - t.amount)} 더 받은 것으로 기록돼 있어요.`;
  if (t.paid > 0 && t.paid < t.amount && !t.due && !t.claimed) return `주문 금액보다 ${won(t.amount - t.paid)} 덜 받았는데 남은 결제 요청이 없어요.`;
  return '';
}

// 결제 확인: 요청 금액이 아니라 실제로 받은 금액을 적는다. 고객 알림이 없는 결제 요청이면 금액 칸을 비워 둔다
// (견적을 바꾼 직후 '결제 확인'을 눌러 요청 금액이 그대로 받은 돈으로 잡힌 실수를 막기 위해)
export async function confirmReceived(orderNo, p) {
  const claimed = p.status === 'claimed';
  const html = `<div class="py-box"><p><b>${KIND_LABEL[p.kind] || '결제'} 요청 ${won(p.amount)}</b>${claimed ? `<br><span class="small">고객이 결제했다고 알림 · ${esc(fmtAt(p.at))}${p.method ? ` · ${esc(METHOD_LABEL[p.method] || p.method)}` : ''}${p.ref ? ` · 결제자 ${esc(p.ref)}` : ''}</span>` : ''}</p>
${claimed ? '<p class="hint">아임웹 주문 내역이나 통장에서 금액과 이름을 확인한 뒤 기록해 주세요.</p>' : '<p class="py-warn">고객이 결제했다는 알림이 없는 결제 요청이에요. 아임웹 주문 내역이나 통장에서 실제로 들어온 돈을 확인하고 그 금액을 적어 주세요.</p>'}</div>
<div class="row-2"><div class="field"><label class="label" for="pyA">실제로 받은 금액(원)</label><input class="input num" id="pyA" name="amount" type="number" min="1" step="1" inputmode="numeric" value="${claimed ? p.amount : ''}" placeholder="예: ${p.amount}"></div>
<div class="field"><label class="label" for="pyD">받은 날</label><input class="input" id="pyD" name="date" type="date" value="${todayYmd()}" max="${todayYmd()}"></div></div>
<div class="field"><label class="label" for="pyM">결제 수단</label>${methodSel(p.method)}</div>
<div class="py-rest" data-rest hidden><p class="py-rest-t" data-rest-t></p><label class="check"><input type="radio" name="rest" value="keep" checked><span>남은 금액은 계속 받을 돈으로 둬요(결제 대기)</span></label><label class="check"><input type="radio" name="rest" value="drop"><span>남은 금액은 받지 않아요(주문 금액을 받은 만큼으로 낮춰요)</span></label></div>
<p class="hint py-more" data-more hidden></p>`;
  const v = await confirmBox({
    title: '결제 받음 확인', html, ok: '받은 것으로 기록',
    onOpen: (box) => {
      const a = box.querySelector('#pyA');
      const sync = () => {
        const n = Number(a.value) || 0;
        const rest = box.querySelector('[data-rest]');
        const more = box.querySelector('[data-more]');
        rest.hidden = !(n > 0 && n < p.amount);
        more.hidden = !(n > p.amount);
        box.querySelector('[data-rest-t]').textContent = `요청 ${won(p.amount)} 중 ${won(n)}을 받았어요. 남은 ${won(p.amount - n)}은 어떻게 할까요?`;
        more.textContent = `요청보다 ${won(n - p.amount)} 더 받은 것으로 기록돼요.`;
      };
      a.addEventListener('input', sync);
      sync();
    },
    validate: (x) => (!(Number(x.amount) > 0) ? '실제로 받은 금액을 적어 주세요.' : ''),
  });
  if (!v) return null;
  return aapi('adminConfirmPayment', { orderNo, paymentId: p.id, amount: Number(v.amount), date: v.date || '', method: v.method, rest: v.rest || 'keep' });
}

// 장부 정정: 결제 한 줄의 상태·금액을 고친다(고객 메일 없음, 단계 그대로)
export async function fixPayment(orderNo, p) {
  const ops = p.status === 'confirmed'
    ? [['pending', '받지 않았어요', '결제 대기로 되돌려요. 아직 받을 돈이면 이걸 골라요.'], ['void', '받지 않았고 받을 돈도 아니에요', '이 결제를 취소로 바꿔요.'], ['amount', '받은 금액이 달라요', '금액만 고쳐요.']]
    : p.status === 'cancelled'
      ? [['received', '사실 받았어요', '받은 것으로 기록해요.'], ['pending', '다시 받을 돈이에요', '결제 대기로 되살려요.']]
      : [['received', '받았어요', '받은 것으로 기록해요. 작업 단계와 고객 메일은 그대로예요.'], ['amount', '요청 금액이 달라요', '금액만 고쳐요.'], ['void', '받지 않을 돈이에요', '이 결제 요청을 취소해요.']];
  const html = `<div class="py-box"><p><b>${KIND_LABEL[p.kind] || '결제'} ${won(p.amount)}</b> ${payChip(p.status)}<br><span class="small muted">${esc(fmtAt(p.confirmedAt || p.at))}${p.method ? ` · ${esc(METHOD_LABEL[p.method] || p.method)}` : ''}${p.ref ? ` · ${esc(p.ref)}` : ''}</span></p></div>
<div class="py-ops" role="radiogroup" aria-label="어떻게 고칠까요">${ops.map(([k, t, s], i) => `<label class="py-op"><input type="radio" name="op" value="${k}"${i === 0 ? ' checked' : ''}><span><b>${esc(t)}</b><small>${esc(s)}</small></span></label>`).join('')}</div>
<div class="row-2" data-f-amount><div class="field"><label class="label" for="pyA">금액(원)</label><input class="input num" id="pyA" name="amount" type="number" min="1" step="1" inputmode="numeric" value="${p.amount}"></div>
<div class="field" data-f-date><label class="label" for="pyD">받은 날</label><input class="input" id="pyD" name="date" type="date" value="${todayYmd()}" max="${todayYmd()}"></div></div>
<div class="field" data-f-method><label class="label" for="pyM">결제 수단</label>${methodSel(p.method)}</div>
<div class="field"><label class="label" for="pyN">고치는 이유 <small>내부 기록</small></label><textarea class="textarea" id="pyN" name="note" rows="2" placeholder="예: 견적을 바꾼 직후 결제 확인을 잘못 눌렀어요. 실제로는 29,000원만 받았어요."></textarea></div>${NOTE_HINT}`;
  const v = await confirmBox({
    title: '결제 기록 고치기', html, ok: '고치기',
    onOpen: (box) => {
      const sync = () => {
        const op = (box.querySelector('[name="op"]:checked') || {}).value;
        box.querySelector('[data-f-amount]').hidden = !['amount', 'received'].includes(op);
        box.querySelector('[data-f-date]').hidden = op !== 'received';
        box.querySelector('[data-f-method]').hidden = op !== 'received';
      };
      box.querySelectorAll('[name="op"]').forEach((r) => r.addEventListener('change', sync));
      sync();
    },
    validate: (x) => (!String(x.note || '').trim() ? '고치는 이유를 적어 주세요. 고객에게는 보이지 않아요.' : ['amount', 'received'].includes(x.op) && !(Number(x.amount) > 0) ? '금액을 적어 주세요.' : ''),
  });
  if (!v) return null;
  const payload = { orderNo, paymentId: p.id, op: v.op, note: String(v.note).trim() };
  if (['amount', 'received'].includes(v.op)) payload.amount = Number(v.amount);
  if (v.op === 'received') { payload.date = v.date || ''; payload.method = v.method; }
  return aapi('adminFixPayment', payload);
}

// 장부에 없는 받은 결제 직접 기록(통장 입금, 다른 상품으로 받은 결제 등)
export async function addReceived(orderNo) {
  const html = `<div class="row-2"><div class="field"><label class="label" for="pyA">받은 금액(원)</label><input class="input num" id="pyA" name="amount" type="number" min="1" step="1" inputmode="numeric"></div>
<div class="field"><label class="label" for="pyD">받은 날</label><input class="input" id="pyD" name="date" type="date" value="${todayYmd()}" max="${todayYmd()}"></div></div>
<div class="row-2"><div class="field"><label class="label" for="pyM">결제 수단</label>${methodSel('skkc')}</div><div class="field"><label class="label" for="pyK">구분</label><select class="select" id="pyK" name="kind"><option value="main">본 결제</option><option value="extra">추가 결제</option></select></div></div>
<div class="field"><label class="label" for="pyR">결제자 <small>선택</small></label><input class="input" id="pyR" name="ref" placeholder="입금자·결제자 이름"></div>
<div class="field"><label class="label" for="pyN">메모 <small>내부 기록</small></label><textarea class="textarea" id="pyN" name="note" rows="2" placeholder="예: 아임웹 첨삭 상품으로 29,000원 결제(주문 연결 안 됨)"></textarea></div>${NOTE_HINT}`;
  const v = await confirmBox({ title: '받은 결제 기록', html, ok: '기록하기', validate: (x) => (!(Number(x.amount) > 0) ? '받은 금액을 적어 주세요.' : !String(x.note || '').trim() ? '메모를 적어 주세요. 어디서 받은 돈인지 남겨 두면 나중에 찾기 쉬워요.' : '') });
  if (!v) return null;
  return aapi('adminFixPayment', { orderNo, op: 'add', amount: Number(v.amount), date: v.date || '', method: v.method, kind: v.kind, ref: v.ref || '', note: String(v.note).trim() });
}

// 주문 금액(받기로 한 금액) 정정. 고객에게 결제를 다시 안내하려면 '결제 금액 바꾸기'를 쓴다
export async function setTotal(o) {
  const t = ledgerOf(o);
  const html = `<p class="small">지금 주문 금액 <b>${won(t.amount)}</b> · 받은 돈 <b>${won(t.paid)}</b></p>
<div class="field"><label class="label" for="pyA">맞는 주문 금액(원)</label><input class="input num" id="pyA" name="amount" type="number" min="0" step="1" inputmode="numeric" value="${t.amount}"></div>
<div class="field"><label class="label" for="pyN">고치는 이유 <small>내부 기록</small></label><textarea class="textarea" id="pyN" name="note" rows="2" placeholder="예: 30만 원 견적은 결제되지 않아 처음 금액(29,000원)으로 되돌려요."></textarea></div>
<p class="hint">장부만 고쳐요. 고객에게 금액을 새로 안내하고 결제를 받으려면 '결제 금액 바꾸기'를 쓰세요.</p>`;
  const v = await confirmBox({ title: '주문 금액 고치기', html, ok: '고치기', validate: (x) => (x.amount === '' || !(Number(x.amount) >= 0) ? '주문 금액을 적어 주세요.' : !String(x.note || '').trim() ? '고치는 이유를 적어 주세요.' : '') });
  if (!v) return null;
  return aapi('adminFixPayment', { orderNo: o.orderNo, op: 'total', amount: Number(v.amount), note: String(v.note).trim() });
}

// 결과물을 메일·메신저로 따로 보낸 주문: 보낸 날을 적고 전달 완료로 표시(고객 메일은 고를 때만)
export async function markSent(o) {
  const html = `<p>결과물을 이미 따로 보냈다면 전달 완료로 표시해요. 오늘 전달·예정일 지남 알림에서 빠지고, 고객 화면에는 '전달 완료'로 보여요.</p>
<div class="field"><label class="label" for="snD">보낸 날</label><input class="input" id="snD" name="date" type="date" value="${todayYmd()}" max="${todayYmd()}"></div>
<div class="field"><label class="label" for="snW">어떻게 보냈나요 <small>내부 기록</small></label><input class="input" id="snW" name="how" placeholder="예: 메일로 보냄, 카카오톡으로 보냄"></div>
<label class="check"><input type="checkbox" name="notify"><span>고객에게 전달 완료 메일도 보내기</span></label>`;
  const v = await confirmBox({ title: '따로 보낸 주문', html, ok: '전달 완료로 표시' });
  if (!v) return null;
  return aapi('adminUpdateStatus', { orderNo: o.orderNo, status: 'delivered', notify: !!v.notify, attach: false, date: v.date || '', message: '결과물을 전달했습니다.', internal: `따로 전달함${v.how ? `: ${String(v.how).trim()}` : ''}` });
}

export async function changeEta(o) {
  const html = `<p class="small">지금 예정일 <b>${o.eta ? esc(o.eta) : '없음'}</b>${o.eta && daysLeft(o.eta) < 0 ? ` (${-daysLeft(o.eta)}일 지남)` : ''}</p>
<div class="field"><label class="label" for="etD">새 예정일</label><input class="input" id="etD" name="eta" type="date" value="${esc(o.eta || todayYmd())}"></div>
<label class="check"><input type="checkbox" name="notify"><span>바뀐 날짜를 고객에게 메일로 알리기</span></label>`;
  const v = await confirmBox({ title: '예정일 바꾸기', html, ok: '바꾸기', validate: (x) => (!x.eta ? '날짜를 고르세요.' : '') });
  if (!v) return null;
  return aapi('adminSetEta', { orderNo: o.orderNo, eta: v.eta, notify: !!v.notify });
}
