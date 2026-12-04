/**
 * 46_imweb: 아임웹 결제 완료 메일로 결제 자동 확인(2026-12-04 운영자 요청 '돈 받는 것도 왜 내가 클릭해야 돼. 자동으로 돼야지')
 *
 * skkc.co.kr(아임웹)에서 결제가 끝나면 운영 메일(contact@)로
 * '[성균관컨설팅 …] [아임웹 주문번호] 주문에 대한 결제가 완료되었습니다.'가 오고, 자동 전달로 이 스크립트 계정 Gmail에 들어온다.
 * 5분마다 메일을 읽는 45_mailin이 이 메일을 여기로 넘긴다. 메일의 고객명·아임웹 주문번호·주문일자·상품([논문AI]로 시작하는 것만)·
 * 총 결제금액으로 논문AI 주문의 결제를 찾아, 운영자가 '받음 확인'을 누른 것과 똑같이 처리한다.
 *  1. 고객명이 같은 주문의 결제 대기·확인 필요 결제 가운데 금액이 같은 것 → 그 결제를 받음으로(본 결제면 작업 시작)
 *  2. 고객명이 달라도(가족이 결제 등) 결제 완료 화면 알림으로 '확인 필요'가 된 최근 주문의 결제 가운데 금액이 같은 것이 하나뿐이면 그 결제를
 *  3. 요청된 결제 없이 추가 상품(추가 수정, PPT, 우선 처리 등)만 산 결제 → 고객명이 같은 주문(추가 수정은 가장 최근에 전달한 주문)에
 *     받은 추가 결제와 금액 줄을 더한다. 추가 수정은 수정 요청 횟수가 그만큼 늘어난다
 *  못 찾았거나 후보가 여럿이면 아무것도 바꾸지 않고 운영자에게 '아임웹 결제 확인 필요' 알림을 한 통 보낸다(관리자 화면의 버튼은 그대로).
 * 같은 아임웹 주문은 한 번만 처리한다(처리한 번호는 스크립트 속성 IMWEB_SEEN과 결제 메모의 '아임웹 주문 번호'로 거름).
 * 논문AI 상품이 없는 결제(다른 사업 상품)는 아무것도 남기지 않는다.
 * 지난 메일 다시 읽기: 편집기에서 imwebBackfill() 실행(기본 7일).
 */

var IMWEB_PAID_RE = /주문에\s*대한\s*결제가\s*완료되었습니다/;
var IMWEB_FROM_RE = /@(?:[a-z0-9-]+\.)*imweb\.me$/i;
var IMWEB_ITEM_RE = /^\s*\[\s*논문\s*AI\s*\]\s*(.+?)\s*$/i;
var IMWEB_TAG = '아임웹 주문 ';
var IMWEB_SEEN_DAYS = 60;
// 작업이 이미 시작된 주문: 결제를 확인하면 '결제가 확인되었습니다' 메일만 보낸다(관리자 결제 확인과 같음)
var IMWEB_STARTED = ['received', 'checking', 'preparing', 'in_progress', 'review', 'needs_materials', 'delivered', 'revision', 'completed'];
// 따로 결제해도 주문에 더할 수 있는 추가 상품
var IMWEB_ADDONS = ['A-REVISION', 'A-PPT', 'A-PRIORITY', 'A-FORMAT', 'A-ENGLISH', 'T-ADV'];

function normName_(s) { return String(s || '').replace(/\s+/g, '').replace(/님$/, '').toLowerCase(); }
function moneyOf_(s) { var d = String(s || '').replace(/[^0-9]/g, ''); return d ? Number(d) : 0; }

function imwebLines_(text) {
  return String(text || '').replace(/\r\n?/g, '\n').replace(/ /g, ' ').split('\n').map(function (l) { return l.replace(/\s+$/, ''); });
}

// '고객명\t홍길동', '고객명 : 홍길동', '고객명' 다음 줄에 값. labels는 앞의 것부터 찾는다('결제'가 '결제수단'에 걸리지 않게 뒤에 구분자가 있어야 함)
function imwebField_(lines, labels) {
  for (var k = 0; k < labels.length; k++) {
    var lab = labels[k];
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].trim();
      if (l.indexOf(lab) !== 0) continue;
      var rest = l.slice(lab.length);
      if (rest && !/^[\s:：\t]/.test(rest)) continue;
      rest = rest.replace(/^[\s:：\t]+/, '').trim();
      if (rest) return rest;
      for (var j = i + 1; j < lines.length && j <= i + 2; j++) {
        var v = lines[j].trim();
        if (!v) continue;
        if (/^[^\s\t:]{1,10}\s*[\t:：]/.test(v)) break; // 다음 줄이 다른 항목이면 값이 없는 것
        return v;
      }
    }
  }
  return '';
}

// 아임웹 결제 완료 메일 → { no, name, orderedAt, total, method, items: [{ name, qty }] }. 논문AI 상품이 없으면 items가 빈 배열
function parseImwebPaid_(subject, text) {
  var lines = imwebLines_(text);
  var sm = /\[(\d{8,20})\]\s*주문/.exec(String(subject || ''));
  var no = sm ? sm[1] : ((imwebField_(lines, ['주문번호']).match(/\d{8,20}/) || [''])[0]);
  var name = clean_(imwebField_(lines, ['고객명', '주문자명', '주문자', '구매자']).replace(/\s*님$/, ''), 40);
  var orderedAt = parseMailDate_(imwebField_(lines, ['주문일자', '주문일시', '결제일시', '결제일자']));
  var total = moneyOf_(imwebField_(lines, ['총 결제금액', '총결제금액', '최종 결제금액', '총 결제 금액', '결제금액', '결제']));
  var method = clean_(imwebField_(lines, ['결제수단', '결제 수단', '결제방법']), 30);
  var start = -1, end = lines.length;
  for (var i = 0; i < lines.length; i++) {
    var t = lines[i].trim();
    if (start < 0 && /^상품\s*정보/.test(t)) start = i + 1;
    else if (start >= 0 && /^결제\s*정보/.test(t)) { end = i; break; }
  }
  if (start < 0) start = 0;
  var items = [];
  for (var k = start; k < end; k++) {
    var line = lines[k].trim();
    var im = IMWEB_ITEM_RE.exec(line);
    if (im) {
      var nm = im[1].replace(/\s+/g, ' ');
      var q0 = /\s*[(（]\s*(\d{1,3})\s*개\s*[)）]\s*$/.exec(nm) || /\s+[x×]\s*(\d{1,3})\s*$/i.exec(nm);
      if (q0) nm = nm.slice(0, q0.index).trim();
      items.push({ name: nm, qty: q0 ? Math.max(1, Number(q0[1])) : 1, seen: !!q0 });
      continue;
    }
    var cur = items[items.length - 1];
    if (!cur || cur.seen) continue;
    var q = /수량\s*[:：\t ]*\s*(\d{1,3})/.exec(line) || /^(?:[x×]\s*)?(\d{1,3})\s*개$/i.exec(line) || /^[x×]\s*(\d{1,3})$/i.exec(line);
    if (q) { cur.qty = Math.max(1, Number(q[1])); cur.seen = true; }
  }
  return { no: no, name: name, orderedAt: orderedAt, total: total, method: method, items: items.map(function (x) { return { name: x.name, qty: x.qty }; }) };
}

// 아임웹 상품명 → 가격표 코드(상품명은 '[논문AI] ' + 가격표 상품명). 추가 수정은 이름이 조금 달라도 알아본다
function imwebCode_(name, cat) {
  var n = String(name || '').replace(/\s+/g, '');
  if (/추가수정|수정·?첨삭|첨삭·?수정/.test(n)) return 'A-REVISION'; // 수정·첨삭(2026-12-04): 따로 산 결제는 전달한 주문의 추가 수정으로
  var items = (cat && cat.items) || [];
  for (var i = 0; i < items.length; i++) if (String(items[i].name || '').replace(/\s+/g, '') === n) return items[i].code;
  if (/추가분량/.test(n)) return 'X';
  if (/맞춤견적결제|주문결제|추가결제/.test(n)) return 'AMOUNT';
  return '';
}

function imwebSeenMap_() {
  try { return JSON.parse(prop_('IMWEB_SEEN') || '{}') || {}; } catch (e) { return {}; }
}
function imwebSeen_(no) {
  if (!no) return false;
  if (imwebSeenMap_()[no]) return true;
  var tag = IMWEB_TAG + no;
  return rows_('payments').some(function (r) { return String(r[8] || '').indexOf(tag) >= 0; });
}
function imwebMarkSeen_(no) {
  if (!no) return;
  var seen = imwebSeenMap_();
  var nowMs = now_().getTime();
  seen[no] = nowMs;
  for (var k in seen) if (nowMs - Number(seen[k] || 0) > IMWEB_SEEN_DAYS * 86400000) delete seen[k];
  props_().setProperty('IMWEB_SEEN', JSON.stringify(seen));
}

function imwebOpenPays_(o) {
  return paymentsFor_(o.orderNo).filter(function (p) { return p.status === 'requested' || p.status === 'claimed'; });
}

// 메일 한 통(45_mailin이 넘김) → 'skip'(논문AI 결제 아님) | 'dup' | 'paid' | 'added' | 'unmatched'
function imwebPaidMail_(m, ctx) {
  try { if (m.isInTrash() || m.getThread().isInSpam()) return 'skip'; } catch (e) { }
  var info = parseImwebPaid_(m.getSubject(), m.getPlainBody());
  return applyImwebPaid_(info, ctx, m.getDate()).r;
}

function applyImwebPaid_(info, ctx, mailAt) {
  if (!info || !info.items || !info.items.length) return { r: 'skip' };
  if (info.no && imwebSeen_(info.no)) return { r: 'dup' };
  var at = info.orderedAt || mailAt || now_();
  var cat = catalog_();
  var codes = info.items.map(function (it) { return imwebCode_(it.name, cat); });
  var nm = normName_(info.name);
  var orders = [];
  for (var k in ctx.byNo) orders.push(ctx.byNo[k]);
  // 아임웹 주문보다 먼저 만든 주문만(시계 차이 30분 여유)
  var madeBefore = function (o) { var c = toDate_(o.createdAt); return !c || c.getTime() <= at.getTime() + 1800000; };
  var named = orders.filter(function (o) { return nm && normName_(o.name) === nm && o.status !== 'cancelled' && madeBefore(o); });
  var res;
  // 1) 고객명과 금액이 같은 결제 대기·확인 필요 결제
  var hits = [];
  named.forEach(function (o) { imwebOpenPays_(o).forEach(function (p) { if (p.amount === info.total) hits.push({ o: o, p: p }); }); });
  if (hits.length > 1) {
    var claimed = hits.filter(function (h) { return h.p.status === 'claimed'; });
    if (claimed.length === 1) hits = claimed;
  }
  // 같은 이름·금액의 결제가 여럿이면 결제한 상품으로 고른다(수정·첨삭과 PPT를 함께 맡긴 경우 등)
  if (hits.length > 1) {
    var sameItem = hits.filter(function (h) { return imwebItemFits_(h.o, info, codes); });
    if (sameItem.length === 1) hits = sameItem;
  }
  // 2) 이름이 달라도 결제 완료 화면 알림으로 '확인 필요'가 된 최근 3일 주문의 같은 금액 결제가 하나뿐이면
  if (!hits.length) {
    orders.forEach(function (o) {
      var c = toDate_(o.createdAt);
      if (o.status === 'cancelled' || !madeBefore(o) || (c && at.getTime() - c.getTime() > 3 * 86400000)) return;
      imwebOpenPays_(o).forEach(function (p) { if (p.status === 'claimed' && p.amount === info.total) hits.push({ o: o, p: p, byClaim: true }); });
    });
    if (hits.length > 1) return imwebUnmatched_(info, '이름이 다른 결제인데 같은 금액으로 결제 확인을 기다리는 주문이 여럿이라 고르지 않았어요.', hits.map(function (h) { return h.o; }));
  }
  if (hits.length === 1) res = imwebConfirm_(hits[0].o, hits[0].p, info, codes, at, hits[0].byClaim);
  else if (hits.length > 1) return imwebUnmatched_(info, '같은 고객명으로 같은 금액의 결제를 기다리는 주문이 여럿이라 고르지 않았어요.', hits.map(function (h) { return h.o; }));
  else if (codes.length && codes.every(function (c) { return IMWEB_ADDONS.indexOf(c) >= 0; }) && named.length) {
    // 3) 요청된 결제 없이 추가 상품만 산 결제
    res = imwebAddExtra_(imwebAddonTarget_(named, codes), info, codes, at, cat);
  } else {
    var why = !nm ? '메일에서 고객명을 읽지 못했어요.'
      : !named.length ? '같은 고객명의 논문AI 주문이 없어요. 주문서 없이 결제했거나 다른 이름으로 주문했을 수 있어요.'
        : '같은 고객명의 주문은 있지만 금액이 같은 결제 요청이 없어요(' + won(info.total) + ').';
    return imwebUnmatched_(info, why, named);
  }
  imwebMarkSeen_(info.no);
  return res;
}

// 결제한 아임웹 상품이 이 주문의 상품인지: 상품명이 같거나(공백 무시) 같은 상품으로 결제하는 코드(아임웹 상품을 함께 쓰는 짝)
var IMWEB_SAME = { 'A-PPT': 'P-PPT', 'A-REVISION': 'P-FIX' };
function imwebItemFits_(o, info, codes) {
  var q = orderData_(o).quote || {};
  var own = [o.productName].concat((q.lines || []).map(function (l) { return l.name; })).map(function (n) { return String(n || '').replace(/\s+/g, ''); });
  return info.items.some(function (it, i) {
    var c = codes[i];
    return own.indexOf(String(it.name || '').replace(/\s+/g, '')) >= 0 || (c && (c === q.mainCode || IMWEB_SAME[c] === q.mainCode));
  });
}

// 결제를 받음으로: 관리자 '받음 확인'과 같은 순서(작업 시작 또는 결제 확인 메일)
function imwebConfirm_(o0, p0, info, codes, at, byClaim) {
  var o = findOrder_(o0.orderNo) || o0;
  var p = paymentsFor_(o.orderNo).filter(function (x) { return x.id === p0.id; })[0] || p0;
  var wasStarted = IMWEB_STARTED.indexOf(o.status) >= 0;
  if (!p.ref && info.name) p.ref = info.name;
  var revs = 0;
  // 추가 결제로 산 추가 수정은 수정 횟수 줄로 더한다(금액은 이미 요청한 추가 결제라 0원 줄. 본 결제의 추가 수정은 처음부터 금액 줄에 있음)
  if (p.kind !== 'main') {
    info.items.forEach(function (it, i) { if (codes[i] === 'A-REVISION') revs += it.qty || 1; });
    if (revs) imwebAddLines_(o, [{ code: 'A-REVISION', name: '추가 수정 ' + revs + '회', qty: revs, unitPrice: 0, amount: 0, note: IMWEB_TAG + info.no + '(추가 결제로 받음)' }], 0);
  }
  var memo = '아임웹 결제 완료 메일로 자동 확인(' + IMWEB_TAG + (info.no || '번호 없음') + (info.method ? ', ' + info.method : '') + (byClaim && info.name ? ', 결제자 ' + info.name : '') + ')';
  confirmPayment_(o, p, 'skkc', memo, at, '아임웹 결제 완료 메일로 자동 확인' + (info.method ? ' · ' + info.method : '') + (byClaim ? ' · 결제자 ' + info.name + '(주문 고객명과 다름)' : ''));
  var fresh = findOrder_(o.orderNo);
  if (wasStarted && fresh && fresh.payStatus === 'paid') mailCustomer_(fresh, 'paid', revs ? { revisions: revs } : {});
  log_('imweb', (info.no || '-') + ' → ' + o.orderNo + ' ' + won(p.amount) + ' 자동 확인');
  return { r: 'paid', orderNo: o.orderNo };
}

// 추가 상품을 붙일 주문: 추가 수정은 가장 최근에 전달한 주문, 나머지는 진행 중인 가장 최근 주문(없으면 가장 최근 주문)
function imwebAddonTarget_(named, codes) {
  var t = function (d) { d = toDate_(d); return d ? d.getTime() : 0; };
  var list = named.slice();
  if (codes.every(function (c) { return c === 'A-REVISION'; })) {
    var done = list.filter(function (o) { return o.deliveredAt || ['delivered', 'revision', 'completed'].indexOf(o.status) >= 0; });
    if (done.length) list = done;
    list.sort(function (a, b) { return (t(b.deliveredAt) - t(a.deliveredAt)) || (t(b.createdAt) - t(a.createdAt)); });
    return list[0];
  }
  var open = list.filter(function (o) { return ['completed', 'cancelled', 'draft'].indexOf(o.status) < 0; });
  if (open.length) list = open;
  list.sort(function (a, b) { return t(b.createdAt) - t(a.createdAt); });
  return list[0];
}

// 요청된 결제 없이 산 추가 상품: 받은 추가 결제 한 건 + 금액 줄(주문 금액도 그만큼 늘림)
function imwebAddExtra_(o0, info, codes, at, cat) {
  var o = findOrder_(o0.orderNo) || o0;
  var wasStarted = IMWEB_STARTED.indexOf(o.status) >= 0;
  var lines = [], sum = 0, revs = 0;
  info.items.forEach(function (it, i) {
    var item = findItem(cat, codes[i]) || { code: codes[i], name: it.name, price: 0 };
    var qty = it.qty || 1;
    lines.push({ code: item.code, name: item.code === 'A-REVISION' ? '추가 수정 ' + qty + '회' : item.name, qty: qty, unitPrice: Number(item.price) || 0, amount: (Number(item.price) || 0) * qty, note: IMWEB_TAG + info.no });
    sum += (Number(item.price) || 0) * qty;
  });
  if (sum !== info.total) {
    // 가격표 금액과 실제 결제 금액이 다르면(할인, 가격 변경 전 결제 등) 실제 금액을 기준으로: 상품이 하나면 그 줄을, 여럿이면 차액 줄을 더한다
    if (lines.length === 1) {
      var only = lines[0];
      if (only.code === 'A-REVISION' && only.unitPrice > 0 && info.total % only.unitPrice === 0 && info.total / only.unitPrice > only.qty) {
        only.qty = info.total / only.unitPrice;
        only.name = '추가 수정 ' + only.qty + '회';
      }
      only.amount = info.total;
      only.unitPrice = Math.round(info.total / only.qty);
    } else {
      lines.push({ code: 'ADJUST', name: '아임웹 결제 금액 차이', qty: 1, unitPrice: info.total - sum, amount: info.total - sum, note: IMWEB_TAG + info.no });
    }
  }
  lines.forEach(function (l) { if (l.code === 'A-REVISION') revs += l.qty; });
  imwebAddLines_(o, lines, info.total);
  var what = lines.filter(function (l) { return l.code !== 'ADJUST'; }).map(function (l) { return l.code === 'A-REVISION' ? l.name : l.name + (l.qty > 1 ? ' ×' + l.qty : ''); }).join(', ');
  var id = addPayment_({ orderNo: o.orderNo, kind: 'extra', amount: info.total, status: 'requested', ref: info.name, memo: '추가 상품 결제: ' + what });
  var p = paymentsFor_(o.orderNo).filter(function (x) { return x.id === id; })[0];
  confirmPayment_(o, p, 'skkc', '아임웹 결제 완료 메일로 자동 확인(' + IMWEB_TAG + (info.no || '번호 없음') + (info.method ? ', ' + info.method : '') + ')', at, '추가 상품 결제: ' + what + ' · 아임웹 결제 완료 메일로 자동 확인');
  if (revs) addHistory_(o.orderNo, '', '추가 수정 ' + revs + '회가 더해졌습니다. 주문 페이지의 수정 요청 칸에 고칠 부분을 적어 주세요.', 'system');
  else addHistory_(o.orderNo, '', '추가 상품이 결제되었습니다: ' + what, 'system');
  var fresh = findOrder_(o.orderNo);
  if (wasStarted && fresh && fresh.payStatus === 'paid') mailCustomer_(fresh, 'paid', revs ? { revisions: revs } : { added: what });
  log_('imweb', (info.no || '-') + ' → ' + o.orderNo + ' 추가 상품 ' + won(info.total));
  return { r: 'added', orderNo: o.orderNo };
}

// 주문 금액 줄을 더한다. add: 주문 금액(받기로 한 금액)에 더할 금액
function imwebAddLines_(o, lines, add) {
  var data = orderData_(o);
  var q = data.quote || {};
  q.lines = (q.lines || []).concat(lines);
  if (add) {
    q.total = (Number(q.total) || Number(o.amount) || 0) + add;
    o.amount = (Number(o.amount) || 0) + add;
  }
  data.quote = q;
  setOrderData_(o, data);
  saveOrder_(o);
}

// 자동으로 연결하지 못한 아임웹 결제: 아무것도 바꾸지 않고 운영자에게 한 통
function imwebUnmatched_(info, why, cands) {
  cands = cands || [];
  var rows = [['결제 금액', '<b>' + won(info.total) + '</b>'], ['결제 상품', info.items.map(function (i) { return escHtml_(i.name) + (i.qty > 1 ? ' ×' + i.qty : ''); }).join('<br>')],
    ['고객명', escHtml_(info.name || '-')], ['아임웹 주문번호', escHtml_(info.no || '-')], ['주문일자', info.orderedAt ? escHtml_(Utilities.formatDate(info.orderedAt, TZ, 'yyyy-MM-dd HH:mm')) : '-'], ['결제 수단', escHtml_(info.method || '-')]];
  if (cands.length) rows.push(['살펴볼 주문', cands.slice(0, 5).map(function (o) { return escHtml_(o.orderNo + ' · ' + (o.name || '') + ' · ' + String(o.productName || '').slice(0, 30)); }).join('<br>')]);
  var html = mailLayout_('아임웹 결제, 주문 연결 확인 필요', '<p>' + escHtml_(why) + '</p><p>아임웹 주문 내역과 관리자 화면을 확인한 뒤, 맞는 주문에서 결제 확인을 눌러 주세요. 확인하면 고객 안내 메일은 평소처럼 나가요.</p>', {
    card: rows,
    button: cands.length === 1 ? { label: '관리자 화면에서 보기', url: adminLink_(cands[0]) } : { label: '관리자 화면 열기', url: siteUrl_() + '/admin/' },
  });
  try { sendMail_(operatorEmails_().join(','), '[논문AI] 아임웹 결제 확인 필요 · ' + won(info.total) + ' · ' + (info.name || '결제자'), html, true, ''); } catch (e) { log_('imweb_notify', e.message); }
  pushNtfy_('논문AI 아임웹 결제 확인 필요', won(info.total) + ' · ' + (info.name || '') + ' · 주문 연결 확인 필요', cands.length === 1 ? adminLink_(cands[0]) : siteUrl_() + '/admin/');
  log_('imweb', (info.no || '-') + ' 연결 못 함 ' + won(info.total));
  imwebMarkSeen_(info.no);
  return { r: 'unmatched' };
}

// 편집기에서 실행: 지난 며칠의 아임웹 결제 완료 메일을 다시 읽어 아직 처리하지 않은 결제를 확인한다(이미 처리한 번호는 건너뜀)
function imwebBackfill(days) {
  days = Math.max(1, Math.min(60, Number(days) || 7));
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { busy: true };
  try {
    var ctx = mailInContext_();
    var ids = {}, msgs = [];
    var collect = function (q) {
      GmailApp.search(q, 0, 300).forEach(function (t) {
        t.getMessages().forEach(function (m) {
          var id = m.getId();
          if (ids[id]) return;
          ids[id] = true;
          if (IMWEB_PAID_RE.test(String(m.getSubject() || ''))) msgs.push(m);
        });
      });
    };
    collect('subject:결제가 newer_than:' + days + 'd');
    if (!msgs.length) collect('newer_than:' + days + 'd');
    msgs.sort(function (a, b) { return a.getDate().getTime() - b.getDate().getTime(); });
    var res = { checked: 0, paid: 0, added: 0, unmatched: 0, dup: 0, skip: 0 };
    msgs.forEach(function (m) {
      var from = emailsIn_(m.getFrom())[0] || '';
      if (!ctx.ops[from] && !IMWEB_FROM_RE.test(from)) return;
      res.checked++;
      try { var r = imwebPaidMail_(m, ctx); res[r] = (res[r] || 0) + 1; } catch (e) { log_('imweb_error', String(e.message || e).slice(0, 300)); }
    });
    log_('imweb', '지난 ' + days + '일 다시 읽기 ' + JSON.stringify(res));
    return res;
  } finally { lock.releaseLock(); }
}
