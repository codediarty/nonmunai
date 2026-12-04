// 요청 흐름(2026-12-03 운영자 요청 '추가사항도 쭉 이어지게 붙여서 나한테는 하나로'):
// 주문서 → 이어서 들어온 고객 문의·메일로 받은 요청·추가 자료·운영자 답장을 시간순 한 줄기로 보여 주고,
// 고객이 contact@skkc.co.kr 같은 메일로 따로 보낸 내용은 '메일로 받은 내용 붙이기'로 이 흐름에 이어 붙인다
import { aapi, esc, toast, fmtAt, confirmBox, busy, authLost, copyText } from './core.js';
import { orderFacts } from '../app/order-view.js';
import { blobToBase64, base64ToBlob, saveBlob, fmtSize } from '../app/files.js';

const MAX_MB = 20;
const MAX_FILES = 5;

// 주문서(처음 요청)를 첫 줄로 두고 나머지를 시간순으로. withOrder=false면 주문서 줄 없이(대시보드 카드는 위에 주문서 요청이 따로 있음)
export function threadHtml(o, { withOrder = true } = {}) {
  const th = o.thread || [];
  const req = String(((o.input || {}).common || {}).request || '').trim();
  const lastCustomer = th.map((t) => t.from !== 'admin').lastIndexOf(true);
  const rows = [];
  if (withOrder) rows.push(`<li class="th th-order"><div class="th-h"><span class="badge badge-blue">주문서</span><time>${fmtAt(o.createdAt)}</time></div><p class="th-t">${req ? esc(req).replace(/\n/g, '<br>') : '<span class="muted">따로 적은 요청은 없어요.</span>'}</p></li>`);
  th.forEach((t, k) => {
    const open = t.kind === 'msg' && t.from !== 'admin' && !t.done;
    const head = `<div class="th-h"><span class="badge${t.from === 'admin' ? '' : ' badge-pen'}">${esc(t.label)}</span><time>${fmtAt(t.at)}</time>${k === lastCustomer ? '<em class="th-new">가장 최근</em>' : ''}${open ? '<b class="pen-t">답하지 않음</b>' : ''}</div>`;
    const body = t.kind === 'file'
      ? `<p class="th-file"><span class="fn" title="${esc(t.name)}">${esc(t.text)}</span><span class="fm">${fmtSize(t.size)}</span><button class="btn btn-soft btn-xs" type="button" data-th-dl="${esc(t.fileId)}">받기</button></p>`
      : `<p class="th-t">${esc(t.text).replace(/\n/g, '<br>')}</p>`;
    rows.push(`<li class="th th-${t.from === 'admin' ? 'admin' : 'customer'}${open ? ' is-open' : ''}">${head}${body}</li>`);
  });
  const n = th.length;
  return `<div class="th-wrap"><p class="th-sum">${withOrder ? '주문서' : '주문서 다음'}${n ? `${withOrder ? '에 이어서' : '에'} 들어온 요청 <b>${n}건</b>(시간순, 아래가 최신)` : (withOrder ? ' 다음에 들어온 요청은 아직 없어요' : '에 들어온 요청은 아직 없어요')}</p>
${rows.length ? `<ol class="th-list">${rows.join('')}</ol>` : ''}
<div class="th-act"><button class="btn btn-ghost btn-xs" type="button" data-th-mail>메일로 받은 내용 붙이기</button><small class="muted">고객이 메일로 따로 보낸 요청·첨부를 이 주문에 이어 붙여요(고객에게는 아무것도 가지 않아요)</small></div></div>`;
}

// 요청 전체를 한 덩어리로(2026-12-04 운영자 요청 '고객 요청 의뢰랑 추가한 거 다 포함해서 하나로 통으로 보이고 그대로 복사하게'):
// 주문서 요청, 이어서 들어온 고객 요청(문의·메일·수정 요청·보완 자료)과 받은 첨부를 시간순으로 이어 쓴 글.
// 운영자 답장은 넣지 않는다(고객이 원하는 것만). 같은 때 들어온 첨부는 그 요청 아래에 붙인다
export function mergedRequest(o) {
  const c = ((o.input || {}).common) || {};
  const head = [`[요청 전체] ${o.orderNo}${o.productName ? ` · ${o.productName}` : ''}`];
  const facts = o.input ? orderFacts(o).filter(([k]) => k !== '요청 사항' && k !== '올린 자료') : [];
  if (facts.length) head.push(facts.map(([k, v]) => `${k}: ${v}`).join(' · '));
  const blocks = [{ title: `주문서 (${fmtAt(o.createdAt)})`, lines: [String(c.request || '').trim() || '(따로 적은 요청 없음)'], at: o.createdAt }];
  for (const t of o.thread || []) {
    if (!t || t.from === 'admin') continue;
    const last = blocks[blocks.length - 1];
    if (t.kind === 'file') {
      const name = t.name || t.text;
      const near = last && last.at && Math.abs(new Date(t.at) - new Date(last.at)) <= 3 * 60000;
      if (near) last.lines.push(`[첨부] ${name}`);
      else blocks.push({ title: `${t.label} (${fmtAt(t.at)})`, lines: [`[첨부] ${name}`], at: t.at });
      continue;
    }
    const text = String(t.text || '').trim();
    if (text) blocks.push({ title: `${t.label} (${fmtAt(t.at)})`, lines: [text], at: t.at });
  }
  const files = ((o.files && o.files.customer) || []).map((f) => f.name);
  const out = [head.join('\n'), ...blocks.map((b) => `■ ${b.title}\n${b.lines.join('\n')}`)];
  if (files.length) out.push(`■ 받은 첨부 전체 ${files.length}개\n${files.map((n) => `- ${n}`).join('\n')}`);
  return out.join('\n\n');
}

export function mergedHtml(o) {
  const n = (o.thread || []).filter((t) => t && t.from !== 'admin').length;
  return `<div class="rq-all"><div class="rq-h"><b>요청 전체</b><small>${n ? `주문서와 이어서 들어온 요청 ${n}건을` : '주문서 요청을'} 시간순으로 하나로 모았어요(아래가 최신)</small>
<span class="rq-act"><button class="btn btn-dark btn-xs" type="button" data-rq-copy>전체 복사</button><button class="btn btn-ghost btn-xs" type="button" data-th-mail>메일로 받은 내용 붙이기</button></span></div>
<pre class="rq-text">${esc(mergedRequest(o))}</pre></div>`;
}

// 흐름 안의 파일 받기와 '메일로 받은 내용 붙이기'. 붙이면 onDone(바뀐 주문)
export function bindThread(scope, o, onDone) {
  scope.querySelectorAll('[data-rq-copy]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await copyText(mergedRequest(o));
    toast(ok ? '요청 전체를 복사했어요.' : '복사하지 못했어요. 글을 길게 눌러 직접 복사해 주세요.', { error: !ok });
  }));
  scope.querySelectorAll('[data-th-dl]').forEach((b) => b.addEventListener('click', async () => {
    busy(b, true);
    try {
      const res = await aapi('adminDownloadFile', { orderNo: o.orderNo, fileId: b.dataset.thDl }, { timeoutMs: 180000 });
      saveBlob(base64ToBlob(res.data, res.mime), res.name || 'file');
    } catch (e) { if (!authLost(e)) toast(e.message, { error: true }); }
    busy(b, false);
  }));
  scope.querySelectorAll('[data-th-mail]').forEach((b) => b.addEventListener('click', async () => {
    const r = await addMailRequest(o, b);
    if (r && onDone) onDone(r);
  }));
}

const pad = (n) => String(n).padStart(2, '0');
const localNow = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export async function addMailRequest(o, btn) {
  let picked = [];
  const name = (o.contact && o.contact.name) || o.name || '고객';
  const v = await confirmBox({
    title: '메일로 받은 내용 붙이기',
    wide: true,
    ok: '이 주문에 붙이기',
    html: `<p class="small muted">${esc(name)}님이 메일로 따로 보낸 추가 요청을 ${esc(o.orderNo)} 주문의 요청 흐름에 이어 붙여요. 대시보드, 주문 화면, 작업지시문, 다음 알림 메일에 함께 나와요. 고객에게는 메일이 가지 않아요.</p>
<div class="field"><span class="label">누가 보낸 메일인가요</span><label class="check"><input type="radio" name="from" value="customer" checked><span>${esc(name)}님(고객)</span></label><label class="check"><input type="radio" name="from" value="admin"><span>내가 보낸 답장 <small class="muted">흐름에만 남고 고객 화면에는 안 보여요</small></span></label></div>
<div class="field"><label class="label" for="mrText">메일 내용</label><textarea class="textarea" id="mrText" name="text" rows="8" maxlength="4000" placeholder="받은 메일의 본문을 그대로 붙여 넣으세요"></textarea></div>
<div class="field"><label class="label" for="mrAt">받은 때</label><input class="input" id="mrAt" name="receivedAt" type="datetime-local" value="${localNow()}"></div>
<div class="field"><label class="label" for="mrFiles">메일 첨부 파일 <small>선택, ${MAX_FILES}개까지, 파일당 ${MAX_MB}MB</small></label><input class="input" id="mrFiles" type="file" multiple><p class="hint" id="mrPicked"></p></div>`,
    onOpen: (back) => {
      const inp = back.querySelector('#mrFiles');
      inp.addEventListener('change', () => {
        picked = Array.from(inp.files || []).slice(0, MAX_FILES);
        back.querySelector('#mrPicked').textContent = picked.length ? picked.map((f) => `${f.name} (${fmtSize(f.size)})`).join(', ') : '';
      });
    },
    validate: (vals) => {
      if (vals.from === 'admin' && picked.length) return '내가 보낸 답장은 본문만 붙일 수 있어요. 결과물 파일은 파일 탭에서 올려 주세요.';
      if (vals.from === 'admin' && !String(vals.text || '').trim()) return '보낸 답장의 본문을 붙여 넣어 주세요.';
      if (!String(vals.text || '').trim() && !picked.length) return '메일 내용을 붙여 넣거나 첨부 파일을 골라 주세요.';
      const big = picked.find((f) => f.size > MAX_MB * 1024 * 1024);
      return big ? `${big.name}: 파일당 ${MAX_MB}MB까지 붙일 수 있어요.` : '';
    },
  });
  if (!v) return null;
  busy(btn, true, picked.length ? '올리는 중' : '');
  try {
    const files = [];
    for (const f of picked) files.push({ name: f.name, mime: f.type || 'application/octet-stream', data: await blobToBase64(f) });
    const at = v.receivedAt ? new Date(v.receivedAt) : null;
    const mine = v.from === 'admin';
    const r = await aapi('adminAddRequest', { orderNo: o.orderNo, from: mine ? 'admin' : 'customer', text: String(v.text || '').trim(), receivedAt: at && !isNaN(at) ? at.toISOString() : '', files }, { timeoutMs: 180000 });
    toast(mine ? '보낸 답장을 이 주문에 이어 붙였어요.' : '메일로 받은 내용을 이 주문에 이어 붙였어요.');
    busy(btn, false);
    return r.order || true;
  } catch (e) {
    if (!authLost(e)) toast(e.message, { error: true, ms: 6000 });
    busy(btn, false);
    return null;
  }
}
