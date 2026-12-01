// 결제 장부(2026-12-01): 달마다 받은 돈과 결제 기록 한 줄씩, 주문별 합계. 정정은 여기서도 바로 하고 CSV로 내려받는다
import { aapi, esc, won, toast, fmtAt, pill, METHOD_LABEL, busy, authLost } from './core.js';
import { PAY_ST, payChip, KIND_LABEL, fixPayment } from './pay.js';
import { saveBlob } from '../app/files.js';

const monthLabel = (key) => `${key.slice(0, 4)}년 ${Number(key.slice(5, 7))}월`;

export async function renderLedger(root, params, go) {
  const month = /^\d{4}-\d{2}$/.test(params.get('m') || '') ? params.get('m') : '';
  const view = params.get('v') === 'orders' ? 'orders' : 'entries';
  const link = (m, v) => `#ledger?${new URLSearchParams({ ...(m ? { m } : {}), ...(v === 'orders' ? { v } : {}) })}`;
  root.innerHTML = '<div class="ad-loading"><span class="spin spin-dark"></span> 결제 장부를 불러오는 중입니다</div>';
  let r;
  try { r = await aapi('adminLedger', { month }); } catch (e) { if (!authLost(e)) root.innerHTML = `<div class="ad-empty">${esc(e.message)}</div>`; return; }
  const t = r.totals;
  root.innerHTML = `<div class="ad-page ad-ledger">
<div class="ad-head"><div><h1>결제 장부</h1><p class="muted">받은 돈은 실제로 받은 날 기준이에요. 잘못 기록된 결제는 줄마다 '고치기'로 바로잡아요.</p></div>
<div class="ad-head-act"><button class="btn btn-ghost btn-sm" type="button" data-act="csv"${r.entries.length ? '' : ' disabled'}>CSV로 내려받기</button></div></div>
<div class="lg-months" role="tablist" aria-label="달 고르기"><a role="tab" href="${link('', view)}" class="${month ? '' : 'is-on'}" aria-selected="${!month}"><span>전체</span><b class="num">${won(r.allReceived || 0)}</b></a>${r.months.map((m) => `<a role="tab" href="${link(m.key, view)}" class="${m.key === month ? 'is-on' : ''}" aria-selected="${m.key === month}"><span>${monthLabel(m.key)}</span><b class="num">${won(m.sum)}</b></a>`).join('')}</div>
<div class="lg-sum">
<div class="mn mn-main"><span>${month ? monthLabel(month) : '전체'} 받은 돈</span><b class="num">${won(t.received)}</b><small>${t.receivedCount}건</small></div>
<div class="mn${t.claimed ? ' mn-warn' : ''}"><span>확인 기다리는 돈</span><b class="num">${won(t.claimed)}</b><small>고객이 결제했다고 알림</small></div>
<div class="mn"><span>결제 대기</span><b class="num">${won(t.due)}</b><small>요청했지만 아직 안 받음</small></div>
<div class="mn mn-mute"><span>취소·받지 않음</span><b class="num">${won(t.cancelled)}</b><small>바뀐 금액, 취소된 요청</small></div>
</div>
<div class="ad-card-h lg-tools"><div class="ad-filters lg-view" role="tablist" aria-label="보기"><a role="tab" href="${link(month, 'entries')}" class="${view === 'entries' ? 'is-on' : ''}" aria-selected="${view === 'entries'}">결제 기록 ${r.entries.length}</a><a role="tab" href="${link(month, 'orders')}" class="${view === 'orders' ? 'is-on' : ''}" aria-selected="${view === 'orders'}">주문별 ${r.orders.length}</a></div></div>
<div id="lgBody">${view === 'orders' ? ordersTable(r.orders) : entriesTable(r.entries)}</div></div>`;

  root.querySelector('[data-act="csv"]').addEventListener('click', () => {
    const head = ['기록일', '받은 날', '주문번호', '고객', '상품', '구분', '금액', '상태', '결제 수단', '결제자', '메모'];
    const rows = r.entries.map((p) => [fmtAt(p.at), p.status === 'confirmed' ? fmtAt(p.confirmedAt) : '', p.orderNo, p.name, p.productName, KIND_LABEL[p.kind] || p.kind, p.amount, PAY_ST[p.status] || p.status, METHOD_LABEL[p.method] || p.method || '', p.ref || '', p.memo || '']);
    const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = '﻿' + [head, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `논문AI_결제장부_${month || '전체'}.csv`);
  });
  root.querySelectorAll('[data-fix]').forEach((b) => b.addEventListener('click', async () => {
    const p = r.entries.find((x) => x.id === b.dataset.fix);
    if (!p) return;
    busy(b, true);
    try { const res = await fixPayment(p.orderNo, p); if (res) { toast('결제 기록을 고쳤습니다.'); renderLedger(root, params, go); return; } } catch (ex) { toast(ex.message, { error: true, ms: 6000 }); }
    busy(b, false);
  }));
  root.querySelectorAll('[data-go]').forEach((tr) => tr.addEventListener('click', (e) => { if (e.target.closest('a,button')) return; go(`#order=${tr.dataset.go}`); }));
}

function entriesTable(list) {
  if (!list.length) return '<div class="ad-card"><p class="ad-none">이 기간에 결제 기록이 없어요.</p></div>';
  return `<div class="ad-card ad-table-wrap"><table class="ad-table lg-table"><thead><tr><th>날짜</th><th>주문</th><th>구분</th><th class="r">금액</th><th>상태</th><th>수단·결제자</th><th>메모</th><th></th></tr></thead><tbody>${list.map((p) => `<tr class="lg-${esc(p.status)}">
<td class="num">${p.status === 'confirmed' ? `${fmtAt(p.confirmedAt || p.at, { time: false })}<small>받은 날</small>` : `${fmtAt(p.at, { time: false })}<small>기록한 날</small>`}</td>
<td><a href="#order=${esc(p.orderNo)}" class="ad-no">${esc(p.orderNo)}</a><small>${esc(p.name || '-')} · ${esc(p.productName)}</small></td>
<td>${esc(KIND_LABEL[p.kind] || p.kind)}</td><td class="r num lg-amt">${won(p.amount)}</td><td>${payChip(p.status)}${p.orderStatus === 'cancelled' ? '<small>주문 취소됨</small>' : ''}</td>
<td>${esc(METHOD_LABEL[p.method] || p.method || '-')}${p.ref ? `<small>${esc(p.ref)}</small>` : ''}</td>
<td class="lg-memo"><span title="${esc(p.memo || '')}">${esc(p.memo || '')}</span></td>
<td><button type="button" class="btn btn-ghost btn-xs" data-fix="${esc(p.id)}">고치기</button></td></tr>`).join('')}</tbody></table></div>`;
}

function ordersTable(list) {
  if (!list.length) return '<div class="ad-card"><p class="ad-none">이 기간에 결제 기록이 있는 주문이 없어요.</p></div>';
  // 남은 돈: 결제 단계를 지난 주문(작업 중·전달·완료)에서 아직 못 받은 금액. 결제 전 주문은 '결제 대기'로만 본다
  // (고객이 결제했다고 알린 금액은 '확인 필요'로 따로 보므로 빼고)
  const owed = (x) => (['pending_payment', 'quote_requested', 'cancelled', 'draft'].includes(x.status) ? 0 : Math.max(0, (x.balance || 0) - (x.claimed || 0)));
  const sum = (k) => list.reduce((a, x) => a + (k === 'owed' ? owed(x) : x[k] || 0), 0);
  return `<div class="ad-card ad-table-wrap"><table class="ad-table ad-list lg-table"><thead><tr><th>주문</th><th>고객</th><th>상태</th><th class="r">주문 금액</th><th class="r">받은 돈</th><th class="r">확인 필요</th><th class="r">결제 대기</th><th class="r">남은 돈</th></tr></thead><tbody>${list.map((x) => `<tr data-go="${esc(x.orderNo)}"${x.issue ? ' class="lg-issue"' : ''}>
<td><a href="#order=${esc(x.orderNo)}" class="ad-no">${esc(x.orderNo)}</a><small>${esc(x.title || x.summary || x.productName)}</small>${x.issue ? `<small class="pen-t lg-why">${esc(x.issue.text)}</small>` : ''}</td>
<td>${esc(x.name || '-')}</td><td>${pill(x.status, x.statusLabel)}</td>
<td class="r num">${won(x.amount)}</td><td class="r num"><b>${won(x.paidAmount)}</b></td><td class="r num">${x.claimed ? won(x.claimed) : '-'}</td><td class="r num">${x.due ? won(x.due) : '-'}</td>
<td class="r num">${owed(x) ? `<b class="pen-t">${won(owed(x))}</b>` : '-'}</td></tr>`).join('')}</tbody>
<tfoot><tr><td colspan="3">합계 ${list.length}건</td><td class="r num">${won(sum('amount'))}</td><td class="r num"><b>${won(sum('paidAmount'))}</b></td><td class="r num">${won(sum('claimed'))}</td><td class="r num">${won(sum('due'))}</td><td class="r num">${won(sum('owed'))}</td></tr></tfoot></table></div>`;
}
