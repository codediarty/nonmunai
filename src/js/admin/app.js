// 운영자 화면: 로그인, 메뉴, 화면 전환
import { auth, aapi, esc, toast, setLogoutHandler, busy } from './core.js';
import { api, apiReady } from '../app/api.js';
import { renderDashboard, renderList } from './dashboard.js';
import { renderOrder } from './order.js';
import { renderSettings, renderCatalog } from './settings.js';
import { renderLedger } from './ledger.js';

// 휴대전화에서는 짧은 이름(세 번째 값)으로 보인다
const NAV = [['#', '오늘의 작업', '오늘'], ['#orders', '주문', '주문'], ['#ledger', '결제 장부', '장부'], ['#catalog', '가격표', '가격'], ['#settings', '설정', '설정']];

export function startAdmin(root) {
  if (location.pathname.replace(/\/+$/, '').endsWith('/admin/settings') && !location.hash) history.replaceState(null, '', location.pathname + '#settings');
  setLogoutHandler(() => login(root));
  window.addEventListener('hashchange', () => route(root));
  if (!apiReady()) { root.innerHTML = '<div class="ad-empty">서버 주소(apiUrl)가 아직 설정되지 않았습니다. site.config.json의 apiUrl을 채운 뒤 다시 배포해 주세요.</div>'; return; }
  if (!auth.get()) login(root); else route(root);
}

function go(hash) { if (location.hash === hash) route(document.getElementById('admin')); else location.hash = hash; }

function headerNav(active) {
  const slot = document.getElementById('adminHeaderSlot');
  if (!slot) return;
  if (!auth.get()) { slot.innerHTML = ''; return; }
  slot.innerHTML = `<nav class="ad-nav" aria-label="운영 메뉴">${NAV.map(([h, t, sh]) => `<a href="${h}" aria-label="${t}"${active === h ? ' aria-current="page"' : ''}><span class="nv-l">${t}</span><span class="nv-s" aria-hidden="true">${sh}</span></a>`).join('')}</nav><button class="btn btn-ghost btn-xs" type="button" id="adLogout">로그아웃</button>`;
  slot.querySelector('#adLogout').addEventListener('click', () => { auth.clear(); login(document.getElementById('admin')); });
}

function route(root) {
  if (!auth.get()) { login(root); return; }
  const h = location.hash || '#';
  window.scrollTo(0, 0);
  const m = h.match(/^#order=([A-Za-z0-9-]+)/);
  if (m) { headerNav('#orders'); renderOrder(root, m[1].toUpperCase(), go); return; }
  if (h.startsWith('#orders')) { headerNav('#orders'); renderList(root, new URLSearchParams(h.split('?')[1] || ''), go); return; }
  if (h.startsWith('#ledger')) { headerNav('#ledger'); renderLedger(root, new URLSearchParams(h.split('?')[1] || ''), go); return; }
  if (h.startsWith('#settings')) { headerNav('#settings'); renderSettings(root); return; }
  if (h.startsWith('#catalog')) { headerNav('#catalog'); renderCatalog(root); return; }
  headerNav('#');
  renderDashboard(root, go);
}

function login(root) {
  headerNav('');
  root.innerHTML = `<div class="ad-login"><form class="ad-card" id="lf"><h1>운영자 로그인</h1><p class="muted small">관리자 비밀번호를 입력하세요. 잊었거나 새로 정하려면 아래 '비밀번호 새로 정하기'를 누르세요.</p>
<div class="field"><label class="label" for="pw">비밀번호</label><input class="input" id="pw" type="password" autocomplete="current-password" required></div>
<p class="wz-err" id="lerr" role="alert"></p><button class="btn btn-primary btn-block" type="submit" id="lbtn">로그인</button>
<button class="ad-link" type="button" id="toReset">비밀번호 새로 정하기</button></form></div>`;
  const f = root.querySelector('#lf');
  root.querySelector('#toReset').addEventListener('click', () => resetPassword(root));
  root.querySelector('#pw').focus();
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = root.querySelector('#lbtn');
    busy(btn, true);
    try {
      const r = await api('adminLogin', { password: root.querySelector('#pw').value }, { retries: 0 });
      auth.set(r.adminToken, r.expiresIn);
      route(root);
    } catch (ex) {
      root.querySelector('#lerr').textContent = ex.code === 'rate_limited' ? '로그인을 여러 번 실패했습니다. 15분 뒤에 다시 시도하거나 비밀번호를 새로 정해 주세요.' : ex.message;
      busy(btn, false);
    }
  });
}

// 비밀번호 새로 정하기(2026-12-01 운영자 요청): 운영자 메일로 받은 6자리 확인 코드를 넣고 8자 이상으로 정하면 바로 로그인
function resetPassword(root) {
  headerNav('');
  root.innerHTML = `<div class="ad-login"><form class="ad-card" id="rf" novalidate><h1>비밀번호 새로 정하기</h1>
<p class="muted small">운영자 메일로 6자리 확인 코드를 보내 드려요. 코드를 넣고 새 비밀번호(8자 이상)를 정하면 바로 로그인돼요.</p>
<button class="btn btn-soft btn-block" type="button" id="rsSend">운영자 메일로 확인 코드 받기</button>
<p class="rs-sent" id="rsSent" role="status" hidden></p>
<div class="field"><label class="label" for="rsCode">확인 코드 6자리</label><input class="input" id="rsCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></div>
<div class="field"><label class="label" for="rsPw">새 비밀번호 <small>8자 이상</small></label><input class="input" id="rsPw" type="password" autocomplete="new-password"></div>
<div class="field"><label class="label" for="rsPw2">새 비밀번호 한 번 더</label><input class="input" id="rsPw2" type="password" autocomplete="new-password"></div>
<p class="wz-err" id="rsErr" role="alert"></p><button class="btn btn-primary btn-block" type="submit" id="rsGo">비밀번호 정하고 로그인</button>
<button class="ad-link" type="button" id="toLogin">로그인으로 돌아가기</button></form></div>`;
  const $ = (s) => root.querySelector(s);
  const err = (t) => { $('#rsErr').textContent = t || ''; };
  $('#toLogin').addEventListener('click', () => login(root));
  $('#rsCode').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); });
  $('#rsSend').addEventListener('click', async () => {
    const btn = $('#rsSend');
    err('');
    busy(btn, true);
    try {
      const r = await api('adminResetRequest', {}, { retries: 0 });
      const box = $('#rsSent');
      box.hidden = false;
      box.textContent = `${(r.to || []).join(', ')}(으)로 확인 코드를 보냈어요. ${r.minutes || 15}분 안에 입력해 주세요.`;
      busy(btn, false);
      btn.textContent = '코드 다시 받기';
      $('#rsCode').focus();
    } catch (ex) {
      err(ex.code === 'rate_limited' ? '확인 코드는 한 시간에 3번까지 받을 수 있어요. 받은 메일의 코드를 넣거나 잠시 뒤에 다시 받아 주세요.' : ex.message);
      busy(btn, false);
    }
  });
  $('#rf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = $('#rsCode').value.trim();
    const pw = $('#rsPw').value;
    if (!/^\d{6}$/.test(code)) { err('메일로 받은 확인 코드 6자리를 넣어 주세요.'); $('#rsCode').focus(); return; }
    if (pw.length < 8) { err('새 비밀번호는 8자 이상으로 정해 주세요.'); $('#rsPw').focus(); return; }
    if (pw !== $('#rsPw2').value) { err('새 비밀번호 두 칸이 서로 달라요.'); $('#rsPw2').focus(); return; }
    const btn = $('#rsGo');
    err('');
    busy(btn, true);
    try {
      const r = await api('adminResetPassword', { code, next: pw }, { retries: 0 });
      auth.set(r.adminToken, r.expiresIn);
      route(root);
      toast('비밀번호를 새로 정했어요. 다음부터 이 비밀번호로 로그인하세요.');
    } catch (ex) {
      err(ex.code === 'rate_limited' ? '여러 번 시도했어요. 15분 뒤에 다시 해 주세요.' : ex.message);
      busy(btn, false);
    }
  });
}

export { aapi, esc, toast };
