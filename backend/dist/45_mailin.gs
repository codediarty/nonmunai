/**
 * 45_mailin: 고객이 contact@로 따로 보낸 메일을 주문 요청 흐름에 자동으로 붙이기(2026-12-03 운영자 요청
 * '앞으로 자동으로 업데이트하게, 저걸로 개별 메일 오는 거')
 *
 * 네이버웍스 contact@skkc.co.kr → (메일 자동 전달) → 이 스크립트 계정의 Gmail.
 * 5분마다(mailInJob) 새로 들어온 메일을 읽어, 보낸 사람이 논문AI 주문 고객이면
 * 본문(인용한 이전 메일은 뺌)과 첨부를 그 주문에 '메일로 받은 요청'으로 붙이고,
 * 요청 흐름 전체가 담긴 운영자 알림을 한 통 보낸다(설정 mailInNotify).
 * 주문 고객이 아닌 메일(다른 사업 메일, 결제 알림 등)은 아무것도 저장하지 않는다.
 * 운영자가 고객에게 보낸 답장이 들어오면(숨은참조, 전달) '운영자 메일 답장'으로 붙이고 고객 화면에는 보이지 않는다.
 * 주문 찾기: 제목의 주문번호(RE: [논문AI] ... (NA261203-XXXX)) → 없으면 보낸 주소로 진행 중인 가장 최근 주문.
 * 아임웹 '주문에 대한 결제가 완료되었습니다' 메일은 46_imweb으로 넘겨 논문AI 결제를 자동으로 확인한다(2026-12-04).
 *
 * 켜기: 편집기에서 installMailIn()을 한 번 실행(Gmail 읽기 권한 승인). 끄기: 설정 mailIn을 false로.
 */

var MAILIN_MAX_THREADS = 50;
var MAILIN_OVERLAP_MS = 3600000; // 늦게 도착한 메일을 위해 한 시간 겹쳐 읽는다(이미 본 메일은 기록으로 거름)
var ORDER_NO_RE = /NA\d{6}-[A-Z0-9]{4}/g;
var EMAIL_IN_TEXT_RE = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}/g;
// 인용한 이전 메일이 시작되는 줄: 네이버 '-----Original Message-----', Gmail '...님이 작성:', 아웃룩 밑줄
var QUOTE_START_RE = /^\s*(?:-{2,}\s*(?:original message|forwarded message|원본 메일|원본 메시지|전달된 메일|전달된 메시지|전달 메일)\s*-{2,}|_{8,}\s*$|(?:on\s|20\d\d).{0,200}(?:wrote:|님이\s*작성:?)\s*$)/i;
var FWD_SUBJECT_RE = /^\s*(?:\[[^\]]*\]\s*)?(?:fw|fwd|전달)\s*:/i;
var NOTICE_SUBJECT_RE = /^\s*\[논문AI\]/; // 이 서버가 보낸 알림·안내(되돌아온 것은 붙이지 않음)
var HDR_LINE_RE = /^\s*(from|to|cc|sent|date|subject|보낸\s*사람|받는\s*사람|참조|보낸\s*날짜|날짜|제목)\s*:\s*(.*)$/i;
var HDR_KEY = { from: 'from', to: 'to', cc: 'cc', sent: 'date', date: 'date', subject: 'subject', '보낸사람': 'from', '받는사람': 'to', '참조': 'cc', '보낸날짜': 'date', '날짜': 'date', '제목': 'subject' };

function mailInOn_() { return String(setting_('mailIn')).toLowerCase() !== 'false'; }
function emailsIn_(s) { return (String(s || '').match(EMAIL_IN_TEXT_RE) || []).map(function (e) { return e.toLowerCase(); }); }
function kb_(n) { n = Number(n) || 0; return n >= 1048576 ? (Math.round(n / 104857.6) / 10) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB'; }

// 고객이 새로 쓴 부분만: 인용한 이전 메일과 '>' 줄을 뗀다
function stripQuoted_(text) {
  var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  var out = [];
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i];
    if (QUOTE_START_RE.test(l)) break;
    if (/^\s*(?:from|보낸\s*사람)\s*:\s*\S/i.test(l) && out.join('').trim()) break; // 구분선 없이 붙은 이전 메일 머리
    if (/^\s*>/.test(l)) continue;
    out.push(l);
  }
  return out.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// 메일 머리의 날짜: '2026-12-03 (목) 14:51:00 (GMT+09:00)', '2026년 12월 3일 (목) 오후 2:51', 'Thu, Dec 3, 2026 at 2:51 PM'
function parseMailDate_(s) {
  s = String(s || '');
  var m = /(\d{4})\s*[-.\/년]\s*(\d{1,2})\s*[-.\/월]\s*(\d{1,2})[^\d]+?(?:(오전|오후|AM|PM)\s*)?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i.exec(s);
  if (m) {
    var h = Number(m[5]);
    var ap = String(m[4] || m[8] || '').toUpperCase();
    if ((ap === '오후' || ap === 'PM') && h < 12) h += 12;
    if ((ap === '오전' || ap === 'AM') && h === 12) h = 0;
    var p2 = function (v) { return ('0' + v).slice(-2); };
    var d = new Date(m[1] + '-' + p2(m[2]) + '-' + p2(m[3]) + 'T' + p2(h) + ':' + m[6] + ':' + (m[7] || '00') + '+09:00');
    return isNaN(d.getTime()) ? null : d;
  }
  var t = Date.parse(s.replace(/\s+at\s+/i, ' ').replace(/\([^)]*\)/g, ' '));
  return isNaN(t) ? null : new Date(t);
}

// 운영자가 전달(FW)한 메일: 전달된 원래 메일의 머리(보낸 사람·받는 사람·날짜·제목)와 본문
function forwardedBlock_(text) {
  var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  var i = 0;
  while (i < lines.length && !/^\s*(?:-{2,}.*-{2,}\s*)?(?:from|보낸\s*사람)\s*:/i.test(lines[i])) i++;
  if (i >= lines.length) return null;
  // 머리가 한 줄에 붙어 온 경우('-----Original Message----- From: ... To: ... Sent: ...')는 줄을 나눈다
  var first = lines[i].replace(/^\s*-{2,}[^-]*-{2,}\s*/, '').replace(/\s+(to|cc|sent|date|subject|받는\s*사람|참조|보낸\s*날짜|제목)\s*:/gi, '\n$1:');
  var head = first.split('\n');
  var h = {};
  var j = i + 1;
  head.forEach(function (l) { var m = HDR_LINE_RE.exec(l); if (m) h[HDR_KEY[m[1].replace(/\s+/g, '').toLowerCase()]] = m[2]; });
  while (j < lines.length) {
    var m = HDR_LINE_RE.exec(lines[j]);
    if (!m) break;
    h[HDR_KEY[m[1].replace(/\s+/g, '').toLowerCase()]] = m[2];
    j++;
  }
  return { from: emailsIn_(h.from)[0] || '', to: emailsIn_((h.to || '') + ',' + (h.cc || '')), date: parseMailDate_(h.date), subject: h.subject || '', body: stripQuoted_(lines.slice(j).join('\n')) };
}

// 이번 실행에 필요한 것: 운영자 주소, 주문 색인(작성 중·삭제 주문 제외)
function mailInContext_() {
  var me = '';
  try { me = String(Session.getEffectiveUser().getEmail() || '').toLowerCase(); } catch (e) { me = ''; }
  var ops = {};
  operatorEmails_().concat([setting_('replyTo'), setting_('bizEmail'), me]).forEach(function (e) {
    e = String(e || '').toLowerCase().trim();
    if (isEmail_(e)) ops[e] = true;
  });
  var byEmail = {}, byNo = {};
  allOrders_().forEach(function (o) {
    if (o.status === 'draft' || o.deletedState) return;
    byNo[o.orderNo] = o;
    var e = String(o.email || '').toLowerCase().trim();
    if (e) (byEmail[e] = byEmail[e] || []).push(o);
  });
  return { me: me, ops: ops, byEmail: byEmail, byNo: byNo };
}

// 제목의 주문번호가 먼저, 없으면 보낸 주소로 진행 중인 가장 최근 주문(끝난 주문뿐이면 가장 최근 주문)
function pickOrder_(ctx, emails, nos) {
  for (var i = 0; i < nos.length; i++) if (ctx.byNo[nos[i]]) return ctx.byNo[nos[i]];
  var list = [];
  emails.forEach(function (e) { (ctx.byEmail[e] || []).forEach(function (o) { if (list.indexOf(o) < 0) list.push(o); }); });
  if (!list.length) return null;
  var open = list.filter(function (o) { return ['completed', 'cancelled'].indexOf(o.status) < 0; });
  var pool = open.length ? open : list;
  pool.sort(function (a, b) { return ((toDate_(b.createdAt) || 0) - 0) - ((toDate_(a.createdAt) || 0) - 0); });
  return pool[0];
}

// 메일 첨부를 고객 자료(올린 이 'email')로 저장. 같은 이름·크기 파일이 이미 있으면 다시 저장하지 않는다
function storeMailFiles_(o, atts, at) {
  var notes = [];
  if (!atts.length) return notes;
  var have = filesFor_(o.orderNo).filter(function (f) { return f.kind === 'customer'; }).map(function (f) { return { name: f.name, size: Number(f.size) }; });
  var stored = [];
  atts.forEach(function (a) {
    var name = String(a.getName() || '첨부');
    var size = a.getSize();
    var label = '[첨부] ' + name + ' (' + kb_(size) + ')';
    var safe = name.replace(/[\\/:*?"<>|]/g, '_');
    if (have.some(function (f) { return f.name === safe && f.size === size; })) { notes.push(label + ': 같은 파일이 이미 고객 자료에 있음'); return; }
    var ext = (name.split('.').pop() || '').toLowerCase();
    try {
      var f = storeFile_(o, 'customer', ['sav', 'sps', 'spv'].indexOf(ext) >= 0 ? 'data' : 'other', name, a.getContentType(), Utilities.base64Encode(a.getBytes()), 'email');
      stored.push(f.id);
      have.push({ name: f.name, size: f.size });
      notes.push(label + ': 고객 자료에 저장함');
    } catch (e) {
      notes.push(label + ': 저장하지 못함(' + e.message + ')');
    }
  });
  if (stored.length) {
    // 흐름에서 메일 받은 때에 놓이도록 올린 시각을 메일 시각으로
    var sh = sheet_('files');
    rows_('files').forEach(function (r, i) { if (stored.indexOf(String(r[0])) >= 0) sh.getRange(i + 2, 8).setValue(at); });
    invalidate_('files');
  }
  return notes;
}

// 같은 메일을 이미 붙였는지: 같은 주문에 '메일로 받은 요청'이 앞뒤 10분 안에 있고 본문 첫머리가 같으면
function sameMailMsg_(orderNo, at, text) {
  var head = String(text || '').replace(/\s+/g, '').slice(0, 40);
  var atMs = at ? toDate_(at).getTime() : 0;
  return messagesFor_(orderNo).some(function (mm) {
    if (mm.from !== 'customer' || mm.type !== 'email') return false;
    var d = toDate_(mm.at);
    if (!d || !atMs || Math.abs(d.getTime() - atMs) > 600000) return false;
    return !head || String(mm.text || '').replace(/\s+/g, '').indexOf(head) >= 0;
  });
}

function customerMail_(m, ctx, addr, subject, text, at, nos) {
  var hit = pickOrder_(ctx, [addr], nos);
  if (!hit) return 'skip';
  var o = findOrder_(hit.orderNo) || hit;
  at = at || now_();
  var atts = [];
  try { atts = m.getAttachments({ includeInlineImages: false }) || []; } catch (e) { atts = []; }
  var notes = storeMailFiles_(o, atts.slice(0, 10), at);
  text = clean_(text, 3500);
  if (!text && !notes.length) return 'empty';
  // 이미 붙인 메일을 다시 받은 경우(운영자가 지난 메일을 전달해 첨부만 다시 넣을 때 등, 2026-12-04): 본문은 다시 붙이지 않고 새 첨부만 저장
  if (sameMailMsg_(o.orderNo, at, text)) {
    var fresh = notes.filter(function (n) { return /고객 자료에 저장함$/.test(n); });
    if (!fresh.length) return 'dup';
    addHistory_(o.orderNo, '', '', 'system', '이미 붙인 메일의 첨부를 저장함: ' + fresh.join(', ').slice(0, 300));
    log_('mailin', o.orderNo + ' ← ' + addr + ' 첨부만 ' + fresh.length);
    if (String(setting_('mailInNotify')).toLowerCase() !== 'false') {
      try { notifyOperator_(o, '메일로 받은 요청', subject, { text: '이미 붙인 메일의 첨부 파일을 고객 자료에 저장했어요.\n\n' + fresh.join('\n') }); } catch (e) { log_('mailin_notify', e.message); }
    }
    return 'customer';
  }
  var other = String(o.email || '').toLowerCase() !== addr ? '\n\n(보낸 주소: ' + addr + ')' : '';
  var body = (text || '(본문 없이 첨부만 보냄)') + (notes.length ? '\n\n' + notes.join('\n') : '') + other;
  // 운영자도 같은 메일을 받은 메일함에서 보므로 '답하지 않은 메시지'로 세지 않는다
  sheet_('messages').appendRow([o.orderNo, at, 'customer', 'email', cell_(clean_(body, 4000)), 'Y']);
  invalidate_('messages');
  addHistory_(o.orderNo, '', '', 'system', '메일로 받은 요청 자동으로 붙임: ' + String(subject || '').slice(0, 80) + (atts.length ? ' (첨부 ' + atts.length + '개)' : ''));
  log_('mailin', o.orderNo + ' ← ' + addr + (atts.length ? ' 첨부 ' + atts.length : ''));
  if (String(setting_('mailInNotify')).toLowerCase() !== 'false') {
    try { notifyOperator_(o, '메일로 받은 요청', subject, { text: body }); } catch (e) { log_('mailin_notify', e.message); }
  }
  return 'customer';
}

function operatorReply_(ctx, toEmails, nos, text, at) {
  var hit = pickOrder_(ctx, toEmails, nos);
  if (!hit) return 'skip';
  text = clean_(text, 3800);
  if (!text) return 'empty';
  sheet_('messages').appendRow([hit.orderNo, at || now_(), 'admin', 'mail_reply', cell_(text), 'Y']);
  invalidate_('messages');
  markMessagesDone_(hit.orderNo);
  log_('mailin', hit.orderNo + ' 운영자 메일 답장');
  return 'reply';
}

// 메일 한 통 → 'customer'(고객 메일 붙임) | 'reply'(운영자 답장 붙임) | 'skip'·'self'·'empty'(아무것도 저장 안 함)
function ingestMail_(m, ctx) {
  var fromAddr = emailsIn_(m.getFrom())[0] || '';
  if (!fromAddr || fromAddr === ctx.me) return 'self';
  var subject = String(m.getSubject() || '');
  // 아임웹 결제 완료 메일(운영 주소나 아임웹이 보낸 것만): 논문AI 결제를 자동 확인한다(46_imweb, 2026-12-04)
  if (IMWEB_PAID_RE.test(subject) && (ctx.ops[fromAddr] || IMWEB_FROM_RE.test(fromAddr))) return imwebPaidMail_(m, ctx);
  var plain = String(m.getPlainBody() || '');
  var nos = subject.match(ORDER_NO_RE) || [];
  if (!ctx.ops[fromAddr]) return customerMail_(m, ctx, fromAddr, subject, stripQuoted_(plain), m.getDate(), nos);
  // 보낸 사람이 운영자 주소(contact@ 등)인 메일
  if (FWD_SUBJECT_RE.test(subject)) {
    // 운영자가 손으로 전달한 메일: 전달된 원래 메일을 본다
    var fb = forwardedBlock_(plain);
    if (!fb || !fb.from || fb.from === ctx.me) return 'skip';
    var fnos = (subject + ' ' + fb.subject).match(ORDER_NO_RE) || [];
    var fat = fb.date || m.getDate();
    if (ctx.ops[fb.from]) return operatorReply_(ctx, fb.to.filter(function (e) { return !ctx.ops[e] && e !== ctx.me; }), fnos, fb.body, fat);
    return customerMail_(m, ctx, fb.from, fb.subject || subject, fb.body, fat, fnos);
  }
  if (NOTICE_SUBJECT_RE.test(subject)) return 'skip'; // 이 서버가 보낸 알림이 전달되어 돌아온 것
  // 자동 전달이 보낸 사람을 contact@로 바꾸고 원래 주소를 머리에 남긴 경우
  var orig = emailsIn_(m.getHeader('X-Original-From') || m.getHeader('X-Original-Sender') || '')[0];
  if (orig && !ctx.ops[orig] && orig !== ctx.me) return customerMail_(m, ctx, orig, subject, stripQuoted_(plain), m.getDate(), nos);
  // 운영자가 고객에게 보낸 답장(숨은참조로 들어옴)
  var to = emailsIn_(m.getTo() + ',' + m.getCc()).filter(function (e) { return !ctx.ops[e] && e !== ctx.me; });
  if (to.length) return operatorReply_(ctx, to, nos, stripQuoted_(plain), m.getDate());
  return 'skip';
}

function mailInRun_() {
  var p = props_();
  var nowMs = now_().getTime();
  var since = Number(p.getProperty('MAILIN_SINCE') || 0) || nowMs - 6 * 3600000;
  var from = since - MAILIN_OVERLAP_MS;
  var seen = {};
  try { seen = JSON.parse(p.getProperty('MAILIN_SEEN') || '{}') || {}; } catch (e) { seen = {}; }
  var res = { checked: 0, attached: 0, replies: 0, paid: 0 };
  var fresh = [];
  GmailApp.search('in:anywhere after:' + Math.floor(from / 1000), 0, MAILIN_MAX_THREADS).forEach(function (t) {
    t.getMessages().forEach(function (m) {
      var id = m.getId();
      var at = m.getDate();
      var ms = at ? at.getTime() : nowMs;
      if (seen[id] || ms < from) return;
      seen[id] = ms;
      fresh.push({ m: m, ms: ms });
    });
  });
  // 받은 순서대로 붙인다(알림도 그 순서, 운영자 답장은 그 앞의 문의를 '답함'으로)
  fresh.sort(function (a, b) { return a.ms - b.ms; });
  var ctx = null; // 새 메일이 있을 때만 주문 시트를 읽는다
  fresh.forEach(function (f) {
    res.checked++;
    try {
      if (!ctx) ctx = mailInContext_();
      var r = ingestMail_(f.m, ctx);
      if (r === 'customer') res.attached++;
      if (r === 'reply') res.replies++;
      if (r === 'paid' || r === 'added') res.paid++;
    } catch (e) { log_('mailin_error', String(e.message || e).slice(0, 300)); }
  });
  // 다시 읽을 일이 없는 메일(겹쳐 읽는 구간보다 앞)은 기록에서 지운다
  for (var k in seen) if (seen[k] < from) delete seen[k];
  p.setProperty('MAILIN_SEEN', JSON.stringify(seen));
  p.setProperty('MAILIN_SINCE', String(nowMs));
  return res;
}

// 5분마다 트리거가 부른다
function mailInJob() {
  if (!mailInOn_()) return { off: true };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { busy: true };
  try { return mailInRun_(); } finally { lock.releaseLock(); }
}

// 편집기에서 한 번 실행: 5분마다 메일을 읽는 트리거를 만들고 바로 한 번 읽는다(처음이면 Gmail 읽기 권한 승인 창이 뜬다)
function installMailIn() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'mailInJob') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('mailInJob').timeBased().everyMinutes(5).create();
  if (!prop_('MAILIN_SINCE')) props_().setProperty('MAILIN_SINCE', String(now_().getTime() - 6 * 3600000));
  log_('mailin', '자동 붙이기 트리거 설치');
  return mailInJob();
}

// 편집기에서 실행: 자동 붙이기 트리거를 지운다(설정 mailIn=false로도 멈출 수 있다)
function uninstallMailIn() {
  var n = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'mailInJob') { ScriptApp.deleteTrigger(t); n++; } });
  log_('mailin', '자동 붙이기 트리거 삭제 ' + n);
  return { removed: n };
}
