/**
 * 50_jobs: 최초 설정, 예약 작업(전달 예정일 알림·정리), 보관 기간 관리
 */

function ensureSheets_(ss) {
  var defs = [
    ['orders', ORDER_COLS], ['history', HISTORY_COLS], ['files', FILE_COLS], ['payments', PAYMENT_COLS], ['messages', MESSAGE_COLS],
    ['settings', SETTING_COLS], ['catalog', CATALOG_COLS], ['logs', LOG_COLS], ['mailq', MAILQ_COLS],
  ];
  defs.forEach(function (d, i) {
    var name = SHEETS[d[0]];
    var sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name, i);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, d[1].length).setValues([d[1]]).setFontWeight('bold').setBackground('#EEF2FF');
      sh.setFrozenRows(1);
    }
  });
  ['Sheet1', '시트1'].forEach(function (n) {
    var sh = ss.getSheetByName(n);
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });
}

function seedSettings_() {
  var existing = {};
  rows_('settings').forEach(function (r) { existing[String(r[0])] = true; });
  var sh = sheet_('settings');
  var add = [];
  for (var k in DEFAULT_SETTINGS) {
    if (existing[k]) continue;
    var v = DEFAULT_SETTINGS[k][0];
    if (k === 'operatorEmails' && !v) { try { v = Session.getEffectiveUser().getEmail() || ''; } catch (e) { v = ''; } }
    add.push([k, v, DEFAULT_SETTINGS[k][1]]);
  }
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, 3).setValues(add);
  invalidate_('settings');
  __settings = null;
}

function generatePassword_() {
  var a = randomString_(4, 'abcdefghjkmnpqrstuvwxyz23456789');
  var b = randomString_(4, 'abcdefghjkmnpqrstuvwxyz23456789');
  var c = randomString_(4, 'abcdefghjkmnpqrstuvwxyz23456789');
  return a + '-' + b + '-' + c;
}

function setup() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var p = props_();
    var created = [];
    var ss = null;
    var ssId = p.getProperty('SPREADSHEET_ID');
    if (ssId) { try { ss = SpreadsheetApp.openById(ssId); } catch (e) { ss = null; } }
    if (!ss) { ss = SpreadsheetApp.create('논문AI 운영 시트'); p.setProperty('SPREADSHEET_ID', ss.getId()); created.push('운영 시트'); }
    __ss = ss;
    invalidate_();
    ensureSheets_(ss);
    var root = null;
    var rootId = p.getProperty('ROOT_FOLDER_ID');
    if (rootId) { try { root = DriveApp.getFolderById(rootId); } catch (e) { root = null; } }
    if (!root) {
      root = DriveApp.createFolder('논문AI 주문 자료');
      p.setProperty('ROOT_FOLDER_ID', root.getId());
      created.push('자료 폴더');
      try { DriveApp.getFileById(ss.getId()).moveTo(root); } catch (e) { }
    }
    if (!p.getProperty('HMAC_SECRET')) p.setProperty('HMAC_SECRET', randomString_(48, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'));
    var password = null;
    if (!p.getProperty('ADMIN_HASH')) {
      password = generatePassword_();
      var salt = randomString_(12);
      p.setProperty('ADMIN_HASH', salt + '$' + hashPassword_(password, salt));
      p.setProperty('ADMIN_VERSION', '1');
      created.push('관리자 비밀번호');
    }
    seedSettings_();
    if (!catalogFromSheet_()) { writeCatalog_(DEFAULT_CATALOG); created.push('가격표'); }
    installTriggers_();
    if (password) {
      var to = operatorEmails_();
      var html = mailLayout_('논문AI 관리자 설정이 완료되었습니다', '<p>서버 초기 설정이 끝났습니다. 아래 비밀번호로 관리자 화면에 로그인한 뒤, 설정 메뉴에서 원하는 비밀번호로 바꿔 주세요.</p>', {
        card: [['관리자 비밀번호', '<span style="font-family:monospace;font-size:16px">' + escHtml_(password) + '</span>'], ['운영 시트', '<a href="' + ss.getUrl() + '">열기</a>'], ['자료 폴더', '<a href="' + root.getUrl() + '">열기</a>']],
        button: { label: '관리자 화면 열기', url: siteUrl_() + '/admin/' },
      });
      try { MailApp.sendEmail({ to: to.join(','), subject: '[논문AI] 관리자 설정 완료 및 비밀번호 안내', htmlBody: html, body: htmlToText_(html), name: '논문AI' }); } catch (e) { log_('setup_mail', e.message); }
    }
    log_('setup', '완료: ' + (created.join(', ') || '변경 없음'));
    return { created: created, spreadsheetUrl: ss.getUrl(), folderUrl: root.getUrl(), passwordMailed: !!password, password: password };
  } finally { lock.releaseLock(); }
}

/* 편집기에서 직접 실행: 관리자 비밀번호를 잊었을 때 새 임시 비밀번호를 운영자 메일(설정 operatorEmails)로 보낸다(2026-12-01).
   다른 기기의 로그인은 모두 풀린다. 받은 비밀번호로 로그인한 뒤 설정에서 원하는 비밀번호(8자 이상)로 바꾼다 */
function resetAdminPassword() {
  var password = generatePassword_();
  var salt = randomString_(12);
  props_().setProperty('ADMIN_HASH', salt + '$' + hashPassword_(password, salt));
  props_().setProperty('ADMIN_VERSION', String(Number(prop_('ADMIN_VERSION') || 1) + 1));
  var to = operatorEmails_();
  var html = mailLayout_('관리자 임시 비밀번호', '<p>관리자 비밀번호를 새로 만들었습니다. 아래 비밀번호로 로그인한 뒤 설정 메뉴에서 원하는 비밀번호(8자 이상)로 바꿔 주세요.</p>', {
    card: [['임시 비밀번호', '<span style="font-family:monospace;font-size:16px">' + escHtml_(password) + '</span>']],
    button: { label: '관리자 화면 열기', url: siteUrl_() + '/admin/' },
  });
  MailApp.sendEmail({ to: to.join(','), subject: '[논문AI] 관리자 임시 비밀번호', htmlBody: html, body: htmlToText_(html), name: '논문AI' });
  log_('admin_password', 'reset (mailed)');
  return { mailedTo: to.length };
}

/* 편집기에서 직접 실행: 가격표의 상품명·포함·제외 문구를 기본 가격표에 맞추고, 새로 생긴 기본 상품은 뒤에 더한다
   (이미 있는 상품의 가격, 결제 링크, 사용 여부는 그대로 둠) */
function syncCatalogText() {
  var cur = catalogFromSheet_();
  if (!cur) { writeCatalog_(DEFAULT_CATALOG); log_('catalog', 'created from default'); return { created: true }; }
  var def = {};
  DEFAULT_CATALOG.items.forEach(function (it) { def[it.code] = it; });
  var changed = [], added = [], have = {};
  cur.items.forEach(function (it) {
    have[it.code] = true;
    var d = def[it.code];
    if (!d) return;
    var inc = (d.includes || []).slice(), exc = (d.excludes || []).slice();
    if (it.name !== d.name || it.includes.join('\n') !== inc.join('\n') || it.excludes.join('\n') !== exc.join('\n')) changed.push(it.code);
    it.name = d.name; it.includes = inc; it.excludes = exc;
  });
  DEFAULT_CATALOG.items.forEach(function (d) {
    if (have[d.code]) return;
    cur.items.push(JSON.parse(JSON.stringify(d)));
    added.push(d.code);
  });
  if (changed.length || added.length) writeCatalog_(cur);
  log_('catalog', 'text synced ' + changed.length + (changed.length ? ': ' + changed.join(',') : '') + (added.length ? ' / added: ' + added.join(',') : ''));
  return { changed: changed, added: added };
}

function installTriggers_() {
  var handlers = ['dailyDigest', 'hourlyJob'];
  ScriptApp.getProjectTriggers().forEach(function (t) { if (handlers.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
  var hour = Math.max(0, Math.min(23, settingNum_('digestHour', 8)));
  ScriptApp.newTrigger('dailyDigest').timeBased().atHour(hour).everyDays(1).inTimezone(TZ).create();
  ScriptApp.newTrigger('hourlyJob').timeBased().everyHours(1).create();
}

/* ------------------------------------------------------------------ 아침 알림(전달 예정일) */
// 운영자 메일은 주문할 때와 전달 예정일에만 보낸다(2026-11-25 운영자 요청).
// 매일 아침 트리거(digestHour)는 전달 예정일이 오늘인 진행 중 주문만 주문마다 한 통씩 알린다
// (고객 정보·의뢰 내용·요청 사항 전체, 답장하면 고객에게 감). 오늘 마감이 없으면 메일이 가지 않는다.
// 예전 '오늘의 작업' 브리핑은 설정 dailyBriefing을 켜면 함께 보낸다(기본 끔).
var DUE_STATUSES = ['received', 'checking', 'preparing', 'in_progress', 'needs_materials', 'review', 'revision'];

function dailyDigest() {
  invalidate_(); __settings = null;
  try { dueTodayAlerts_(); } catch (e) { log_('job_due', e.message); }
  try { payReminders_(); } catch (e) { log_('job_payremind', e.message); }
  if (settingBool_('dailyBriefing')) dailyBriefing_();
}

function dueTodayAlerts_() {
  var today = ymd_(now_());
  if (prop_('LAST_DUE_ALERT') === today) return 0;
  props_().setProperty('LAST_DUE_ALERT', today);
  var sent = 0;
  allOrders_().forEach(function (row) {
    if (!row.eta || ymd_(row.eta) !== today || DUE_STATUSES.indexOf(row.status) < 0) return;
    try {
      var o = findOrder_(row.orderNo);
      if (!o) return;
      notifyOperator_(o, '오늘 전달 예정', '오늘(' + korDate_(o.eta) + ') 전달하기로 한 주문입니다. 지금 단계: ' + (STATUS[o.status] || o.status) + '.');
      sent++;
    } catch (e) { log_('job_due', row.orderNo + ' ' + e.message); }
  });
  if (sent) log_('due_today', today + ' ' + sent + '건');
  return sent;
}

/* ------------------------------------------------------------------ 결제 안내(2026-12-14 구매 전환 개선) */
// 주문서는 냈는데 결제하지 않은 주문(결제 대기, 결제 확인 요청 없음)에 다음 날 아침 결제 링크를 한 번 더 보낸다.
// 새 트리거 없이 아침 알림(dailyDigest) 때 같이 돌고, 주문 시트는 같은 실행에서 이미 읽은 것을 다시 쓴다.
// 주문서를 낸 지 10시간이 안 됐으면 다음 날로 미루고, 7일이 지난 주문에는 보내지 않는다. 주문마다 한 번만(payRemindedAt).
// 설정 payReminder를 끄면 보내지 않는다.
var PAY_REMIND_MIN_HOURS = 10;
var PAY_REMIND_MAX_DAYS = 7;
// 작업 착수 안내(2026-12-23 운영자 요청 '접수하면 작업 착수했다고 2시간 뒤 메일도 보내줘'): 결제가 확인되고 1시간 45분이 지난
// 진행 중 주문에 한 번 보낸다(매시간 작업이라 실제로는 결제 뒤 2시간 안팎). 결제한 지 하루가 넘은 주문에는 보내지 않는다
var KICKOFF_MIN_MINUTES = 105, KICKOFF_MAX_HOURS = 26;
var KICKOFF_STATUSES = ['received', 'checking', 'preparing', 'in_progress'];
function kickoffMails_() {
  if (!settingBool_('kickoffMail')) return 0;
  var now = now_(), sent = 0;
  allOrders_().forEach(function (row) {
    if (KICKOFF_STATUSES.indexOf(row.status) < 0 || !row.email || row.deletedState) return;
    var paid = toDate_(row.paidAt);
    if (!paid) return;
    var minutes = (now.getTime() - paid.getTime()) / 60000;
    if (minutes < KICKOFF_MIN_MINUTES || minutes > KICKOFF_MAX_HOURS * 60) return;
    try {
      var o = findOrder_(row.orderNo);
      if (!o || KICKOFF_STATUSES.indexOf(o.status) < 0) return;
      var data = orderData_(o);
      if (data.kickoffAt) return;
      data.kickoffAt = iso_(now);
      setOrderData_(o, data);
      saveOrder_(o);
      mailCustomer_(o, 'kickoff');
      addHistory_(o.orderNo, '', '', 'system', '작업 착수 안내 메일 발송');
      sent++;
    } catch (e) { log_('job_kickoff', row.orderNo + ' ' + e.message); }
  });
  if (sent) log_('kickoff', sent + '건');
  return sent;
}

function payReminders_() {
  if (!settingBool_('payReminder')) return 0;
  var now = now_(), sent = 0;
  allOrders_().forEach(function (row) {
    if (row.status !== 'pending_payment' || row.payStatus !== 'unpaid' || Number(row.paidAmount) > 0 || !row.email || row.deletedState) return;
    var c = toDate_(row.createdAt);
    if (!c) return;
    var hours = (now.getTime() - c.getTime()) / 3600000;
    if (hours < PAY_REMIND_MIN_HOURS || hours > PAY_REMIND_MAX_DAYS * 24) return;
    try {
      var o = findOrder_(row.orderNo);
      if (!o || o.status !== 'pending_payment' || o.payStatus !== 'unpaid') return;
      if (paymentsFor_(o.orderNo).some(function (p) { return p.status === 'claimed'; })) return;
      var data = orderData_(o);
      if (data.payRemindedAt) return;
      data.payRemindedAt = iso_(now);
      setOrderData_(o, data);
      saveOrder_(o);
      mailCustomer_(o, 'payReminder');
      sent++;
    } catch (e) { log_('job_payremind', row.orderNo + ' ' + e.message); }
  });
  if (sent) log_('pay_reminder', sent + '건');
  return sent;
}

/* ------------------------------------------------------------------ 오늘의 작업 브리핑(기본 끔) */
function dailyBriefing_() {
  var d = api_adminDashboard({ adminToken: makeAdminToken_() });
  var c = d.counts;
  var todo = c.payment + c.quote + c.working + c.review + c.revision + d.unread.length;
  if (!todo && !c.materials) return;
  // 처리할 주문마다 고객 정보·의뢰 내용·요청 사항을 그대로 보여 준다(2026-11-24)
  var seen = {}, list = [];
  d.queue.concat(d.claims, d.quotes).forEach(function (x) { if (!seen[x.orderNo]) { seen[x.orderNo] = 1; list.push(x); } });
  var blocks = list.slice(0, 15).map(function (x, k) {
    var o = null;
    try { o = findOrder_(x.orderNo); } catch (e) { o = null; }
    if (!o) return '';
    var late = o.eta && ymd_(o.eta) < d.today;
    return '<div style="margin-top:26px;padding-top:16px;border-top:2px solid #0F1B3D">' +
      '<p style="margin:0;font-size:16px;font-weight:800;color:#0F1B3D;letter-spacing:-.02em">' + (k + 1) + '. ' + escHtml_(o.name || '고객') + ' · ' + escHtml_(o.productName || '') + '</p>' +
      '<p style="margin:4px 0 0;font-size:13px;color:' + (late ? '#D92D20' : '#6B7487') + '">' + escHtml_(o.orderNo) + ' · ' + escHtml_(STATUS[o.status] || o.status) + (o.eta ? ' · ' + escHtml_(korDate_(o.eta)) + '까지' + (late ? '(지남)' : '') : '') + (o.priority ? ' · 우선 처리' : '') + '</p>' +
      orderDetailHtml_(o) + '</div>';
  }).join('');
  var counts = [['결제 확인', c.payment], ['견적 작성', c.quote], ['작업', c.working], ['검토', c.review], ['수정 요청', c.revision], ['오늘 마감', c.dueToday], ['지연', c.overdue]]
    .filter(function (r) { return r[1]; }).map(function (r) { return r[0] + ' ' + r[1]; }).join(' · ');
  var body = '<p>처리할 주문 <b>' + list.length + '건</b>의 고객 정보, 의뢰 내용, 요청 사항입니다.' + (counts ? ' (' + escHtml_(counts) + ')' : '') + '</p>' + blocks +
    (d.unread.length ? '<p style="margin-top:20px"><b>확인하지 않은 고객 메시지 ' + d.unread.length + '건</b>이 있습니다. 관리자 화면의 주문 상세에서 답해 주세요.</p>' : '');
  sendMail_(operatorEmails_().join(','), '[논문AI] 오늘의 작업 · 주문 ' + list.length + '건 · ' + Utilities.formatDate(now_(), TZ, 'M/d'), mailLayout_('오늘의 작업', body, { button: { label: '관리자 화면 열기', url: siteUrl_() + '/admin/' } }), true);
}

/* ------------------------------------------------------------------ 매시간 작업 */
function hourlyJob() {
  invalidate_(); __settings = null;
  try { processMailQueue_(); } catch (e) { log_('job_mail', e.message); }
  try { kickoffMails_(); } catch (e) { log_('job_kickoff', e.message); }
  var today = ymd_(now_());
  if (prop_('LAST_MAINT') === today) return;
  props_().setProperty('LAST_MAINT', today);
  try { maintenance_(); } catch (e) { log_('job_maint', e.message); }
}

function maintenance_() {
  var now = now_();
  var draftDays = settingNum_('draftExpireDays', 3), unpaidDays = settingNum_('unpaidExpireDays', 30), keepDays = settingNum_('retentionDays', 90);
  var stats = { drafts: 0, unpaid: 0, purged: 0, anonymized: 0 };
  allOrders_().forEach(function (o) {
    var age = o.createdAt ? daysBetween_(o.createdAt, now) : 0;
    if (o.status === 'draft' && age >= draftDays) {
      // 제출하지 않은 주문서는 계약 전이므로 개인정보까지 지운다
      o.status = 'cancelled'; saveOrder_(o);
      purgeOrderContent_(o, '미제출 주문 자동 정리');
      o = findOrder_(o.orderNo);
      o.name = ''; o.email = ''; o.phone = ''; o.pinHash = ''; o.tokenKey = randomString_(16);
      o.deletedState = (o.deletedState ? o.deletedState + ' ' : '') + 'anon:' + ymd_(now);
      saveOrder_(o);
      stats.drafts++;
      return;
    }
    if ((o.status === 'pending_payment' || o.status === 'quote_requested') && age >= unpaidDays) {
      o.status = 'cancelled'; saveOrder_(o);
      paymentsFor_(o.orderNo).forEach(function (p) { if (p.status === 'requested') { p.status = 'cancelled'; updatePayment_(p); } });
      addHistory_(o.orderNo, 'cancelled', '결제가 진행되지 않아 주문이 자동 취소되었습니다. 올리신 자료는 삭제했습니다.', 'system');
      mailCustomer_(o, 'cancelled', { days: unpaidDays });
      if (!o.paidAmount && o.deletedState.indexOf('content') < 0) purgeOrderContent_(o, '미결제 ' + unpaidDays + '일 자동 취소');
      stats.unpaid++;
      return;
    }
    var endAt = o.deliveredAt || (o.status === 'cancelled' ? o.updatedAt : null);
    if (endAt && ['delivered', 'completed', 'cancelled'].indexOf(o.status) >= 0 && daysBetween_(endAt, now) >= keepDays && o.deletedState.indexOf('content') < 0) {
      purgeOrderContent_(o, '보관 기간(' + keepDays + '일) 만료');
      stats.purged++;
    }
    if (o.createdAt && daysBetween_(o.createdAt, now) >= 1830 && o.deletedState.indexOf('anon') < 0) {
      o.name = maskName_(o.name); o.email = maskEmail_(o.email); o.phone = maskPhone_(o.phone);
      o.deletedState = (o.deletedState ? o.deletedState + ' ' : '') + 'anon:' + ymd_(now);
      saveOrder_(o);
      stats.anonymized++;
    }
  });
  log_('maintenance', JSON.stringify(stats));
  return stats;
}

/* ------------------------------------------------------------------ 토스페이먼츠 웹훅 */
function handleTossWebhook_(body) {
  var secret = prop_('TOSS_SECRET_KEY');
  if (!secret) return { ok: false };
  var orderId = String((body.data && body.data.orderId) || body.orderId || '');
  var m = orderId.match(/^(NA\d{6}-[A-Z0-9]{4})-(PAY-[A-Z0-9]{8})$/);
  if (!m) return { ok: false };
  var res = UrlFetchApp.fetch('https://api.tosspayments.com/v1/payments/orders/' + encodeURIComponent(orderId), { headers: { Authorization: 'Basic ' + Utilities.base64Encode(secret + ':') }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return { ok: false };
  var pay = JSON.parse(res.getContentText());
  if (pay.status !== 'DONE') return { ok: true, ignored: pay.status };
  var o = findOrder_(m[1]);
  if (!o) return { ok: false };
  var p = paymentsFor_(o.orderNo).filter(function (x) { return x.id === m[2]; })[0];
  if (!p || p.status === 'confirmed') return { ok: true };
  if (Number(pay.totalAmount) !== p.amount) { log_('toss_amount', orderId); return { ok: false }; }
  confirmPayment_(o, p, 'toss', '가상계좌 입금 확인');
  return { ok: true };
}
