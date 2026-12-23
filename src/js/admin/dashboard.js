// 오늘의 작업(2026-12-01 다시 만듦)과 주문 목록
// 위: 지금 할 일 한 줄씩(결제 확인 · 예정일 지남 · 오늘 전달 · 장부 확인 · 견적 · 새 메시지), 그 자리에서 바로 처리
// 옆: 돈(결제 장부 기준: 이번 달·지난달 받은 돈, 확인 기다리는 돈, 받을 돈, 결제 대기), 결제 대기 주문, 최근 주문
import { aapi, esc, won, toast, fmtAt, etaChip, pill, METHOD_LABEL, SERVICE_LABEL, copyText, confirmBox, busy, authLost, daysLeft } from './core.js';
import { workBrief } from './brief.js';
import { confirmReceived, markSent, changeEta } from './pay.js';
import { SLOT, mailResultText } from './order.js';
import { orderFacts } from '../app/order-view.js';
import { blobToBase64, base64ToBlob, saveBlob, fmtSize } from '../app/files.js';
import { threadHtml, bindThread, mergedHtml, mergedRequest } from './thread.js';

const KIND = {
  pay: '결제 확인', late: '예정일 지남', today: '오늘 전달', ledger: '장부 확인', quote: '견적 보내기', msg: '새 메시지',
};
const MSG_TYPE = { revision: '수정 요청', materials_done: '보완 제출', question: '문의', deletion: '삭제 요청' };
const monthLabel = (key) => `${Number(String(key).slice(5, 7))}월`;
const who = (x) => [x.name, x.title || x.summary || x.productName].filter(Boolean).join(' · ');

function buildTodo(d) {
  const items = [];
  for (const x of d.claims) {
    items.push({
      kind: 'pay', orderNo: x.orderNo, title: who(x), money: x.claimAmount,
      meta: `${x.claimKind === 'extra' ? '추가 결제 · ' : ''}${METHOD_LABEL[x.claimMethod] || x.claimMethod || ''}${x.claimRef ? ` · 결제자 ${x.claimRef}` : ''} · ${fmtAt(x.claimAt)} 알림`,
      pay: { id: x.paymentId, amount: x.claimAmount, status: 'claimed', at: x.claimAt, ref: x.claimRef, method: x.claimMethod, kind: x.claimKind },
      acts: [['confirm', '받음 확인', 'btn-primary'], ['reject', '내역 없음', 'btn-ghost']],
    });
  }
  for (const x of d.due) {
    const n = daysLeft(x.eta);
    items.push({
      kind: n < 0 ? 'late' : 'today', orderNo: x.orderNo, title: who(x), row: x,
      meta: `${x.statusLabel} · 예정일 ${Number(x.eta.slice(5, 7))}/${Number(x.eta.slice(8, 10))}${n < 0 ? ` (${-n}일 지남)` : ' (오늘)'}${x.claimed ? ' · 결제 확인 전' : ''}`,
      // 결과물 올리기(2026-12-01): 주문의 파일 탭이 열리고, 올리면 고객에게 바로 파일 첨부 메일이 간다
      acts: [['upload', '결과물 올리기', 'btn-primary'], ['sent', '따로 보냄', 'btn-soft'], ['eta', '예정일 바꾸기', 'btn-ghost']],
    });
  }
  for (const x of d.issues) items.push({ kind: 'ledger', orderNo: x.orderNo, title: who(x), meta: x.issue.text, money: x.paidAmount, moneyLabel: '받음', acts: [['open', '장부 고치기', 'btn-soft']] });
  for (const x of d.quotes) items.push({ kind: 'quote', orderNo: x.orderNo, title: who(x), meta: `${fmtAt(x.createdAt)} 접수 · 조건을 보고 금액을 정해 주세요`, acts: [['open', '견적 보내기', 'btn-soft']] });
  for (const m of d.unread) items.push({ kind: 'msg', orderNo: m.orderNo, title: `${m.name ? `${m.name} · ` : ''}${MSG_TYPE[m.type] || m.type}`, meta: `${fmtAt(m.at)} · ${m.text}`, tag: MSG_TYPE[m.type] || m.type, acts: [['reply', '답장하기', 'btn-soft']] });
  return items;
}

function todoHtml(items) {
  if (!items.length) return '<p class="ad-none td-empty">지금 처리할 일이 없어요.</p>';
  return `<ul class="ad-todo">${items.map((t, i) => `<li class="td td-${t.kind}" data-kind="${t.kind}" data-i="${i}">
<span class="td-k">${esc(KIND[t.kind])}</span>
<div class="td-main"><a class="td-t" href="#order=${esc(t.orderNo)}">${esc(t.title)}</a><small>${esc(t.orderNo)} · ${esc(t.meta)}</small></div>
${t.money ? `<span class="td-money num">${t.moneyLabel ? `<small>${esc(t.moneyLabel)}</small>` : ''}${won(t.money)}</span>` : '<span class="td-money"></span>'}
<div class="td-act">${t.acts.map(([a, label, cls]) => `<button type="button" class="btn ${cls} btn-xs" data-td="${a}" data-i="${i}">${esc(label)}</button>`).join('')}<a class="btn btn-ghost btn-xs" href="#order=${esc(t.orderNo)}">열기</a></div></li>`).join('')}</ul>`;
}

function moneyHtml(m, waitingCount) {
  const cell = (label, v, sub, cls = '') => `<div class="mn${cls}"><span>${label}</span><b class="num">${won(v)}</b><small>${sub}</small></div>`;
  return `<section class="ad-card ad-money" id="money"><div class="ad-card-h"><h2>돈</h2><a class="btn btn-ghost btn-xs" href="#ledger">결제 장부</a></div>
<div class="mn-grid">
${cell(`${monthLabel(m.month.key)}에 받은 돈`, m.month.sum, `${m.month.count}건 · 받은 날 기준`, ' mn-main')}
${cell(`${monthLabel(m.prev.key)}에 받은 돈`, m.prev.sum, `${m.prev.count}건`)}
${cell('확인 기다리는 돈', m.claimed, '고객이 결제했다고 알림', m.claimed ? ' mn-warn' : '')}
${cell('받을 돈', m.receivable, '작업을 시작한 주문의 남은 결제', m.receivable ? ' mn-warn' : '')}
${cell('결제 대기', m.waiting, `결제 전 주문 ${waitingCount}건`)}
</div></section>`;
}

const sideRows = (list, side) => `<ul class="ad-rows">${list.map((x) => `<li><a href="#order=${esc(x.orderNo)}"><span class="r-main"><b>${esc(x.title || x.summary || x.productName)}</b><small>${esc(x.orderNo)} · ${esc(x.name || '')} · ${fmtAt(x.createdAt)}</small></span><span class="r-side">${side(x)}</span></a></li>`).join('')}</ul>`;

function queueMoney(x) {
  if (x.claimed) return `<span class="qm qm-warn">확인 필요 ${won(x.claimed)}</span>`;
  if (!x.paidAmount) return '<span class="qm qm-bad">받은 돈 없음</span>';
  if (x.due) return `<span class="qm qm-warn">받음 ${won(x.paidAmount)} · 대기 ${won(x.due)}</span>`;
  return `<span class="qm">받음 ${won(x.paidAmount)}</span>`;
}

export async function renderDashboard(root, go) {
  root.innerHTML = '<div class="ad-loading"><span class="spin spin-dark"></span> 오늘 처리할 일을 모으는 중입니다</div>';
  let d;
  try { d = await aapi('adminDashboard'); } catch (e) { if (!authLost(e)) root.innerHTML = `<div class="ad-empty">${esc(e.message)}</div>`; return; }
  // 서버를 새 버전으로 바꾸는 몇 분 동안 예전 서버 응답이 와도 화면이 깨지지 않게
  d.due = d.due || []; d.issues = d.issues || []; d.waiting = d.waiting || [];
  if (!d.money) {
    const key = (d.revenue && d.revenue.monthKey) || new Date().toISOString().slice(0, 7);
    const [y, m] = key.split('-').map(Number);
    const pk = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    d.money = { month: { key, sum: (d.revenue && d.revenue.month) || 0, count: (d.revenue && d.revenue.count) || 0 }, prev: { key: pk, sum: 0, count: 0 }, claimed: 0, receivable: 0, waiting: 0 };
  }
  const c = d.counts;
  c.issues = c.issues || 0;
  const items = buildTodo(d);
  const working = c.working + c.review + c.revision;
  const now = new Date();
  const tiles = [
    ['pay', '결제 확인', c.payment], ['late', '예정일 지남', c.overdue], ['today', '오늘 전달', c.dueToday], ['ledger', '장부 확인', c.issues],
    ['quote', '견적', c.quote], ['msg', '새 메시지', d.unread.length], ['work', '작업 중', working], ['waiting', '결제 대기', c.unpaid],
  ];
  root.innerHTML = `<div class="ad-page ad-dash">
<div class="ad-head"><div><h1>오늘의 작업</h1><p class="muted">${now.getMonth() + 1}월 ${now.getDate()}일(${'일월화수목금토'[now.getDay()]}) · 지금 할 일 <b>${items.length}건</b>${c.overdue ? ` · <b class="pen-t">예정일 지남 ${c.overdue}건</b>` : ''}</p></div>
<div class="ad-head-act"><button class="btn btn-ghost btn-sm" type="button" data-act="reload">새로 고침</button><button class="btn btn-dark btn-sm" type="button" data-act="briefs"${d.queue.length ? '' : ' disabled'}>작업지시문 한 번에 복사</button></div></div>
<div class="ad-tiles">${tiles.map(([k, label, n]) => `<button type="button" class="ad-tile${n ? ' has' : ''}${(k === 'late' || k === 'ledger') && n ? ' is-bad' : ''}${k === 'pay' && n ? ' is-warn' : ''}" data-tile="${k}" aria-pressed="false"><span>${label}</span><b>${n}</b></button>`).join('')}</div>
<div class="ad-grid">
<div class="ad-main">
<section class="ad-card" id="todo"><div class="ad-card-h"><h2>지금 할 일 ${items.length ? `<span class="ad-count">${items.length}</span>` : ''}</h2><button type="button" class="btn btn-ghost btn-xs" data-act="all" hidden>모두 보기</button></div>
${todoHtml(items)}
${c.payment ? '<p class="hint">결제 확인은 아임웹 주문 내역이나 통장에서 실제로 들어온 금액을 보고 그 금액을 적어 기록해요.</p>' : ''}</section>
<section class="ad-card" id="queue"><div class="ad-card-h"><h2>작업할 주문 ${d.queue.length ? `<span class="ad-count">${d.queue.length}</span>` : ''}</h2></div>
<p class="wk-guide"><span><i>1</i>의뢰인 파일 받기</span><span><i>2</i>요청 사항 확인</span><span><i>3</i>결과물 올리면 고객에게 파일 첨부 메일, 전달 완료</span></p>
${workListHtml(d.queue)}</section>
</div>
<aside class="ad-side">
${moneyHtml(d.money, c.unpaid)}
<section class="ad-card" id="waiting"><h2>결제 대기 주문 ${d.waiting.length ? `<span class="ad-count">${d.waiting.length}</span>` : ''}</h2>${d.waiting.length ? `${sideRows(d.waiting.slice(0, 8), (x) => `${won(x.due || x.amount)}<small class="muted">${Math.max(0, -daysLeft((x.createdAt || '').slice(0, 10)))}일째</small>`)}<p class="hint">결제하지 않은 주문은 정해진 기간(설정의 미결제 자동 취소)이 지나면 자동으로 취소돼요.</p>` : '<p class="ad-none">결제를 기다리는 주문이 없어요.</p>'}</section>
<section class="ad-card"><h2>최근 주문</h2>${d.recent.length ? sideRows(d.recent.slice(0, 8), (x) => `${pill(x.status, x.statusLabel)}<span class="num">${x.quoteRequired && !x.amount ? '견적 전' : won(x.amount)}</span>${x.paidAmount ? `<small class="muted">받음 ${won(x.paidAmount)}</small>` : ''}`) : '<p class="ad-none">아직 주문이 없어요.</p>'}</section>
<p class="hint ad-quota">오늘 남은 메일 발송량 ${d.mailQuota === null ? '-' : `${d.mailQuota}통`} · 최근 30일 전달 ${c.delivered30}건</p>
</aside></div></div>`;

  const reload = () => renderDashboard(root, go);
  root.querySelector('[data-act="reload"]').addEventListener('click', reload);
  root.querySelector('[data-act="briefs"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    busy(btn, true, '모으는 중');
    try {
      const texts = [];
      for (const x of d.queue) texts.push(workBrief((await aapi('adminGetOrder', { orderNo: x.orderNo })).order));
      const ok = await copyText(texts.join('\n\n' + '='.repeat(40) + '\n\n'));
      toast(ok ? `작업지시문 ${texts.length}건을 복사했습니다.` : '복사하지 못했습니다.', { error: !ok });
    } catch (ex) { toast(ex.message, { error: true }); }
    busy(btn, false);
  });
  // 숫자 칸: 그 종류만 '지금 할 일'에 보이게(다시 누르면 모두). 작업 중·결제 대기는 그 목록으로
  const allBtn = root.querySelector('[data-act="all"]');
  const filter = (kind) => {
    root.querySelectorAll('.ad-todo .td').forEach((li) => { li.hidden = !!kind && li.dataset.kind !== kind; });
    root.querySelectorAll('[data-tile]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tile === kind)));
    allBtn.hidden = !kind;
  };
  allBtn.addEventListener('click', () => filter(''));
  root.querySelectorAll('[data-tile]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.tile;
    if (k === 'work') { root.querySelector('#queue').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (k === 'waiting') { root.querySelector('#waiting').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    filter(b.getAttribute('aria-pressed') === 'true' ? '' : k);
    root.querySelector('#todo').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  root.querySelectorAll('[data-brief]').forEach((b) => b.addEventListener('click', async () => {
    busy(b, true);
    try {
      const ok = await copyText(workBrief((await aapi('adminGetOrder', { orderNo: b.dataset.brief })).order));
      toast(ok ? '작업지시문을 복사했습니다.' : '복사하지 못했습니다.', { error: !ok });
    } catch (ex) { toast(ex.message, { error: true }); }
    busy(b, false);
  }));
  root.querySelectorAll('[data-td]').forEach((b) => b.addEventListener('click', async () => {
    const t = items[Number(b.dataset.i)];
    const act = b.dataset.td;
    if (act === 'open') { go(`#order=${t.orderNo}`); return; }
    if (act === 'reply') { try { sessionStorage.setItem('nm:adtab', 'log'); } catch { /* 무시 */ } go(`#order=${t.orderNo}`); return; }
    if (act === 'upload') { try { sessionStorage.setItem('nm:adtab', 'files'); } catch { /* 무시 */ } go(`#order=${t.orderNo}`); return; }
    const run = async (fn, msg) => {
      busy(b, true);
      try { const r = await fn(); if (r) { toast(msg); reload(); } else busy(b, false); } catch (ex) { toast(ex.message, { error: true, ms: 6000 }); busy(b, false); }
    };
    if (act === 'confirm') return run(() => confirmReceived(t.orderNo, t.pay), '받은 금액을 기록했습니다.');
    if (act === 'sent') return run(() => markSent(t.row), '전달 완료로 표시했습니다.');
    if (act === 'eta') return run(() => changeEta(t.row), '예정일을 바꿨습니다.');
    if (act === 'reject') {
      const v = await confirmBox({ title: '결제 내역 없음', html: `<p><b>${esc(t.title)}</b> · ${won(t.money)}</p><p class="small">아임웹 주문 내역이나 통장에서 이 결제를 찾지 못했다고 고객에게 알리고 결제 대기로 되돌려요.</p><div class="field"><label class="label" for="rjm">고객 안내</label><textarea class="textarea" id="rjm" name="message" rows="3">결제 내역을 확인하지 못했습니다. 결제하신 이름과 시각을 메시지로 알려 주시면 다시 확인하겠습니다.</textarea></div>`, ok: '안내 보내기', danger: true });
      if (!v) return undefined;
      return run(() => aapi('adminRejectClaim', { orderNo: t.orderNo, paymentId: t.pay.id, message: v.message }), '고객에게 안내했습니다.');
    }
    return undefined;
  }));
  bindWork(root, d.queue, reload);
}

/* ------------------------------------------------------------------ 작업할 주문(2026-12-01 운영자 요청) */
// 주문 한 건이 한 장: ① 의뢰인 파일 바로 받기(하나씩·모두) ② 요청 사항 ③ 결과물을 올리면 고객에게 파일 첨부 메일이 가고 전달 완료
const MAX_UP = 20 * 1024 * 1024;

function workListHtml(queue) {
  if (!queue.length) return '<p class="ad-none">작업할 주문이 없어요. 결제가 확인되면 여기에 나와요.</p>';
  return `<ol class="wk-list">${queue.map(workCard).join('')}</ol>`;
}

function workCard(x, i) {
  const files = (x.files && x.files.customer) || [];
  const links = x.links || [];
  const facts = x.input ? orderFacts(x).filter(([k]) => k !== '요청 사항' && k !== '올린 자료') : [];
  const req = String(((x.input || {}).common || {}).request || '').trim();
  const msgs = x.msgs || [];
  const results = (x.files && x.files.results) || 0;
  return `<li class="wk" data-no="${esc(x.orderNo)}">
<div class="wk-head"><span class="q-no">${i + 1}</span>
<div class="wk-title"><a href="#order=${esc(x.orderNo)}" class="q-title">${x.priority ? '<em class="badge badge-amber">우선</em> ' : ''}${esc(x.name || '이름 없음')} · ${esc(x.title || x.summary || x.productName)}</a>
<small>${esc(x.orderNo)} · ${esc(x.productName)} · ${fmtAt(x.createdAt, { time: false })} 접수${x.workStarted ? ' · <b class="ok-t">착수함</b>' : ''}${results ? ` · 올린 결과물 ${results}개` : ''}</small></div>
<div class="q-side">${pill(x.status, x.statusLabel)}${etaChip(x.eta)}${queueMoney(x)}</div></div>
<div class="wk-body">
<section class="wk-step"><h3><i>1</i>의뢰인 파일 ${files.length}개</h3>
${files.length ? `<ul class="wk-files">${files.map((f) => `<li><span class="badge">${esc(SLOT[f.slot] || f.slot)}</span><span class="fn" title="${esc(f.name)}">${esc(f.name)}</span><span class="fm">${fmtSize(f.size)}</span><button class="btn btn-soft btn-xs" type="button" data-wk="dl" data-file="${esc(f.id)}">받기</button></li>`).join('')}</ul>` : '<p class="wk-none">고객이 올린 파일이 없어요.</p>'}
${links.length ? `<ul class="wk-links">${links.map((l) => `<li><span class="badge">${esc(SLOT[l.slot] || l.slot || '링크')}</span><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.url)}</a></li>`).join('')}</ul>` : ''}
<div class="wk-row">${files.length ? `<button class="btn btn-dark btn-xs" type="button" data-wk="zip">첨부 모두 받기(zip${files.length > 1 ? `, ${files.length}개` : ''})</button>` : ''}<button class="btn btn-ghost btn-xs" type="button" data-brief="${esc(x.orderNo)}">작업지시문 복사</button></div></section>
<section class="wk-step"><h3><i>2</i>요청 사항<small>주문서와 이어서 들어온 요청</small></h3>
${facts.length ? `<dl class="wk-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v || '-')}</dd></div>`).join('')}</dl>` : ''}
${x.thread ? `${mergedHtml(x)}<details class="rq-detail"><summary>하나씩 보기 <small>답했는지 표시</small></summary>${threadHtml(x, { withOrder: false })}</details>` : `${req ? `<div class="wk-req${req.length > 220 ? ' is-long' : ''}"><b>주문서에 적은 요청 <small>${fmtAt(x.createdAt)}</small></b><p class="wk-req-t">${esc(req)}</p>${req.length > 220 ? '<button class="ad-link wk-more" type="button" data-wk="more">전체 보기</button>' : ''}</div>` : '<p class="wk-none">주문서에 따로 적은 요청은 없어요.</p>'}${msgs.length ? `<div class="wk-msgs">${msgs.map((m) => `<p><span class="badge badge-pen">${esc(MSG_TYPE[m.type] || m.type)}</span>${esc(m.text)} <small>${fmtAt(m.at)}</small></p>`).join('')}</div>` : ''}`}</section>
</div>
<div class="wk-foot"><h3><i>3</i>결과물 올리고 보내기</h3>
<div class="wk-drop" data-wk="pick" role="button" tabindex="0"><b>여기에 결과물을 끌어 놓거나 눌러서 고르세요</b><small>여러 개를 한 번에 놓아도 돼요. 올리면 ${esc(x.name || '고객')}님${x.email ? `(${esc(x.email)})` : ''}에게 파일을 첨부한 메일(남은 수정 횟수, 추가 수정 결제 안내 포함)이 가고 전달 완료로 바뀌어요</small></div>
<ul class="sub-files wk-up"></ul>
<div class="wk-done"><button class="btn btn-ghost btn-sm" type="button" data-wk="done">작업 완료</button><small class="muted">결과물을 메일 등으로 따로 보냈다면 눌러 끝내요. 고객에게 메일은 가지 않아요.</small></div></div>
</li>`;
}

function bindWork(root, queue, reload) {
  const cards = root.querySelectorAll('.wk');
  if (!cards.length) return;
  const pick = document.createElement('input');
  pick.type = 'file'; pick.multiple = true; pick.hidden = true; pick.id = 'wkPick';
  root.appendChild(pick);
  let target = null;
  pick.addEventListener('change', () => { const fs = Array.from(pick.files || []); pick.value = ''; if (target && fs.length) sendResults(target.card, target.x, fs, reload); });
  cards.forEach((card) => {
    const x = queue.find((q) => q.orderNo === card.dataset.no);
    if (!x) return;
    card.querySelectorAll('[data-wk]').forEach((b) => b.addEventListener('click', () => {
      const act = b.dataset.wk;
      if (act === 'dl') downloadOne(b, x, b.dataset.file);
      else if (act === 'zip') zipAll(b, x);
      else if (act === 'more') { const box = card.querySelector('.wk-req'); const open = box.classList.toggle('is-open'); b.textContent = open ? '접기' : '전체 보기'; }
      else if (act === 'pick') { target = { card, x }; pick.click(); }
      else if (act === 'done') markDone(b, x, reload);
    }));
    bindThread(card, x, () => reload());
    const drop = card.querySelector('.wk-drop');
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); drop.click(); } });
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); const fs = Array.from(e.dataTransfer.files || []); if (fs.length) sendResults(card, x, fs, reload); });
  });
}

async function downloadOne(btn, x, id) {
  busy(btn, true);
  try {
    const res = await aapi('adminDownloadFile', { orderNo: x.orderNo, fileId: id }, { timeoutMs: 180000 });
    saveBlob(base64ToBlob(res.data, res.mime), res.name || 'file');
  } catch (e) { if (!authLost(e)) toast(e.message, { error: true }); }
  busy(btn, false);
}

// 의뢰인 파일을 모두 한 zip으로(작업지시문.txt 포함)
async function zipAll(btn, x) {
  busy(btn, true, '압축 중');
  try {
    const o = (await aapi('adminGetOrder', { orderNo: x.orderNo })).order;
    const JSZip = (await import('jszip')).default;
    const zip = new JSZip();
    const used = {};
    for (const f of o.files.customer) {
      const res = await aapi('adminDownloadFile', { orderNo: o.orderNo, fileId: f.id }, { timeoutMs: 180000 });
      let name = `${SLOT[f.slot] || f.slot}_${res.name || f.name}`;
      if (used[name]) name = name.replace(/(\.[^.]+)?$/, `_${++used[name]}$1`); else used[name] = 1;
      zip.file(name, res.data, { base64: true });
    }
    zip.file('요청 전체.txt', mergedRequest(o));
    zip.file('작업지시문.txt', workBrief(o));
    saveBlob(await zip.generateAsync({ type: 'blob' }), `${o.orderNo}_${o.contact && o.contact.name ? o.contact.name : '고객'}_자료.zip`);
  } catch (e) { if (!authLost(e)) toast(e.message, { error: true }); }
  busy(btn, false);
}

// 작업 완료(2026-12-04 운영자 요청): 결과물을 따로 보낸 주문을 메일 없이 완료로. 전달한 날이 없으면 오늘이 전달일(수정 요청 기간 시작)
async function markDone(btn, x, reload) {
  const v = await confirmBox({
    title: '작업 완료로 바꾸기',
    html: `<p><b>${esc(x.name || '고객')}</b>님 주문(${esc(x.orderNo)})을 <b>완료</b>로 바꿔요. 고객에게 메일은 가지 않아요.</p><p class="small muted">결과물을 여기서 올려 보내지 않고 메일 등으로 따로 보냈을 때 쓰세요. 결과물을 올려서 보내려면 위 칸에 파일을 끌어 놓으면 돼요.</p>`,
    ok: '완료로 바꾸기',
  });
  if (!v) return;
  busy(btn, true);
  try {
    await aapi('adminUpdateStatus', { orderNo: x.orderNo, status: 'completed', notify: false, internal: '대시보드 작업 완료 버튼' });
    toast(`${x.name || '고객'}님 주문을 완료로 바꿨어요.`);
    reload();
  } catch (e) {
    busy(btn, false);
    if (!authLost(e)) toast(e.message, { error: true, ms: 6000 });
  }
}

// 결과물 올리기 → 전달 완료와 파일 첨부 메일. 여러 주문이 한 화면에 있으니 받는 사람과 파일을 한 번 보여 주고 보낸다
async function sendResults(card, x, files, reload) {
  const big = files.filter((f) => f.size > MAX_UP);
  if (big.length) { toast(`20MB가 넘는 파일(${big.map((f) => f.name).join(', ')})은 주문 화면에서 Drive 주문 폴더(2_결과물)에 넣고 'Drive에서 가져오기'를 눌러 주세요.`, { error: true, ms: 9000 }); return; }
  const v = await confirmBox({
    title: '결과물 보내기',
    html: `<p><b>${esc(x.name || '고객')}</b>님${x.email ? `(${esc(x.email)})` : ''}에게 아래 파일 ${files.length}개를 첨부해 메일로 보내고 전달 완료로 바꿔요.</p><ul class="small">${files.map((f) => `<li>${esc(f.name)} <span class="muted">${fmtSize(f.size)}</span></li>`).join('')}</ul><p class="small muted">메일 본문은 자동으로 써져요: 보낸 파일 목록, 남은 수정 횟수(결제한 추가 수정)와 수정 요청 기한, 추가 수정 결제 버튼(결제하면 이 주문에 자동 반영). 파일이 18MB를 넘으면 첨부 대신 내려받기 버튼으로 가요.</p><div class="field"><label class="label" for="wkMsg">함께 보낼 말 <small>선택, 메일 맨 위에 들어가요</small></label><textarea class="textarea" id="wkMsg" name="message" rows="2"></textarea></div>`,
    ok: '올리고 보내기',
  });
  if (!v) return;
  const list = card.querySelector('.wk-up');
  const row = (label) => { const li = document.createElement('li'); li.innerHTML = `<span>${esc(label)}</span><b class="now">하는 중</b>`; list.appendChild(li); return li; };
  const done = (li, ok, text) => { const b = li.querySelector('b'); b.className = ok ? 'ok' : 'bad'; b.textContent = text || (ok ? '완료' : '실패'); };
  let ok = 0;
  for (const file of files) {
    const li = row(`${file.name} 올리기`);
    try {
      await aapi('adminUploadResult', { orderNo: x.orderNo, name: file.name, mime: file.type || 'application/octet-stream', data: await blobToBase64(file) }, { timeoutMs: 300000 });
      done(li, true); ok++;
    } catch (e) {
      done(li, false);
      if (authLost(e)) return;
      toast(`${file.name}: ${e.message}`, { error: true, ms: 7000 });
    }
  }
  if (!ok) return;
  const li = row(`${x.name || '고객'}님에게 메일 보내기`);
  try {
    const r = await aapi('adminUpdateStatus', { orderNo: x.orderNo, status: 'delivered', attach: true, message: String(v.message || '').trim() }, { timeoutMs: 180000 });
    done(li, true);
    toast(`${x.name || '고객'}님 결과물 ${ok}개를 올리고 전달 완료로 바꿨습니다. ${mailResultText(r.mail)}`, { ms: 9000 });
    reload();
  } catch (e) {
    done(li, false);
    if (!authLost(e)) toast(`결과물은 올라갔지만 메일을 보내지 못했습니다(${e.message}). 주문 화면에서 '전달 완료 처리'를 눌러 주세요.`, { error: true, ms: 9000 });
  }
}

/* ------------------------------------------------------------------ 주문 목록 */
const FILTERS = [['active', '진행 중'], ['quote_requested', '견적'], ['pending_payment', '결제 대기'], ['payment_review', '결제 확인'], ['needs_materials', '자료 보완'], ['review', '검토'], ['revision', '수정'], ['delivered', '전달 완료'], ['completed', '완료'], ['cancelled', '취소'], ['all', '전체']];

export async function renderList(root, params, go) {
  const status = params.get('status') || 'active';
  const q = params.get('q') || '';
  const offset = Number(params.get('offset') || 0);
  root.innerHTML = `<div class="ad-page"><div class="ad-head"><div><h1>주문</h1></div>
<form class="ad-search" id="srch"><input class="input" name="q" value="${esc(q)}" placeholder="주문번호, 이름, 이메일, 전화, 상품" aria-label="주문 검색"><button class="btn btn-dark btn-sm" type="submit">찾기</button></form></div>
<div class="ad-filters" role="tablist">${FILTERS.map(([v, t]) => `<a role="tab" href="#orders?status=${v}${q ? `&q=${encodeURIComponent(q)}` : ''}" class="${v === status ? 'is-on' : ''}" aria-selected="${v === status}">${t}</a>`).join('')}</div>
<div id="listBody"><div class="ad-loading"><span class="spin spin-dark"></span> 불러오는 중</div></div></div>`;
  root.querySelector('#srch').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = new FormData(e.target).get('q').trim();
    go(`#orders?status=${v ? 'all' : status}${v ? `&q=${encodeURIComponent(v)}` : ''}`);
  });
  let r;
  try { r = await aapi('adminListOrders', { status, q, offset, limit: 50 }); } catch (e) { if (!authLost(e)) root.querySelector('#listBody').innerHTML = `<div class="ad-empty">${esc(e.message)}</div>`; return; }
  const body = root.querySelector('#listBody');
  if (!r.orders.length) { body.innerHTML = '<div class="ad-empty">조건에 맞는 주문이 없습니다.</div>'; return; }
  body.innerHTML = `<div class="ad-card ad-table-wrap"><table class="ad-table ad-list"><thead><tr><th>주문</th><th>고객</th><th>상태</th><th class="r">주문 금액</th><th class="r">받은 돈</th><th>예정일</th><th>접수</th></tr></thead><tbody>${r.orders.map((x) => `<tr data-go="${esc(x.orderNo)}">
<td><a href="#order=${esc(x.orderNo)}" class="ad-no">${esc(x.orderNo)}</a><small>${x.priority ? '<em class="badge badge-amber">우선</em> ' : ''}${esc(x.title || x.summary || x.productName)}</small></td>
<td>${esc(x.name)}<small>${esc(x.phone)}</small></td><td>${pill(x.status, x.statusLabel)}${x.claimed ? '<small class="pen-t">결제 확인 필요</small>' : ''}</td>
<td class="r num">${x.quoteRequired && !x.amount ? '견적 전' : won(x.amount)}</td>
<td class="r num">${x.paidAmount ? won(x.paidAmount) : '<span class="muted">-</span>'}${x.due ? `<small>대기 ${won(x.due)}</small>` : ''}</td>
<td>${['delivered', 'completed', 'cancelled'].includes(x.status) ? `<span class="muted">${fmtAt(x.deliveredAt, { time: false }) || '-'}</span>` : etaChip(x.eta)}</td><td>${fmtAt(x.createdAt)}</td></tr>`).join('')}</tbody></table></div>
<div class="ad-pager"><span class="muted">${r.total}건 중 ${offset + 1}~${Math.min(r.total, offset + r.orders.length)}</span>${offset > 0 ? `<a class="btn btn-ghost btn-xs" href="#orders?status=${status}&q=${encodeURIComponent(q)}&offset=${Math.max(0, offset - 50)}">이전</a>` : ''}${offset + 50 < r.total ? `<a class="btn btn-ghost btn-xs" href="#orders?status=${status}&q=${encodeURIComponent(q)}&offset=${offset + 50}">다음</a>` : ''}</div>`;
  body.querySelectorAll('[data-go]').forEach((tr) => tr.addEventListener('click', (e) => { if (e.target.closest('a')) return; go(`#order=${tr.dataset.go}`); }));
}
