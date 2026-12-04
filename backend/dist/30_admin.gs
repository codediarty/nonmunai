/**
 * 30_admin: 관리자 API
 */

function requireAdmin_(req) {
  if (!verifyAdminToken_(req.adminToken)) throw appError_('admin_required', '관리자 로그인이 필요합니다.');
}

function api_adminLogin(req) {
  rateLimit_('adminlogin', 8, 900);
  var stored = prop_('ADMIN_HASH') || '';
  var parts = stored.split('$');
  if (parts.length !== 2) throw appError_('not_setup', '관리자 비밀번호가 설정되지 않았습니다.');
  if (!safeEq_(parts[1], hashPassword_(String(req.password || ''), parts[0]))) {
    log_('admin_login_fail', '');
    throw appError_('login_failed', '비밀번호가 맞지 않습니다.');
  }
  rateReset_('adminlogin');
  return { adminToken: makeAdminToken_(), expiresIn: 12 * 3600 };
}

function api_adminChangePassword(req) {
  requireAdmin_(req);
  var stored = (prop_('ADMIN_HASH') || '').split('$');
  if (!safeEq_(stored[1], hashPassword_(String(req.current || ''), stored[0]))) throw appError_('login_failed', '현재 비밀번호가 맞지 않습니다.');
  var next = String(req.next || '');
  // 8자 이상(2026-12-01 운영자 요청, 숫자 8자리도 됨). 로그인은 15분에 8번까지만 시도할 수 있다
  if (next.length < 8) throw appError_('invalid', '새 비밀번호는 8자 이상으로 정해 주세요.');
  if (next.length > 100) throw appError_('invalid', '새 비밀번호가 너무 깁니다.');
  var salt = randomString_(12);
  props_().setProperty('ADMIN_HASH', salt + '$' + hashPassword_(next, salt));
  props_().setProperty('ADMIN_VERSION', String(Number(prop_('ADMIN_VERSION') || 1) + 1));
  log_('admin_password', 'changed');
  return { changed: true, adminToken: makeAdminToken_() };
}

/* 로그인 화면에서 비밀번호 새로 정하기(2026-12-01 운영자 요청): 운영자 메일로 받은 6자리 확인 코드를 넣고 8자 이상으로 정한다.
   코드는 15분 동안 한 개만 살아 있고 5번 틀리면 무효. 코드 요청은 한 시간에 3번까지. 바꾸면 다른 기기의 로그인은 풀리고 운영자에게 알림 메일이 간다 */
var PW_RESET_KEY = 'pwreset';
function api_adminResetRequest(req) {
  var to = operatorEmails_();
  if (!to.length) throw appError_('not_setup', '운영자 메일 주소가 설정되지 않았습니다.');
  rateLimit_('pwreset_req', 3, 3600);
  var code = randomString_(6, '0123456789');
  var salt = randomString_(10);
  CacheService.getScriptCache().put(PW_RESET_KEY, JSON.stringify({ s: salt, h: sha256Hex_('reset|' + salt + '|' + code), n: 0, e: now_().getTime() + 15 * 60000 }), 900);
  var html = mailLayout_('관리자 비밀번호 확인 코드', '<p>관리자 로그인 화면에서 비밀번호를 새로 정하려고 확인 코드를 요청했습니다. 아래 코드를 15분 안에 입력해 주세요.</p><p style="color:#6B7487;font-size:13px">직접 요청하지 않았다면 이 메일은 무시하셔도 됩니다. 코드를 입력하지 않으면 비밀번호는 바뀌지 않습니다.</p>', {
    card: [['확인 코드', '<span style="font-family:monospace;font-size:24px;letter-spacing:6px">' + code + '</span>']],
  });
  // 메일 한도를 다 썼거나 보내지 못하면 코드를 지우고 이유를 알린다(대기열에 넣지 않음: 15분 안에 써야 하는 코드)
  var quota = safeQuota_();
  try {
    if (quota !== null && quota < to.length) throw new Error('quota');
    MailApp.sendEmail({ to: to.join(','), subject: '[논문AI] 관리자 비밀번호 확인 코드 ' + code, htmlBody: html, body: htmlToText_(html), name: setting_('siteName') || '논문AI' });
  } catch (e) {
    CacheService.getScriptCache().remove(PW_RESET_KEY);
    log_('admin_password', 'reset code mail failed ' + e.message);
    throw appError_('mail_failed', '확인 코드 메일을 보내지 못했습니다. 오늘 메일 보내기 한도를 다 썼을 수 있어요. 내일 다시 받거나 Apps Script에서 resetAdminPassword를 실행해 주세요.');
  }
  log_('admin_password', 'reset code mailed');
  return { sent: true, to: to.map(maskEmail_), minutes: 15 };
}

function api_adminResetPassword(req) {
  rateLimit_('pwreset_try', 10, 900);
  var next = String(req.next || '');
  if (next.length < 8) throw appError_('invalid', '새 비밀번호는 8자 이상으로 정해 주세요.');
  if (next.length > 100) throw appError_('invalid', '새 비밀번호가 너무 깁니다.');
  var cache = CacheService.getScriptCache();
  var st = null;
  try { st = JSON.parse(cache.get(PW_RESET_KEY) || 'null'); } catch (e) { st = null; }
  if (!st || !st.e || st.e < now_().getTime()) { cache.remove(PW_RESET_KEY); throw appError_('code_expired', '확인 코드가 없거나 시간이 지났습니다. 코드를 다시 받아 주세요.'); }
  var code = String(req.code || '').replace(/\D/g, '');
  if (!safeEq_(st.h, sha256Hex_('reset|' + st.s + '|' + code))) {
    st.n = Number(st.n || 0) + 1;
    if (st.n >= 5) { cache.remove(PW_RESET_KEY); log_('admin_password', 'reset code locked'); throw appError_('code_expired', '확인 코드를 5번 틀려 더는 쓸 수 없습니다. 코드를 다시 받아 주세요.'); }
    cache.put(PW_RESET_KEY, JSON.stringify(st), Math.max(1, Math.ceil((st.e - now_().getTime()) / 1000)));
    throw appError_('code_wrong', '확인 코드가 맞지 않습니다. (' + (5 - st.n) + '번 더 입력할 수 있어요)');
  }
  cache.remove(PW_RESET_KEY);
  var salt = randomString_(12);
  props_().setProperty('ADMIN_HASH', salt + '$' + hashPassword_(next, salt));
  props_().setProperty('ADMIN_VERSION', String(Number(prop_('ADMIN_VERSION') || 1) + 1));
  rateReset_('adminlogin');
  log_('admin_password', 'reset by code');
  var html = mailLayout_('관리자 비밀번호가 바뀌었습니다', '<p>확인 코드로 관리자 비밀번호를 새로 정했습니다. 다른 기기에서 열어 둔 관리자 화면은 다시 로그인해야 합니다.</p><p style="color:#6B7487;font-size:13px">직접 바꾸지 않았다면 바로 로그인 화면에서 확인 코드를 다시 받아 비밀번호를 바꿔 주세요.</p>', { card: [['바꾼 시각', escHtml_(Utilities.formatDate(now_(), TZ, 'yyyy-MM-dd HH:mm'))]] });
  sendMail_(operatorEmails_().join(','), '[논문AI] 관리자 비밀번호가 바뀌었습니다', html, true);
  return { changed: true, adminToken: makeAdminToken_(), expiresIn: 12 * 3600 };
}

// pays: 이 주문의 결제 기록(있으면 시트를 다시 읽지 않음). 받은 금액은 주문 시트가 아니라 결제 장부로 계산한다
function adminRow_(o, pays) {
  var data = orderData_(o);
  var t = payTotals_(Array.isArray(pays) ? pays : paymentsFor_(o.orderNo));
  return {
    orderNo: o.orderNo, status: o.status, statusLabel: STATUS[o.status] || o.status, service: o.service, serviceLabel: SERVICE_LABEL[o.service],
    productName: o.productName, summary: o.summary, amount: o.amount, paidAmount: t.paid, payStatus: o.payStatus, due: t.due, claimed: t.claimed,
    balance: Math.max(0, (o.amount || 0) - t.paid), over: Math.max(0, t.paid - (o.amount || 0)), lastPaidAt: iso_(t.lastAt),
    name: o.name, email: o.email, phone: o.phone, createdAt: iso_(o.createdAt), paidAt: iso_(o.paidAt), eta: o.eta ? ymd_(o.eta) : '',
    deliveredAt: iso_(o.deliveredAt), priority: o.priority, quoteRequired: o.quoteRequired, title: (data.design || {}).title || (data.input && data.input.common ? data.input.common.title : '') || '',
    deleted: !!o.deletedState, workStarted: !!data.workStartedAt,
  };
}

// 결제 단계를 지난 주문(작업 중·전달·완료). 이 주문에 남은 결제 요청은 '받을 돈'이다
var PAST_PAY_STATUSES = ['payment_review', 'received', 'checking', 'preparing', 'in_progress', 'needs_materials', 'review', 'revision', 'delivered', 'completed'];

// 장부를 다시 봐야 하는 주문(2026-12-01): 대시보드 '장부 확인'과 결제 장부에 표시
function ledgerIssue_(o, t) {
  var amount = o.amount || 0;
  if (o.status === 'draft') return null;
  if (o.status === 'cancelled') return t.paid > 0 ? { kind: 'refund', text: '취소된 주문인데 받은 돈 ' + won(t.paid) + '이 장부에 있어요. 환불했으면 장부를 고쳐 주세요.' } : null;
  var past = PAST_PAY_STATUSES.indexOf(o.status) >= 0 && o.status !== 'payment_review';
  if (past && t.paid === 0 && t.claimed === 0) return { kind: 'nopay', text: '작업을 시작한 주문인데 받은 돈이 기록돼 있지 않아요.' };
  if (amount > 0 && t.paid > amount) return { kind: 'over', text: '주문 금액보다 ' + won(t.paid - amount) + ' 더 받은 것으로 기록돼 있어요.' };
  if (t.paid > 0 && t.paid < amount && t.due + t.claimed === 0) return { kind: 'short', text: '주문 금액보다 ' + won(amount - t.paid) + ' 덜 받았는데 남은 결제 요청이 없어요.' };
  if ((o.paidAmount || 0) !== t.paid) return { kind: 'drift', text: '주문에 적힌 결제 금액(' + won(o.paidAmount || 0) + ')이 장부(' + won(t.paid) + ')와 달라요.' };
  return null;
}

function monthKeyOf_(d) { return d ? Utilities.formatDate(d, TZ, 'yyyy-MM') : ''; }
function prevMonthKey_(key) {
  var y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7));
  return m === 1 ? (y - 1) + '-12' : y + '-' + ('0' + (m - 1)).slice(-2);
}
function allPayments_() {
  return rows_('payments').map(function (r, i) { return paymentFromRow_(r, i + 2); }).filter(function (p) { return p.id && p.orderNo && p.orderNo !== 'undefined'; });
}

// 오늘의 작업(2026-12-01 다시 만듦): 지금 할 일(결제 확인·오늘 전달·예정일 지남·견적·메시지·장부 확인)과
// 돈(이번 달·지난달 받은 돈, 확인 기다리는 돈, 작업 중 주문의 받을 돈, 결제 전 주문의 결제 대기)을 장부 기준으로 모은다
function api_adminDashboard(req) {
  requireAdmin_(req);
  var orders = allOrders_();
  var now = now_();
  var today = ymd_(now);
  var monthKey = monthKeyOf_(now);
  var prevKey = prevMonthKey_(monthKey);
  var c = { quote: 0, payment: 0, materials: 0, working: 0, review: 0, revision: 0, overdue: 0, dueToday: 0, unpaid: 0, delivered30: 0, drafts: 0, issues: 0 };
  var queue = [], claims = [], quotes = [], recent = [], waiting = [], due = [], issues = [];
  var money = { month: { key: monthKey, sum: 0, count: 0 }, prev: { key: prevKey, sum: 0, count: 0 }, claimed: 0, receivable: 0, waiting: 0 };
  var pays = allPayments_();
  var byOrder = {};
  pays.forEach(function (p) {
    (byOrder[p.orderNo] = byOrder[p.orderNo] || []).push(p);
    if (p.status !== 'confirmed') return;
    var k = monthKeyOf_(p.confirmedAt || p.at);
    if (k === monthKey) { money.month.sum += p.amount; money.month.count++; }
    if (k === prevKey) { money.prev.sum += p.amount; money.prev.count++; }
  });
  var orderMap = {};
  orders.forEach(function (o) {
    orderMap[o.orderNo] = o;
    if (o.status === 'draft') { c.drafts++; return; }
    var ps = byOrder[o.orderNo] || [];
    var t = payTotals_(ps);
    var row = null;
    var getRow = function () { return row || (row = adminRow_(o, ps)); };
    if (o.status === 'quote_requested') { c.quote++; quotes.push(getRow()); }
    if (o.status === 'pending_payment') { c.unpaid++; waiting.push(getRow()); money.waiting += t.due; }
    // 자료 보완을 기다리는 주문도 작업할 주문에 둔다(받은 파일을 내려받아 미리 볼 수 있게, 2026-12-01)
    if (o.status === 'needs_materials') { c.materials++; queue.push(getRow()); }
    if (['received', 'checking', 'preparing', 'in_progress'].indexOf(o.status) >= 0) { c.working++; queue.push(getRow()); }
    if (o.status === 'review') { c.review++; queue.push(getRow()); }
    if (o.status === 'revision') { c.revision++; queue.push(getRow()); }
    if (DUE_STATUSES.indexOf(o.status) >= 0 && o.eta) {
      var e = ymd_(o.eta);
      if (e < today) { c.overdue++; due.push(getRow()); } else if (e === today) { c.dueToday++; due.push(getRow()); }
    }
    if (o.status === 'delivered' && o.deliveredAt && daysBetween_(o.deliveredAt, now) <= 30) c.delivered30++;
    if (o.status !== 'cancelled') money.claimed += t.claimed;
    if (PAST_PAY_STATUSES.indexOf(o.status) >= 0) money.receivable += t.due;
    var issue = ledgerIssue_(o, t);
    if (issue) { var v = getRow(); v.issue = issue; issues.push(v); }
  });
  pays.forEach(function (p) {
    if (p.status !== 'claimed') return;
    var o = orderMap[p.orderNo];
    if (!o || o.status === 'cancelled') return;
    var v = adminRow_(o, byOrder[p.orderNo]);
    v.paymentId = p.id; v.claimAmount = p.amount; v.claimMethod = p.method; v.claimRef = p.ref; v.claimAt = iso_(p.at); v.claimKind = p.kind; v.claimMemo = p.memo;
    claims.push(v);
  });
  c.payment = claims.length;
  c.issues = issues.length;
  queue.sort(function (a, b) { return (a.priority === b.priority ? 0 : a.priority ? -1 : 1) || String(a.eta || '9').localeCompare(String(b.eta || '9')); });
  // 작업할 주문(2026-12-01 운영자 요청): 대시보드에서 의뢰인 파일 받기, 요청 사항 확인, 결과물 올리기를 한 번에 하도록
  // 주문마다 고객이 올린 파일, 주문서 입력, 답하지 않은 고객 메시지를 붙인다(파일·메시지 시트는 한 번만 읽음)
  var filesBy = {}, msgsBy = {};
  rows_('files').forEach(function (r, i) {
    var f = fileFromRow_(r, i + 2);
    if (f.state === 'active') (filesBy[f.orderNo] = filesBy[f.orderNo] || []).push(f);
  });
  rows_('messages').forEach(function (r) {
    if (String(r[2]) !== 'customer' || String(r[5]) === 'Y') return;
    (msgsBy[String(r[0])] = msgsBy[String(r[0])] || []).push({ at: iso_(r[1]), type: String(r[3]), text: String(r[4]).slice(0, 800) });
  });
  queue.forEach(function (v) {
    var o = orderMap[v.orderNo];
    var data = orderData_(o);
    var fs = filesBy[v.orderNo] || [];
    v.input = data.input || {};
    v.design = data.design ? { designLabel: data.design.designLabel || '', methodLabel: data.design.methodLabel || '' } : null;
    v.quote = { mainCode: (data.quote || {}).mainCode || '' };
    v.links = (data.links || []).filter(function (l) { return l && l.url; }).map(function (l) { return { slot: l.slot || '', url: String(l.url) }; });
    v.files = {
      customer: fs.filter(function (f) { return f.kind === 'customer'; }).map(function (f) { return { id: f.id, name: f.name, size: f.size, slot: f.slot, uploadedAt: iso_(f.uploadedAt) }; }),
      results: fs.filter(function (f) { return f.kind === 'result'; }).length,
    };
    v.msgs = (msgsBy[v.orderNo] || []).slice(-3);
    // 주문서 다음에 들어온 요청 전체(메시지·메일로 받은 요청·추가 자료·운영자 답장, 시간순). 시트는 이번 실행에서 한 번만 읽힌다
    v.thread = requestThread_(o, messagesFor_(v.orderNo), filesFor_(v.orderNo), historyFor_(v.orderNo)).map(function (t) { var x = {}; for (var k in t) x[k] = k === 'text' ? String(t[k]).slice(0, 4000) : t[k]; return x; });
  });
  due.sort(function (a, b) { return String(a.eta).localeCompare(String(b.eta)); });
  var unread = [];
  rows_('messages').forEach(function (r) { if (String(r[2]) === 'customer' && String(r[5]) !== 'Y') unread.push({ orderNo: String(r[0]), at: iso_(r[1]), type: String(r[3]), text: String(r[4]).slice(0, 200), name: (orderMap[String(r[0])] || {}).name || '' }); });
  recent = orders.filter(function (o) { return o.status !== 'draft'; }).slice(-12).reverse().map(function (o) { return adminRow_(o, byOrder[o.orderNo] || []); });
  return {
    counts: c, queue: queue, claims: claims, quotes: quotes, due: due, issues: issues, waiting: waiting.reverse(), unread: unread.slice(-30).reverse(), recent: recent,
    money: money, revenue: { month: money.month.sum, count: money.month.count, monthKey: monthKey }, mailQuota: safeQuota_(), today: today,
  };
}

// 결제 장부(2026-12-01): 결제 기록 한 줄씩(받음·확인 필요·결제 대기·취소)과 주문별 합계.
// month='yyyy-MM'이면 받은 결제는 받은 날, 나머지는 기록된 날이 그 달인 것만. 비우면 전체
function api_adminLedger(req) {
  requireAdmin_(req);
  var month = /^\d{4}-\d{2}$/.test(String(req.month || '')) ? String(req.month) : '';
  var orders = {};
  allOrders_().forEach(function (o) { orders[o.orderNo] = o; });
  var pays = allPayments_();
  var byOrder = {};
  pays.forEach(function (p) { (byOrder[p.orderNo] = byOrder[p.orderNo] || []).push(p); });
  var keyOf = function (p) { return monthKeyOf_(p.status === 'confirmed' ? (p.confirmedAt || p.at) : p.at); };
  var months = {};
  months[monthKeyOf_(now_())] = { key: monthKeyOf_(now_()), sum: 0, count: 0 };
  pays.forEach(function (p) {
    if (p.status !== 'confirmed') return;
    var k = keyOf(p);
    if (!k) return;
    months[k] = months[k] || { key: k, sum: 0, count: 0 };
    months[k].sum += p.amount;
    months[k].count++;
  });
  var picked = pays.filter(function (p) { return !month || keyOf(p) === month; });
  var totals = { received: 0, receivedCount: 0, claimed: 0, due: 0, cancelled: 0 };
  var entries = picked.map(function (p) {
    var o = orders[p.orderNo] || {};
    if (p.status === 'confirmed') { totals.received += p.amount; totals.receivedCount++; }
    else if (p.status === 'claimed') totals.claimed += p.amount;
    else if (p.status === 'requested' && o.status !== 'cancelled') totals.due += p.amount;
    else if (p.status === 'cancelled') totals.cancelled += p.amount;
    return {
      id: p.id, orderNo: p.orderNo, name: o.name || '', productName: o.productName || '', orderStatus: o.status || '', orderStatusLabel: STATUS[o.status] || o.status || '',
      kind: p.kind, amount: p.amount, method: p.method, status: p.status, ref: p.ref, memo: p.memo, at: iso_(p.at), confirmedAt: iso_(p.confirmedAt),
    };
  }).reverse();
  var seen = {};
  picked.forEach(function (p) { seen[p.orderNo] = true; });
  var list = Object.keys(seen).map(function (no) {
    var o = orders[no];
    if (!o) return null;
    var v = adminRow_(o, byOrder[no]);
    v.issue = ledgerIssue_(o, payTotals_(byOrder[no]));
    return v;
  }).filter(Boolean).sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  var all = 0;
  Object.keys(months).forEach(function (k) { all += months[k].sum; });
  return { month: month, entries: entries, orders: list, totals: totals, allReceived: all, months: Object.keys(months).sort().reverse().slice(0, 12).map(function (k) { return months[k]; }) };
}

function safeQuota_() { try { return MailApp.getRemainingDailyQuota(); } catch (e) { return null; } }

function api_adminListOrders(req) {
  requireAdmin_(req);
  var status = str_(req.status, 30);
  var q = str_(req.q, 60).toLowerCase();
  var list = allOrders_().filter(function (o) {
    if (status === 'active') { if (['draft', 'cancelled', 'completed', 'delivered'].indexOf(o.status) >= 0) return false; }
    else if (status === 'all') { if (o.status === 'draft' && !req.includeDrafts) return false; }
    else if (status && o.status !== status) return false;
    else if (!status && o.status === 'draft') return false;
    if (q) {
      var hay = (o.orderNo + ' ' + o.name + ' ' + o.email + ' ' + o.phone + ' ' + o.productName + ' ' + o.summary).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  list.reverse();
  var offset = Math.max(0, Number(req.offset || 0)), limit = Math.min(200, Math.max(1, Number(req.limit || 50)));
  // 결제 기록은 한 번만 읽어 주문별로 나눈다. map(adminRow_)로 넘기면 순번이 pays 자리에 들어가 두 번째 주문부터 오류가 났다(2026-12-01 고침)
  var byOrder = {};
  allPayments_().forEach(function (p) { (byOrder[p.orderNo] = byOrder[p.orderNo] || []).push(p); });
  return { total: list.length, orders: list.slice(offset, offset + limit).map(function (o) { return adminRow_(o, byOrder[o.orderNo] || []); }) };
}

function adminOrder_(req) {
  requireAdmin_(req);
  var o = findOrder_(req.orderNo);
  if (!o) throw appError_('not_found', '주문을 찾을 수 없습니다.');
  return o;
}

function api_adminGetOrder(req) {
  var o = adminOrder_(req);
  return { order: orderView_(o, { admin: true }) };
}

var ADMIN_STATUSES = ['quote_requested', 'pending_payment', 'payment_review', 'received', 'checking', 'needs_materials', 'preparing', 'in_progress', 'review', 'delivered', 'revision', 'completed', 'cancelled'];

// 전달 메일에 붙일 결과물(2026-12-01): 지난 전달 뒤에 올린 것(없으면 결과물 전부).
// 합계가 설정 mailAttachMB(기본 18MB)를 넘거나 Drive에서 못 읽으면 붙이지 않는다(메일의 내려받기 버튼으로 받음)
function deliveryAttachments_(o, prevCut) {
  var results = filesFor_(o.orderNo).filter(function (f) { return f.kind === 'result'; });
  var fresh = results.filter(function (f) { return !prevCut || !f.uploadedAt || Math.floor(f.uploadedAt.getTime() / 1000) * 1000 > prevCut; });
  var pick = fresh.length ? fresh : results;
  var out = { blobs: [], names: pick.map(function (f) { return f.name; }), total: 0, skipped: '' };
  pick.forEach(function (f) { out.total += f.size || 0; });
  if (!pick.length) return out;
  if (out.total > settingNum_('mailAttachMB', 18) * 1024 * 1024) { out.skipped = 'size'; return out; }
  try {
    out.blobs = pick.map(function (f) { return DriveApp.getFileById(f.id).getBlob().setName(f.name); });
  } catch (e) {
    out.blobs = []; out.skipped = 'drive';
    log_('mail_attach', o.orderNo + ' ' + e.message);
  }
  return out;
}

function api_adminUpdateStatus(req) {
  var o = adminOrder_(req);
  var status = str_(req.status, 30);
  if (ADMIN_STATUSES.indexOf(status) < 0) throw appError_('invalid', '알 수 없는 상태입니다.');
  var msg = str_(req.message, 1500);
  var prev = o.status;
  // 이번 전달 전에 고객에게 공개된 결과물이 있었고 새로 올린 파일이 있으면: 수정 요청 중이었으면 '수정한 결과물', 아니면 '추가 결과물'로 안내한다
  var prevCut = status === 'delivered' ? lastDeliveredAt_(o) : 0;
  var shown = function (f) { return f.uploadedAt && Math.floor(f.uploadedAt.getTime() / 1000) * 1000 <= prevCut; };
  var results0 = prevCut ? filesFor_(o.orderNo).filter(function (f) { return f.kind === 'result'; }) : [];
  var again = results0.some(shown) && results0.some(function (f) { return !shown(f); }) ? (prev === 'revision' ? 'revision' : 'more') : '';
  var mail = null;
  o.status = status;
  if (req.eta) { var d = toDate_(req.eta + 'T18:00:00+09:00'); if (d) o.eta = d; }
  // 결과물을 메일·메신저로 따로 보낸 주문(2026-12-01): 보낸 날을 적어 전달 완료로만 표시하고 고객 메일은 보내지 않을 수 있다
  if (status === 'delivered' && (!o.deliveredAt || req.date)) o.deliveredAt = payDate_(req.date) || o.deliveredAt || now_();
  // 작업 완료(2026-12-04 운영자 요청 '작업완료 버튼도 없네'): 결과물을 따로 보낸 주문도 끝낼 수 있게. 전달한 날이 없으면 오늘을 전달일로(수정 요청 기간 계산)
  if (status === 'completed' && !o.deliveredAt) o.deliveredAt = payDate_(req.date) || now_();
  saveOrder_(o);
  addHistory_(o.orderNo, status, msg || defaultStatusMessage_(status, o), 'admin', str_(req.internal, 1500));
  if (status === 'completed') markMessagesDone_(o.orderNo);
  if (status === 'delivered') {
    markMessagesDone_(o.orderNo);
    if (req.notify !== false) {
      // 결과물을 메일에 첨부해 보낸다(2026-12-01 운영자 요청). attach:false면 내려받기 버튼만
      var att = req.attach === false ? null : deliveryAttachments_(o, prevCut);
      var sent = mailCustomer_(o, 'delivered', { attach: att, again: again, message: msg });
      mail = { to: o.email ? maskEmail_(o.email) : '', sent: sent === true || sent === 'plain', queued: sent === false, attached: sent === true && att && att.blobs.length ? att.names : [], skipped: att ? (att.skipped || (sent === 'plain' ? 'mail' : '')) : 'off' };
      addHistory_(o.orderNo, '', '', 'admin', '전달 메일: ' + (mail.attached.length ? '파일 ' + mail.attached.length + '개 첨부' : mail.queued ? '메일 한도로 대기(첨부 없이 나중에 보냄)' : '내려받기 링크만') + (o.email ? '' : ' · 고객 이메일 없음'));
    }
  } else if (req.notify !== false && settingBool_('notifyStatusMail') && prev !== status) {
    mailCustomer_(o, 'status', { message: msg || defaultStatusMessage_(status, o) });
  }
  return { order: orderView_(o, { admin: true }), mail: mail };
}

function defaultStatusMessage_(status, o) {
  switch (status) {
    case 'received': return '주문이 접수되었습니다.';
    case 'checking': return '올려 주신 자료를 확인하고 있습니다.';
    case 'preparing': return '연구 설계를 확정하고 작업을 준비하고 있습니다.';
    case 'in_progress': return '작성·분석을 진행하고 있습니다.' + (o.eta ? ' 예상 전달일은 ' + korDate_(o.eta) + '입니다.' : '');
    case 'review': return '결과물을 검토하고 있습니다. 검토가 끝나면 바로 전달드립니다.';
    case 'delivered': return filesFor_(o.orderNo).some(function (f) { return f.kind === 'result'; }) ? '결과물이 전달되었습니다. 주문 페이지에서 내려받으실 수 있습니다.' : '결과물을 전달했습니다.';
    case 'revision': return '수정 요청을 반영하고 있습니다.';
    case 'completed': return '주문이 완료되었습니다. 이용해 주셔서 감사합니다.';
    case 'cancelled': return '주문이 취소되었습니다.';
    case 'needs_materials': return '작업에 필요한 자료 보완을 부탁드립니다.';
    case 'pending_payment': return '결제를 기다리고 있습니다.';
    default: return '';
  }
}

function api_adminSetQuote(req) {
  var o = adminOrder_(req);
  var total = Math.round(Number(req.total || 0));
  if (!(total > 0)) throw appError_('invalid', '견적 금액을 입력해 주세요.');
  var data = orderData_(o);
  var q = data.quote || {};
  q.lines = (req.lines && req.lines.length ? req.lines : [{ name: o.productName || '맞춤 견적', amount: total }]).slice(0, 12).map(function (l) {
    return { code: str_(l.code, 30) || 'QUOTE', name: str_(l.name, 100), qty: 1, unitPrice: Math.round(Number(l.amount || 0)), amount: Math.round(Number(l.amount || 0)), note: str_(l.note, 120) };
  });
  q.total = total;
  q.quoteRequired = false;
  q.payableNow = true;
  q.quotedAt = iso_(now_());
  if (req.days) q.days = Math.max(1, Number(req.days));
  data.quote = q;
  setOrderData_(o, data);
  o.amount = total;
  o.quoteRequired = false;
  o.payStatus = 'unpaid';
  o.status = 'pending_payment';
  if (req.eta) { var d = toDate_(req.eta + 'T18:00:00+09:00'); if (d) o.eta = d; }
  paymentsFor_(o.orderNo).forEach(function (p) { if (p.kind === 'main' && p.status === 'requested') { p.status = 'cancelled'; updatePayment_(p); } });
  addPayment_({ orderNo: o.orderNo, kind: 'main', amount: total, status: 'requested', memo: '확정 견적' });
  saveOrder_(o);
  addHistory_(o.orderNo, 'pending_payment', str_(req.message, 1500) || '확정 견적이 준비되었습니다. 결제가 확인되면 작업 순서에 배정됩니다.', 'admin');
  mailCustomer_(o, 'quote', { message: str_(req.message, 1500) });
  return { order: orderView_(o, { admin: true }) };
}

function api_adminRequestExtra(req) {
  var o = adminOrder_(req);
  var amount = Math.round(Number(req.amount || 0));
  if (!(amount > 0)) throw appError_('invalid', '추가 결제 금액을 입력해 주세요.');
  var reason = str_(req.reason, 300) || '추가 작업';
  addPayment_({ orderNo: o.orderNo, kind: 'extra', amount: amount, status: 'requested', memo: reason });
  addHistory_(o.orderNo, '', '추가 결제 요청: ' + reason + ' (' + won(amount) + ')', 'admin');
  mailCustomer_(o, 'extra', { amount: amount, reason: reason });
  return { order: orderView_(o, { admin: true }) };
}

// 결제 금액 바꾸기(2026-11-26): 고객이 결제할 금액과 사유를 정하면, 바뀐 금액·사유·포함 범위와
// 바로 결제 버튼(아임웹 결제 화면으로 바로 이어짐)이 담긴 메일이 고객에게 간다.
// 결제 전 주문은 결제 대기 금액을 바꾸고, 이미 결제한 주문은 그 금액을 추가 결제로 요청한다.
// level(첨삭 주문만): 기본 교정·심화 첨삭·완성도 보완 가운데 고르면 상품명과 포함 범위도 그 단계로 바꾼다.
function api_adminChangeAmount(req) {
  var o = adminOrder_(req);
  var pay = Math.round(Number(req.amount || 0));
  if (!(pay >= 1000)) throw appError_('invalid', '고객이 결제할 금액을 입력해 주세요.');
  if (pay > 50000000) throw appError_('invalid', '금액을 다시 확인해 주세요.');
  var reason = str_(req.reason, 600);
  if (!reason) throw appError_('invalid', '고객에게 보낼 변경 사유를 적어 주세요.');
  if (['cancelled', 'completed', 'draft'].indexOf(o.status) >= 0) throw appError_('invalid', '이 단계의 주문은 금액을 바꿀 수 없습니다.');
  var pays = paymentsFor_(o.orderNo);
  if (pays.some(function (p) { return p.status === 'claimed'; })) throw appError_('claimed', '고객이 결제를 마쳤다고 알린 결제가 있습니다. 먼저 결제 확인이나 내역 없음 처리를 해 주세요.');
  var paid = 0;
  pays.forEach(function (p) { if (p.status === 'confirmed') paid += p.amount; });
  var data = orderData_(o);
  var q = data.quote || {};
  var wasQuote = o.status === 'quote_requested';
  var before = paid > 0 || wasQuote ? 0 : amountDue_(o) || o.amount || 0;
  var level = str_(req.level, 12);
  var tier = null;
  if (level && o.service === 'paper' && data.input && data.input.paper && data.input.paper.task === 'edit' && ['basic', 'deep', 'complete'].indexOf(level) >= 0) {
    var inputNew = JSON.parse(JSON.stringify(data.input));
    inputNew.paper.editLevel = level;
    tier = computeQuote(catalog_(), quoteInput_(inputNew));
    if (!tier.mainCode || !/-EDIT[23]?$/.test(tier.mainCode)) tier = null;
    if (tier) { data.input = inputNew; o.productName = tier.mainName || o.productName; o.summary = summaryOf_(inputNew, tier, data.design); }
  }
  var scope = (req.scope || []).slice(0, 12).map(function (x) { return str_(x, 160); }).filter(String);
  var cancel = function (p) { p.status = 'cancelled'; p.memo = (p.memo ? p.memo + ' / ' : '') + '금액 변경으로 취소'; updatePayment_(p); };
  var lineName = (tier && tier.mainName) || o.productName || '맞춤 견적';
  if (paid <= 0) {
    pays.forEach(function (p) { if (p.status === 'requested') cancel(p); });
    addPayment_({ orderNo: o.orderNo, kind: 'main', amount: pay, status: 'requested', memo: '변경 금액' });
    q.lines = [{ code: (tier && tier.mainCode) || q.mainCode || 'QUOTE', name: lineName, qty: 1, unitPrice: pay, amount: pay, note: '금액 변경' }];
    o.amount = pay;
    o.payStatus = 'unpaid';
    o.quoteRequired = false;
    if (['quote_requested', 'pending_payment', 'payment_review'].indexOf(o.status) >= 0) o.status = 'pending_payment';
  } else {
    pays.forEach(function (p) { if (p.status === 'requested' && p.kind === 'extra') cancel(p); });
    addPayment_({ orderNo: o.orderNo, kind: 'extra', amount: pay, status: 'requested', memo: '범위 변경 추가 결제' });
    var sum = (q.lines || []).reduce(function (a, l) { return a + (Number(l.amount) || 0); }, 0);
    q.lines = (q.lines || []).slice(0, 11);
    if (paid > sum) q.lines.push({ code: 'PAID', name: '이전 추가 결제', qty: 1, unitPrice: paid - sum, amount: paid - sum, note: '결제 완료' });
    q.lines.push({ code: 'CHANGE', name: tier ? lineName + ' 추가 금액' : '범위 변경 추가 금액', qty: 1, unitPrice: pay, amount: pay, note: reason.slice(0, 100) });
    o.amount = paid + pay;
    o.payStatus = 'partial';
  }
  if (tier) { q.mainCode = tier.mainCode; q.mainName = tier.mainName; q.includes = tier.includes; q.excludes = tier.excludes; }
  if (scope.length) q.includes = scope;
  q.total = o.amount;
  q.quoteRequired = false;
  q.payableNow = true;
  q.quotedAt = iso_(now_());
  if (req.days) q.days = Math.max(1, Number(req.days));
  else if (tier && tier.days) q.days = tier.days;
  if (req.eta) { var d = toDate_(req.eta + 'T18:00:00+09:00'); if (d) o.eta = d; }
  var change = { at: iso_(now_()), before: before, pay: pay, paid: paid, total: o.amount, reason: reason, level: tier ? level : '', scope: scope, quote: wasQuote };
  q.changes = (q.changes || []).concat([change]).slice(-10);
  data.quote = q;
  setOrderData_(o, data);
  saveOrder_(o);
  var msg = paid > 0
    ? '추가 결제를 요청드립니다: ' + won(pay) + ' (이미 결제 ' + won(paid) + ', 총 ' + won(o.amount) + '). 사유: ' + reason
    : wasQuote ? '확정 견적이 준비되었습니다: ' + won(pay) + '. ' + reason
      : '결제 금액이 ' + (before ? won(before) + '에서 ' : '') + won(pay) + '으로 바뀌었습니다. 사유: ' + reason;
  addHistory_(o.orderNo, paid > 0 ? '' : o.status, msg, 'admin', '금액 변경' + (tier ? '(' + editLevelOf(level).label + ')' : ''));
  if (req.notify !== false) mailCustomer_(o, 'amount', change);
  return { order: orderView_(o, { admin: true }) };
}

// 결제 확인(2026-12-01 바꿈): 요청한 금액이 아니라 실제로 받은 금액을 기록한다.
// 견적을 30만 원으로 바꾼 직후 '결제 확인'을 누르자 고객이 낸 29,000원이 아니라 30만 원이 받은 돈으로 잡힌 일이 있었다.
// amount(받은 금액)가 요청보다 적으면 남은 금액은 결제 대기로 남기고(rest: 'keep'), rest: 'drop'이면 주문 금액을 받은 만큼으로 낮춘다.
// date(받은 날, yyyy-MM-dd)를 적으면 그날 받은 것으로 장부에 남는다
function api_adminConfirmPayment(req) {
  var o = adminOrder_(req);
  var open = paymentsFor_(o.orderNo).filter(function (x) { return x.status === 'claimed' || x.status === 'requested'; });
  var p = req.paymentId ? open.filter(function (x) { return x.id === String(req.paymentId); })[0] : (open.filter(function (x) { return x.status === 'claimed'; })[0] || open[0]);
  if (!p) throw appError_('no_payment', '확인할 결제가 없습니다.');
  var asked = p.amount;
  var hasAmount = req.amount !== undefined && req.amount !== null && req.amount !== '';
  var got = hasAmount ? Math.round(Number(req.amount)) : asked;
  if (!(got > 0)) throw appError_('invalid', '실제로 받은 금액을 적어 주세요.');
  if (got > 50000000) throw appError_('invalid', '받은 금액을 다시 확인해 주세요.');
  var at = payDate_(req.date);
  var note = '';
  if (got !== asked) {
    p.amount = got;
    note = ' / 요청 ' + won(asked) + ' 중 ' + won(got) + ' 받음';
    var rest = asked - got;
    if (rest > 0 && req.rest === 'drop') {
      setOrderTotal_(o, Math.max(0, (o.amount || 0) - rest));
      note += '(남은 ' + won(rest) + '은 받지 않기로 함)';
    } else if (rest > 0) {
      addPayment_({ orderNo: o.orderNo, kind: p.kind, amount: rest, status: 'requested', memo: '남은 금액(' + won(asked) + ' 중 ' + won(got) + ' 받음)' });
    }
  }
  var wasStarted = ['received', 'checking', 'preparing', 'in_progress', 'review', 'needs_materials'].indexOf(o.status) >= 0;
  confirmPayment_(o, p, str_(req.method, 10) || p.method || 'skkc', (str_(req.memo, 200) || '관리자 결제 확인') + note, at);
  if (wasStarted) { var fresh = findOrder_(o.orderNo); if (fresh.payStatus === 'paid') mailCustomer_(fresh, 'paid'); }
  return { order: orderView_(findOrder_(o.orderNo), { admin: true }) };
}

// 받은 날 'yyyy-MM-dd'(또는 ISO 시각) → 그날 정오(한국 시각). 미래 날짜·잘못된 값이면 null(지금으로 기록)
function payDate_(v) {
  v = str_(v, 40);
  if (!v) return null;
  var d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? toDate_(v + 'T12:00:00+09:00') : toDate_(v);
  if (!d || d.getTime() > now_().getTime() + 86400000) return null;
  return d;
}

// 주문 금액(받기로 한 금액)만 고친다(고객 메일 없음). 금액 줄이 하나면 그 줄을, 여러 줄이면 차액을 '금액 정정' 줄로 맞춘다.
// 고객 화면의 '금액이 바뀐 이유'에는 싣지 않는다(정정 이유는 내부 기록)
function setOrderTotal_(o, total) {
  total = Math.max(0, Math.round(Number(total) || 0));
  var data = orderData_(o);
  var q = data.quote || {};
  var lines = (q.lines || []).filter(function (l) { return l.code !== 'ADJUST'; });
  var sum = lines.reduce(function (a, l) { return a + (Number(l.amount) || 0); }, 0);
  if (lines.length === 1) { lines[0].qty = 1; lines[0].unitPrice = total; lines[0].amount = total; }
  else if (sum !== total) lines.push({ code: 'ADJUST', name: '금액 정정', qty: 1, unitPrice: total - sum, amount: total - sum, note: '' });
  q.lines = lines;
  q.total = total;
  data.quote = q;
  setOrderData_(o, data);
  o.amount = total;
}

var PAY_LABEL = { requested: '결제 대기', claimed: '확인 필요', confirmed: '받음', cancelled: '취소', refunded: '환불' };

// 결제 장부 정정(2026-12-01): 잘못 누른 결제 확인, 실제와 다른 금액, 장부에 없는 결제를 바로잡는다.
// 고객에게 메일을 보내지 않고 주문 단계도 바꾸지 않는다. 고친 내용은 결제 메모와 진행 기록(내부 메모)에 남는다.
// op: received(받음으로) · pending(결제 대기로) · void(받지 않음, 요청 취소) · amount(금액) · add(받은 결제 추가) · total(주문 금액) · recalc(다시 계산)
var LEDGER_OPS = ['received', 'pending', 'void', 'amount', 'add', 'total', 'recalc'];
function fixLedger_(o, req) {
  var op = str_(req.op, 12);
  if (LEDGER_OPS.indexOf(op) < 0) throw appError_('invalid', '알 수 없는 정정입니다.');
  var why = str_(req.note, 300) || (op === 'recalc' ? '장부대로 다시 계산' : '');
  if (!why) throw appError_('invalid', '고치는 이유를 적어 주세요. 고객에게는 보이지 않고 기록으로만 남아요.');
  var amt = Math.round(Number(req.amount || 0));
  var at = payDate_(req.date);
  var p = null;
  if (op !== 'add' && op !== 'total' && op !== 'recalc') {
    p = paymentsFor_(o.orderNo).filter(function (x) { return x.id === String(req.paymentId || ''); })[0];
    if (!p) throw appError_('not_found', '결제 기록을 찾을 수 없습니다.');
  }
  if ((op === 'amount' || op === 'add') && !(amt > 0)) throw appError_('invalid', '금액을 적어 주세요.');
  if (amt > 50000000) throw appError_('invalid', '금액을 다시 확인해 주세요.');
  var line = '';
  switch (op) {
    case 'received':
      if (p.status === 'confirmed') throw appError_('invalid', '이미 받은 것으로 기록된 결제입니다.');
      if (amt > 0) p.amount = amt;
      p.status = 'confirmed';
      p.confirmedAt = at || now_();
      p.method = str_(req.method, 10) || p.method || 'skkc';
      line = '받음으로 기록 ' + won(p.amount);
      break;
    case 'pending':
      if (p.status === 'requested') throw appError_('invalid', '이미 결제 대기인 결제입니다.');
      line = PAY_LABEL[p.status] + ' → 결제 대기 ' + won(p.amount);
      p.status = 'requested';
      p.confirmedAt = '';
      break;
    case 'void':
      if (p.status === 'cancelled') throw appError_('invalid', '이미 취소된 결제입니다.');
      line = PAY_LABEL[p.status] + ' → 받지 않음(취소) ' + won(p.amount);
      p.status = 'cancelled';
      p.confirmedAt = '';
      break;
    case 'amount':
      if (p.status === 'cancelled') throw appError_('invalid', '취소된 결제는 금액을 고칠 수 없습니다. 먼저 되살려 주세요.');
      line = '금액 ' + won(p.amount) + ' → ' + won(amt);
      p.amount = amt;
      break;
    case 'add':
      addPayment_({ orderNo: o.orderNo, kind: req.kind === 'extra' ? 'extra' : 'main', amount: amt, method: str_(req.method, 10) || 'skkc', status: 'confirmed', ref: str_(req.ref, 60), memo: '직접 기록: ' + why, confirmedAt: at || now_() });
      line = '받은 결제 직접 기록 ' + won(amt);
      break;
    case 'total':
      if (!(amt >= 0) || req.amount === undefined || req.amount === null || req.amount === '') throw appError_('invalid', '주문 금액을 적어 주세요.');
      line = '주문 금액 ' + won(o.amount || 0) + ' → ' + won(amt);
      setOrderTotal_(o, amt);
      break;
    case 'recalc':
      line = '받은 금액을 장부대로 다시 계산';
      break;
    default:
      throw appError_('invalid', '알 수 없는 정정입니다.');
  }
  if (p) {
    p.memo = (p.memo ? p.memo + ' / ' : '') + '정정 ' + Utilities.formatDate(now_(), TZ, 'M/d') + ': ' + line + ' · ' + why;
    updatePayment_(p);
  }
  recalcPay_(o);
  saveOrder_(o);
  addHistory_(o.orderNo, '', '', 'admin', '결제 장부 정정: ' + line + ' · ' + why);
  log_('ledger_fix', o.orderNo + ' ' + line);
  return findOrder_(o.orderNo);
}

function api_adminFixPayment(req) {
  var o = adminOrder_(req);
  return { order: orderView_(fixLedger_(o, req), { admin: true }) };
}

function api_adminRejectClaim(req) {
  var o = adminOrder_(req);
  var p = paymentsFor_(o.orderNo).filter(function (x) { return x.id === String(req.paymentId) && x.status === 'claimed'; })[0];
  if (!p) throw appError_('no_payment', '확인 대기 중인 결제가 없습니다.');
  p.status = 'requested';
  p.memo = (p.memo || '') + ' / 결제 내역 미확인';
  updatePayment_(p);
  if (p.kind === 'main') {
    o.status = 'pending_payment';
    o.payStatus = 'unpaid';
    saveOrder_(o);
  }
  var msg = str_(req.message, 500) || '결제 내역을 확인하지 못했습니다. 결제 화면에서 다시 확인해 주시거나 메시지로 알려 주세요.';
  addHistory_(o.orderNo, p.kind === 'main' ? 'pending_payment' : '', msg, 'admin');
  mailCustomer_(o, 'status', { message: msg });
  return { order: orderView_(o, { admin: true }) };
}

var SIM_PREFIX = '[가상데이터_실제연구결과아님] ';
function isSimulationOrder_(o) {
  var t = (orderData_(o).input || {}).statistics;
  return !!(t && t.hasData === false && t.noDataPath === 'simulation');
}
function resultName_(o, name) {
  name = String(name || '결과물');
  return isSimulationOrder_(o) && name.indexOf(SIM_PREFIX.trim()) < 0 ? SIM_PREFIX + name : name;
}
function markStarted_(o, by) {
  var data = orderData_(o);
  if (data.workStartedAt) return false;
  data.workStartedAt = iso_(now_());
  setOrderData_(o, data);
  saveOrder_(o);
  addHistory_(o.orderNo, '', '', 'admin', '실제 작업 착수 기록(' + by + ')');
  return true;
}

function api_adminMarkStarted(req) {
  var o = adminOrder_(req);
  markStarted_(o, '직접 기록');
  return { order: orderView_(findOrder_(o.orderNo), { admin: true }) };
}

function api_adminUploadResult(req) {
  var o = adminOrder_(req);
  var f = storeFile_(o, 'result', 'result', resultName_(o, req.name), req.mime, req.data, 'admin');
  addHistory_(o.orderNo, '', '', 'admin', '결과물 업로드: ' + f.name);
  markStarted_(findOrder_(o.orderNo), '결과물 업로드');
  return { file: f, order: orderView_(findOrder_(o.orderNo), { admin: true }) };
}

function api_adminSyncResults(req) {
  var o = adminOrder_(req);
  var folder = subFolder_(o, 'result');
  var known = {};
  filesFor_(o.orderNo, true).forEach(function (f) { known[f.id] = true; });
  var added = [];
  var it = folder.getFiles();
  while (it.hasNext()) {
    var file = it.next();
    if (known[file.getId()]) continue;
    var nm = resultName_(o, file.getName());
    if (nm !== file.getName()) { try { file.setName(nm); } catch (e) { } }
    addFile_({ id: file.getId(), orderNo: o.orderNo, kind: 'result', slot: 'result', name: nm, size: file.getSize(), mime: file.getMimeType(), uploader: 'drive' });
    added.push(file.getName());
  }
  if (!o.folderId) saveOrder_(o);
  return { added: added, order: orderView_(findOrder_(o.orderNo), { admin: true }) };
}

function api_adminDeleteFile(req) {
  var o = adminOrder_(req);
  var f = filesFor_(o.orderNo).filter(function (x) { return x.id === String(req.fileId); })[0];
  if (!f) throw appError_('not_found', '파일을 찾을 수 없습니다.');
  driveDeleteForever_(f.id);
  setFileState_(f, 'deleted');
  return { order: orderView_(o, { admin: true }) };
}

function api_adminDownloadFile(req) {
  var o = adminOrder_(req);
  var f = filesFor_(o.orderNo).filter(function (x) { return x.id === String(req.fileId); })[0];
  if (!f) throw appError_('not_found', '파일을 찾을 수 없습니다.');
  var blob = DriveApp.getFileById(f.id).getBlob();
  return { name: f.name, mime: f.mime || blob.getContentType(), size: f.size, data: Utilities.base64Encode(blob.getBytes()) };
}

function api_adminSetMemo(req) {
  var o = adminOrder_(req);
  o.memo = str_(req.memo, 3000);
  saveOrder_(o);
  return { saved: true };
}

function api_adminSetEta(req) {
  var o = adminOrder_(req);
  var d = toDate_(str_(req.eta, 10) + 'T18:00:00+09:00');
  if (!d) throw appError_('invalid', '날짜를 확인해 주세요.');
  o.eta = d;
  saveOrder_(o);
  addHistory_(o.orderNo, '', str_(req.message, 500) || ('예상 전달일이 ' + korDate_(d) + '로 조정되었습니다.'), 'admin');
  if (req.notify) mailCustomer_(o, 'status', { message: '예상 전달일이 ' + korDate_(d) + '로 조정되었습니다.' });
  return { order: orderView_(o, { admin: true }) };
}

function api_adminSendMessage(req) {
  var o = adminOrder_(req);
  var text = str_(req.text, 4000);
  if (!text) throw appError_('invalid', '메시지를 입력해 주세요.');
  addMessage_(o.orderNo, 'admin', 'reply', text);
  markMessagesDone_(o.orderNo);
  mailCustomer_(o, 'message', { message: text });
  return { order: orderView_(o, { admin: true }) };
}

// 메일로 받은 추가 요청 붙이기(2026-12-03 운영자 요청): 고객이 contact@skkc.co.kr 같은 메일로 따로 보낸 요청과 첨부를
// 주문의 요청 흐름에 이어 붙인다. 운영자가 이미 읽은 것이라 '답하지 않은 메시지'로 세지 않고 운영자 알림 메일도 보내지 않는다.
// 첨부는 고객 자료(기타)로 저장(올린 이 'email'), 받은 때(receivedAt)를 적으면 그 시각으로 흐름에 들어간다
function api_adminAddRequest(req) {
  var o = adminOrder_(req);
  if (o.deletedState) throw appError_('forbidden', '자료가 삭제된 주문입니다.');
  var text = str_(req.text, 4000);
  var files = Array.isArray(req.files) ? req.files.slice(0, 5) : [];
  // 운영자가 메일로 보낸 답장도 붙일 수 있다(from: 'admin' → '운영자 메일 답장', 고객 화면에는 안 보임, 2026-12-03)
  var mine = req.from === 'admin';
  if (mine && files.length) throw appError_('invalid', '내가 보낸 답장은 본문만 붙일 수 있어요. 결과물 파일은 파일 탭에서 올려 주세요.');
  if (!text && !files.length) throw appError_('invalid', '붙일 메일 내용이나 첨부 파일을 넣어 주세요.');
  var at = now_();
  var custom = false;
  var got = toDate_(str_(req.receivedAt, 40));
  if (got && got.getTime() <= at.getTime() + 300000 && (!o.createdAt || got.getTime() >= o.createdAt.getTime() - 86400000)) { at = got; custom = true; }
  var stored = files.map(function (f) { return storeFile_(o, 'customer', 'other', f && f.name, f && f.mime, f && f.data, 'email'); });
  if (stored.length && custom) {
    // 첨부도 메일 받은 시각으로 흐름에 놓는다
    var sh = sheet_('files');
    rows_('files').forEach(function (r, i) { if (stored.some(function (s) { return s.id === String(r[0]); })) sh.getRange(i + 2, 8).setValue(at); });
    invalidate_('files');
  }
  if (mine) {
    sheet_('messages').appendRow([o.orderNo, at, 'admin', 'mail_reply', cell_(clean_(text, 4000)), 'Y']);
    invalidate_('messages');
    markMessagesDone_(o.orderNo);
    addHistory_(o.orderNo, '', '', 'admin', '메일로 보낸 답장 붙임: ' + text.slice(0, 60));
    return { order: orderView_(findOrder_(o.orderNo), { admin: true }) };
  }
  if (text) {
    sheet_('messages').appendRow([o.orderNo, at, 'customer', 'email', cell_(clean_(text, 4000)), 'Y']);
    invalidate_('messages');
  }
  addHistory_(o.orderNo, '', '', 'admin', '메일로 받은 요청 붙임' + (text ? ': ' + text.slice(0, 60) : '') + (stored.length ? ' (첨부 ' + stored.length + '개: ' + stored.map(function (s) { return s.name; }).join(', ') + ')' : ''));
  return { order: orderView_(findOrder_(o.orderNo), { admin: true }) };
}

function api_adminRequestMaterials(req) {
  var o = adminOrder_(req);
  var items = (req.items || []).slice(0, 10).map(function (s) { return str_(s, 200); }).filter(String);
  var msg = str_(req.message, 1500);
  if (!items.length && !msg) throw appError_('invalid', '요청할 자료를 적어 주세요.');
  o.status = 'needs_materials';
  saveOrder_(o);
  addHistory_(o.orderNo, 'needs_materials', '자료 보완 요청: ' + (items.length ? items.join(', ') : '') + (msg ? (items.length ? ' / ' : '') + msg : ''), 'admin');
  addMessage_(o.orderNo, 'admin', 'materials', (items.length ? '필요 자료: ' + items.join(', ') + '\n' : '') + msg);
  mailCustomer_(o, 'materials', { items: items, message: msg });
  return { order: orderView_(o, { admin: true }) };
}

function api_adminPurgeOrder(req) {
  var o = adminOrder_(req);
  purgeOrderContent_(o, '관리자 삭제: ' + str_(req.reason, 300));
  addHistory_(o.orderNo, '', '', 'admin', '자료 삭제 처리');
  return { order: orderView_(findOrder_(o.orderNo), { admin: true }) };
}

function api_adminGetSettings(req) {
  requireAdmin_(req);
  var s = settings_();
  var out = [];
  for (var k in DEFAULT_SETTINGS) out.push({ key: k, value: s[k], label: DEFAULT_SETTINGS[k][1] });
  return { settings: out, secrets: { tossSecretKey: prop_('TOSS_SECRET_KEY') ? 'set' : '' }, spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/' + prop_('SPREADSHEET_ID'), folderUrl: 'https://drive.google.com/drive/folders/' + prop_('ROOT_FOLDER_ID'), version: APP_VERSION, webAppUrl: safeServiceUrl_() };
}

function safeServiceUrl_() { try { return ScriptApp.getService().getUrl(); } catch (e) { return ''; } }

function api_adminSaveSettings(req) {
  requireAdmin_(req);
  var s = req.settings || {};
  if (s.skkcLinks) { try { JSON.parse(s.skkcLinks); } catch (e) { throw appError_('invalid', '금액별 결제 링크 형식(JSON)을 확인해 주세요.'); } }
  if (s.addonServices) { try { JSON.parse(s.addonServices); } catch (e) { throw appError_('invalid', '후속 서비스 형식(JSON)을 확인해 주세요.'); } }
  saveSettings_(s);
  if (typeof req.tossSecretKey === 'string') {
    if (req.tossSecretKey === '') props_().deleteProperty('TOSS_SECRET_KEY');
    else props_().setProperty('TOSS_SECRET_KEY', clean_(req.tossSecretKey, 200));
  }
  if (s.digestHour !== undefined) installTriggers_();
  log_('settings', Object.keys(s).join(','));
  return api_adminGetSettings(req);
}

function api_adminGetCatalog(req) {
  requireAdmin_(req);
  return { catalog: catalog_() };
}

function api_adminSaveCatalog(req) {
  requireAdmin_(req);
  var c = req.catalog || {};
  var items = (c.items || []).slice(0, 200).map(function (it) {
    var out = { code: str_(it.code, 40).toUpperCase(), service: str_(it.service, 20), name: str_(it.name, 120), price: Math.max(0, Math.round(Number(it.price || 0))), days: Math.max(0, Number(it.days || 0)),
      includes: (it.includes || []).slice(0, 12).map(function (x) { return str_(x, 160); }).filter(String), excludes: (it.excludes || []).slice(0, 8).map(function (x) { return str_(x, 160); }).filter(String), active: it.active !== false };
    if (it.type) out.type = str_(it.type, 20);
    if (it.task) out.task = str_(it.task, 20);
    if (it.baseUnits !== undefined && it.baseUnits !== null && it.baseUnits !== '') { out.baseUnits = Number(it.baseUnits); out.unitLabel = str_(it.unitLabel, 10) || '쪽'; out.unitSize = Math.max(1, Number(it.unitSize || 1)); out.unitPrice = Math.max(0, Math.round(Number(it.unitPrice || 0))); }
    if (it.quoteOnly) out.quoteOnly = true;
    if (it.addon) out.addon = true;
    if (it.payUrl && /^https?:\/\//.test(it.payUrl)) out.payUrl = str_(it.payUrl, 300);
    return out;
  }).filter(function (it) { return it.code && it.name; });
  if (!items.length) throw appError_('invalid', '가격표가 비어 있습니다.');
  writeCatalog_({ items: items });
  log_('catalog', 'saved ' + items.length);
  return { catalog: catalog_() };
}

function api_adminResetCatalog(req) {
  requireAdmin_(req);
  writeCatalog_(DEFAULT_CATALOG);
  return { catalog: catalog_() };
}

function api_adminTestNotify(req) {
  requireAdmin_(req);
  var to = operatorEmails_();
  sendMail_(to.join(','), '[논문AI] 알림 테스트', mailLayout_('알림 테스트', '<p>운영 알림 메일이 정상적으로 도착했습니다.</p>'), true);
  pushNtfy_('논문AI 알림 테스트', '휴대폰 푸시가 정상적으로 도착했습니다.');
  return { sentTo: to, quota: safeQuota_() };
}
