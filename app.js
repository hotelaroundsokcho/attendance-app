/* ============================================================
 * 호텔어라운드 속초 - 메이드 출근확인 및 점심식사 확인 앱
 * Hotel Around Sokcho - Maid Check-In & Lunch App
 * app.js (독립 프론트엔드 / Apps Script 백엔드 연동)
 * 모든 사용자 문구 한영 병기 (Korean/English bilingual UI)
 *
 * [2026-07-11 정책 변경 반영]
 * - 출근이 점심 선택보다 우선한다 (점심 미선택이어도 출근 가능)
 * - 점심은 13:00까지 메이드가 직접 선택/변경 가능
 * - 13:00 이후에는 메이드 직접 변경 불가, 관리자만 adminUpdateLunch로 수정 가능
 * ============================================================ */

const CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbwXkuzb1Sl-YsVBiBQn6SNJ7yYEuSlldFsU5IiRBNHotlyC6c7ZKfU0ZftmRZN-EOc7/exec',
  DEVICE_TOKEN_KEY: 'attn_device_token',
  ADMIN_TOKEN_KEY: 'attn_admin_token',
  ADMIN_USER_KEY: 'attn_admin_user',
  ADMIN_ROLE_KEY: 'attn_admin_role',
  ADMIN_AT_KEY: 'attn_admin_at',        // 관리자 로그인 시각(ms). 매일 20:30 만료 판정용
  SLOW_MS: 1200
};

/* ---------------------------------------------------------
 * 0. 유틸: 기기 토큰, DOM 헬퍼, 토스트, 로딩 오버레이
 * --------------------------------------------------------- */
function getDeviceToken() {
  let t = localStorage.getItem(CONFIG.DEVICE_TOKEN_KEY);
  if (!t) {
    t = (crypto.randomUUID ? crypto.randomUUID() : (Date.now() + '-' + Math.random().toString(16).slice(2)));
    localStorage.setItem(CONFIG.DEVICE_TOKEN_KEY, t);
  }
  return t;
}

const $ = (sel, root) => (root || document).querySelector(sel);
const $all = (sel, root) => Array.from((root || document).querySelectorAll(sel));

function showScreen(id) {
  $all('.screen').forEach(s => s.classList.remove('on'));
  const el = document.getElementById(id);
  if (el) el.classList.add('on');
  window.scrollTo(0, 0);
}

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 3200);
}

let overlaySlowTimer = null;
let overlayDepth = 0;
function showOverlay(msg) {
  overlayDepth++;
  const ov = $('#overlay');
  $('.msg', ov).textContent = msg || '처리 중... Processing...';
  ov.classList.remove('slow');
  ov.classList.add('on');
  clearTimeout(overlaySlowTimer);
  overlaySlowTimer = setTimeout(() => ov.classList.add('slow'), CONFIG.SLOW_MS);
}
function hideOverlay() {
  overlayDepth = Math.max(0, overlayDepth - 1);
  if (overlayDepth === 0) {
    clearTimeout(overlaySlowTimer);
    $('#overlay').classList.remove('on', 'slow');
  }
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------------------------------------------------------
 * 1. 에러 코드 -> 사용자 메시지 매핑 (한영 병기)
 * --------------------------------------------------------- */
const ERR_MSG = {
  WRONG_CREDENTIALS: '아이디 또는 비밀번호를 확인해 주세요. / Check your username and password.',
  LOCKED: '로그인 시도가 너무 많아요. 10분 뒤에 다시 시도해 주세요. / Too many attempts. Try again in 10 minutes.',
  SSO_NOT_LINKED: '포털 계정이 출근관리 관리자와 아직 연결되지 않았어요. 아이디·비밀번호로 들어가 주세요. / Portal account not linked yet.',
  SSO_FORBIDDEN: '포털에서 이 기능을 쓸 수 없는 계정이에요. / This portal account is not allowed here.',
  SSO_AMBIGUOUS: '포털 계정이 여러 관리자에 연결되어 있어요. 마스터에게 문의해 주세요. / Portal account linked to multiple admins.',
  EMPTY_REQUEST: '요청이 비어 있습니다. 다시 시도해 주세요. / The request was empty. Please try again.',
  UNKNOWN_ACTION: '알 수 없는 요청입니다. / Unknown request.',
  SERVER_ERROR: '서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요. / A server error occurred. Please try again shortly.',
  NO_TOKEN: '로그인이 필요합니다. / Please sign in.',
  SESSION_EXPIRED: '로그인이 만료되었습니다. 다시 로그인해 주세요. / Your session expired. Please sign in again.',
  MISSING_FIELDS: '필요한 정보가 빠졌습니다. 모두 입력해 주세요. / Some required information is missing. Please fill in everything.',
  INVALID_PIN_FORMAT: 'PIN은 숫자 4자리여야 합니다. / The PIN must be exactly 4 digits.',
  MAID_NOT_FOUND: '명단에서 이름을 찾을 수 없습니다. / Your name was not found in the list.',
  MAID_NOT_ACTIVE: '사용이 중지된 이름입니다. 관리자에게 문의해 주세요. / This name is deactivated. Please contact the manager.',
  ALREADY_REGISTERED: '이미 PIN이 등록되어 있습니다. PIN을 입력해 주세요. / A PIN is already registered. Please enter your PIN.',
  NOT_REGISTERED: '아직 PIN이 등록되지 않았습니다. 먼저 PIN을 만들어 주세요. / No PIN registered yet. Please create your PIN first.',
  WRONG_PIN: 'PIN이 올바르지 않습니다. / Incorrect PIN.',
  DEVICE_NOT_APPROVED: '이 폰은 아직 승인되지 않았습니다. 스탭에게 새 폰 승인을 요청해 주세요. 요청은 이미 전달되었습니다. / This phone is not approved yet. Please ask staff to approve it. Your request has been sent. / Энэ утас хараахан зөвшөөрөгдөөгүй байна. Ажилтнаас зөвшөөрүүлнэ үү.',
  DEVICE_REQUIRED: '폰 정보를 읽지 못했습니다. 시크릿 모드를 끄고 다시 열어 주세요. / Could not read this phone. Turn off private mode and open the page again. / Утасны мэдээллийг уншиж чадсангүй. Хувийн горимыг унтрааж дахин нээнэ үү.',
  DEVICE_MISMATCH: '처음 등록한 폰이 아닙니다. 관리자에게 PIN 초기화를 요청해 주세요. / This is not your original phone. Please ask the manager to reset your PIN.',
  ALREADY_CHECKED_IN: '오늘은 이미 출근 처리되었습니다. / You have already checked in today.',
  NOT_CHECKED_IN_TODAY: '오늘 출근 기록이 없습니다. 먼저 출근해 주세요. / No check-in record today. Please check in first.',
  LUNCH_LOCKED: '점심 변경 마감(13:00)이 지났습니다. 변경이 필요하면 관리자에게 문의해 주세요. / The 13:00 lunch deadline has passed. Please contact the manager if you need a change.',
  ADMIN_NOT_FOUND: '관리자 계정을 찾을 수 없습니다. / Manager account not found.',
  WRONG_PASSWORD: '비밀번호가 올바르지 않습니다. / Incorrect password.',
  MISSING_NAME: '이름을 입력해 주세요. / Please enter a name.',
  MASTER_ONLY: '마스터 관리자만 할 수 있는 작업입니다. / Only the master admin can do this.',
  USERNAME_TAKEN: '이미 사용 중인 아이디입니다. / This username is already in use.',
  CANNOT_DELETE_SELF: '자기 자신은 삭제할 수 없습니다. / You cannot delete your own account.',
  CANNOT_DELETE_MASTER: '마스터 계정은 삭제할 수 없습니다. / The master account cannot be deleted.',
  ALREADY_MASTER: '이미 마스터 권한을 가지고 있습니다. / This account is already the master.',
  TARGET_NOT_FOUND: '대상 계정을 찾을 수 없습니다. / Target account not found.',
  SELF_NOT_FOUND: '내 계정 정보를 찾을 수 없습니다. 다시 로그인해 주세요. / Your account was not found. Please sign in again.'
};
function errMsg(code) {
  return ERR_MSG[code] || ('오류가 발생했습니다 (' + code + '). / An error occurred (' + code + ').');
}

/* ---------------------------------------------------------
 * 2. API 래퍼 (Apps Script: text/plain POST로 preflight 회피)
 * --------------------------------------------------------- */
async function api(payload, opt) {
  opt = opt || {};
  if (!opt.silent) showOverlay(opt.msg);
  try {
    const res = await fetch(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    return data;
  } catch (e) {
    return { success: false, error: 'NETWORK', _detail: String(e) };
  } finally {
    if (!opt.silent) hideOverlay();
  }
}
function apiFail(data) {
  if (!data) { toast('응답이 없습니다. / No response.'); return true; }
  if (data.success) return false;
  if (data.error === 'NETWORK') {
    toast('네트워크 연결을 확인해 주세요. / Please check your network connection.');
    return true;
  }
  toast(errMsg(data.error));
  return true;
}

/* ---------------------------------------------------------
 * 3. 메이드: 이름 선택
 * --------------------------------------------------------- */
async function loadNameGrid() {
  const data = await api({ action: 'getMaidList' }, { msg: '명단을 불러오는 중... Loading names...' });
  if (apiFail(data)) return;
  const grid = $('#name-grid');
  grid.innerHTML = '';
  const maids = data.maids || [];
  $('#name-empty').style.display = maids.length ? 'none' : 'block';
  maids.forEach(m => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = m.name;
    b.addEventListener('click', () => openPinScreen(m));
    grid.appendChild(b);
  });
  showScreen('scr-name');
}

/* ---------------------------------------------------------
 * 4. 메이드: PIN 등록 / 입력 / 재설정
 * --------------------------------------------------------- */
let currentMaid = null; // {maidId, name, hasPin}
let pinMode = null; // 'register' | 'login' | 'reset'

function setupPinBoxes() {
  ['#pin-box1', '#pin-box2'].forEach(boxSel => {
    const inputs = $all('input', $(boxSel));
    inputs.forEach((inp, i) => {
      inp.addEventListener('input', () => {
        inp.value = inp.value.replace(/\D/g, '').slice(0, 1);
        if (inp.value && i < inputs.length - 1) inputs[i + 1].focus();
      });
      inp.addEventListener('keydown', e => {
        if (e.key === 'Backspace' && !inp.value && i > 0) inputs[i - 1].focus();
      });
    });
  });
}
function readPin(boxSel) {
  return $all('input', $(boxSel)).map(i => i.value).join('');
}
function clearPins() {
  $all('#pin-box1 input, #pin-box2 input').forEach(i => { i.value = ''; });
  $('#pin-err').textContent = '';
}
function focusFirstPin() {
  const first = $('#pin-box1 input');
  if (first) first.focus();
}

function openPinScreen(maid) {
  currentMaid = maid;
  pinMode = maid.hasPin ? 'login' : 'register';
  renderPinScreen();
  showScreen('scr-pin');
  focusFirstPin();
}

function renderPinScreen() {
  clearPins();
  const name = escapeHtml(currentMaid.name);
  if (pinMode === 'register') {
    $('#pin-title').innerHTML = name + '님, 처음 오셨네요!<span class="en">Welcome, ' + name + '!</span>';
    $('#pin-sub').innerHTML = '앞으로 사용할 비밀번호(PIN) 4자리를 만들어 주세요.<span class="en">Please create a 4-digit PIN to use from now on.</span>';
    $('#pin-confirm-wrap').style.display = 'block';
    $('#pin-reset-link').style.display = 'none';
  } else if (pinMode === 'login') {
    $('#pin-title').innerHTML = name + '님, 안녕하세요!<span class="en">Hello, ' + name + '!</span>';
    $('#pin-sub').innerHTML = '비밀번호(PIN) 4자리를 입력해 주세요.<span class="en">Please enter your 4-digit PIN.</span>';
    $('#pin-confirm-wrap').style.display = 'none';
    $('#pin-reset-link').style.display = 'block';
  } else { // reset
    $('#pin-title').innerHTML = 'PIN 다시 만들기<span class="en">Reset your PIN</span>';
    $('#pin-sub').innerHTML = '새로 사용할 PIN 4자리를 입력해 주세요. (처음 등록했던 폰에서만 가능)<span class="en">Enter a new 4-digit PIN. (Only possible on your original phone.)</span>';
    $('#pin-confirm-wrap').style.display = 'block';
    $('#pin-reset-link').style.display = 'none';
  }
}

async function submitPin() {
  const pin1 = readPin('#pin-box1');
  if (pin1.length !== 4) {
    $('#pin-err').textContent = '숫자 4자리를 모두 입력해 주세요. / Please enter all 4 digits.';
    return;
  }
  if (pinMode === 'register' || pinMode === 'reset') {
    const pin2 = readPin('#pin-box2');
    if (pin1 !== pin2) {
      $('#pin-err').textContent = '두 번 입력한 PIN이 서로 다릅니다. / The two PINs do not match.';
      return;
    }
  }
  $('#pin-err').textContent = '';

  if (pinMode === 'register') {
    const data = await api({
      action: 'registerMaid',
      maidId: currentMaid.maidId,
      pin: pin1,
      deviceToken: getDeviceToken()
    }, { msg: 'PIN 등록 중... Registering PIN...' });
    if (data.success) {
      toast('PIN이 등록되었습니다. / Your PIN has been registered.');
      currentMaid.hasPin = true;
      enterMain();
    } else if (data.error === 'ALREADY_REGISTERED') {
      toast(errMsg(data.error));
      pinMode = 'login'; renderPinScreen(); focusFirstPin();
    } else {
      apiFail(data); clearPins(); focusFirstPin();
    }
  } else if (pinMode === 'login') {
    const data = await api({
      action: 'loginMaid',
      maidId: currentMaid.maidId,
      pin: pin1
    }, { msg: '확인 중... Checking...' });
    if (data.success) {
      enterMain();
    } else if (data.error === 'NOT_REGISTERED') {
      toast(errMsg(data.error));
      pinMode = 'register'; renderPinScreen(); focusFirstPin();
    } else {
      apiFail(data); clearPins(); focusFirstPin();
    }
  } else { // reset
    const data = await api({
      action: 'resetPin',
      maidId: currentMaid.maidId,
      deviceToken: getDeviceToken(),
      newPin: pin1
    }, { msg: 'PIN 변경 중... Updating PIN...' });
    if (data.success) {
      toast('새 PIN이 저장되었습니다. / Your new PIN has been saved.');
      pinMode = 'login'; renderPinScreen(); focusFirstPin();
    } else {
      apiFail(data); clearPins(); focusFirstPin();
    }
  }
}

/* ---------------------------------------------------------
 * 5. 메이드: 메인 (출근 / 점심)
 * --------------------------------------------------------- */
let preLunch = null; // 출근 전 선택한 점심 값 'Y' | 'N' | null(미선택)

function todayLabel() {
  const d = new Date();
  const ko = d.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
  const en = d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' });
  return ko + ' · ' + en;
}
function isLunchYes(v) { return v === 'Y' || v === '먹음' || v === '먹어요'; }
function isLunchNo(v) { return v === 'N' || v === '안먹음' || v === '안 먹어요'; }
function lunchLabel(v) {
  if (isLunchYes(v)) return '먹음/Yes';
  if (isLunchNo(v)) return '안먹음/No';
  return '-';
}

async function enterMain() {
  $('#main-name').textContent = currentMaid.name;
  $('#main-date').textContent = todayLabel();
  const data = await api({ action: 'checkStatusToday', maidId: currentMaid.maidId }, { msg: '오늘 기록 확인 중... Checking today...' });
  if (apiFail(data)) { showScreen('scr-name'); return; }
  if (data.checkedIn) {
    renderAfterCheckin(data.checkInTime, data.lunch, data.lunchUpdatedAt, data.lunchLocked);
  } else {
    preLunch = null;
    paintLunchToggle('#lunch-pre', null);
    $('#before-checkin').style.display = 'block';
    $('#after-checkin').style.display = 'none';
    setHousekeepingLink(false);
    renderPrecheckinNotice(data.lunchLocked);
  }
  showScreen('scr-main');
}

function renderPrecheckinNotice(lunchLocked) {
  const el = $('#precheckin-notice');
  if (lunchLocked) {
    el.className = 'notice locked';
    el.innerHTML = '⚠ 이미 13:00이 지났습니다. 지금 점심을 정하지 않으면 자동으로 "안 먹어요"로 처리돼요.<span class="en">It is already past 13:00. If you do not choose now, lunch will automatically be set to "No".</span>';
  } else {
    el.className = 'notice';
    el.innerHTML = '점심을 아직 정하지 않았어도 출근할 수 있어요. 점심은 13:00까지 언제든 정하거나 바꿀 수 있습니다.<span class="en">You can check in even without choosing lunch yet. You can pick or change it anytime until 13:00.</span>';
  }
}

function paintLunchToggle(sel, v) {
  $all('button', $(sel)).forEach(b => {
    b.classList.remove('on-y', 'on-n');
    if (v && b.dataset.v === v) b.classList.add(v === 'Y' ? 'on-y' : 'on-n');
  });
}

/* 정비앱 이동 버튼: 출근이 확인된 화면에서만 보인다 (그 밖의 모든 상태에서는 숨김) */
function setHousekeepingLink(on) {
  const a = $('#go-housekeeping');
  if (a) a.hidden = !on;
}

function renderAfterCheckin(checkInTime, lunch, lunchUpdatedAt, lunchLocked) {
  $('#before-checkin').style.display = 'none';
  $('#after-checkin').style.display = 'block';
  setHousekeepingLink(true);
  $('#done-time').textContent = checkInTime || '';
  const v = isLunchYes(lunch) ? 'Y' : (isLunchNo(lunch) ? 'N' : null);
  paintLunchToggle('#lunch-post', v);

  const postButtons = $all('#lunch-post button');
  const noticeEl = $('#lunch-notice');
  if (lunchLocked) {
    postButtons.forEach(b => { b.disabled = true; });
    noticeEl.className = 'notice locked';
    noticeEl.innerHTML = '🔒&nbsp;13:00&nbsp;마감으로&nbsp;더&nbsp;이상&nbsp;직접&nbsp;변경할&nbsp;수&nbsp;없어요.<br>변경이 필요하면 관리자에게 문의해 주세요.<span class="en">The 13:00 deadline has passed — you can no longer change this yourself. Please contact the manager if you need a change.</span>';
  } else {
    postButtons.forEach(b => { b.disabled = false; });
    noticeEl.className = 'notice';
    noticeEl.innerHTML = '점심은 13:00까지 언제든 바꿀 수 있어요.<span class="en">You can change your lunch anytime until 13:00.</span>';
  }

  $('#lunch-updated').textContent = lunchUpdatedAt
    ? ('마지막 변경 Last change: ' + lunchUpdatedAt)
    : '';
}

async function doCheckIn() {
  // 정책 변경: 점심 미선택이어도 출근 가능. preLunch가 없으면 빈 값으로 전송한다.
  const data = await api({
    action: 'checkIn',
    maidId: currentMaid.maidId,
    lunch: preLunch || '',
    deviceToken: getDeviceToken(),
    ua: String(navigator.userAgent || '').slice(0, 120)
  }, { msg: '출근 처리 중... Checking in...' });
  if (data.success) {
    toast('출근이 완료되었습니다! / You are checked in!');
    renderAfterCheckin(data.checkInTime, data.lunch, null, data.lunchLocked);
  } else if (data.error === 'ALREADY_CHECKED_IN') {
    toast(errMsg(data.error));
    enterMain();
  } else {
    apiFail(data);
  }
}

async function changeLunch(v) {
  const data = await api({
    action: 'updateLunch',
    maidId: currentMaid.maidId,
    lunch: v
  }, { msg: '점심 변경 중... Updating lunch...' });
  if (data.success) {
    toast('점심 선택이 변경되었습니다. / Your lunch choice has been updated.');
    paintLunchToggle('#lunch-post', v);
    $('#lunch-updated').textContent = data.lunchUpdatedAt
      ? ('마지막 변경 Last change: ' + data.lunchUpdatedAt)
      : '';
  } else if (data.error === 'NOT_CHECKED_IN_TODAY') {
    toast(errMsg(data.error));
    enterMain();
  } else if (data.error === 'LUNCH_LOCKED') {
    // 마감 이후 상태를 화면에도 반영 (재조회하여 잠금 UI로 갱신)
    toast(errMsg(data.error));
    enterMain();
  } else {
    apiFail(data);
  }
}

/* ---------------------------------------------------------
 * 6. 관리자: 로그인 / 세션
 * --------------------------------------------------------- */
function admToken() { return sessionStorage.getItem(CONFIG.ADMIN_TOKEN_KEY) || ''; }
function admUser() { return sessionStorage.getItem(CONFIG.ADMIN_USER_KEY) || ''; }
function admRole() { return sessionStorage.getItem(CONFIG.ADMIN_ROLE_KEY) || ''; }
/* 매일 저녁 8시 30분(한국시간) 만료: 관리자 로그인 시각이 지난 20:30 보다 앞서면 만료. 시각이 없는 이전 세션도 만료로 본다(포털이 유효하면 자동으로 다시 들어온다). */
function admDailyExpired() {
  const C = window.HaBridge && window.HaBridge.cutoff;
  if (!C) return false;
  return C.expired(Number(sessionStorage.getItem(CONFIG.ADMIN_AT_KEY)) || 0, Date.now());
}

/* 관리자 로그아웃·만료 시 직원 포털로 보낸다. 주소에 ?direct=1 이 있으면 보내지 않는다(비상 접속). 메이드 화면은 이 경로를 쓰지 않는다. */
function admToPortal(reason) { return !!(window.HaBridge && window.HaBridge.toPortal(reason)); }

function backToLoginOnExpire() {
  sessionStorage.removeItem(CONFIG.ADMIN_TOKEN_KEY);
  sessionStorage.removeItem(CONFIG.ADMIN_USER_KEY);
  sessionStorage.removeItem(CONFIG.ADMIN_ROLE_KEY);
  sessionStorage.removeItem(CONFIG.ADMIN_AT_KEY);
  $('#whoami').textContent = '';
  if (admToPortal('')) return;
  toast(errMsg('SESSION_EXPIRED'));
  showScreen('scr-admin-login');
}
function handleAdminErr(data) {
  if (data && (data.error === 'NO_TOKEN' || data.error === 'SESSION_EXPIRED')) {
    backToLoginOnExpire();
    return true;
  }
  return false;
}
async function adminApi(payload, opt) {
  payload.token = admToken();
  const data = await api(payload, opt);
  if (handleAdminErr(data)) return null;
  return data;
}

async function adminLogin() {
  const username = $('#adm-id').value.trim();
  const password = $('#adm-pw').value;
  if (!username || !password) {
    toast('아이디와 비밀번호를 입력해 주세요. / Please enter your username and password.');
    return;
  }
  const data = await api({ action: 'adminLogin', username, password }, { msg: '로그인 중... Signing in...' });
  if (apiFail(data)) return;
  sessionStorage.setItem(CONFIG.ADMIN_TOKEN_KEY, data.token);
  sessionStorage.setItem(CONFIG.ADMIN_USER_KEY, data.username || username);
  sessionStorage.setItem(CONFIG.ADMIN_ROLE_KEY, data.role || '');
  sessionStorage.setItem(CONFIG.ADMIN_AT_KEY, String(Date.now()));
  $('#adm-pw').value = '';
  showAdmin();
}

/* 직원 포털 로그인 이어받기: 성공하면 true. 포털 로그인이 없거나 실패하면 false (비밀번호 화면 유지) */
async function adminSsoLogin() {
  if (!(window.PortalSSO && typeof window.PortalSSO.getIdToken === 'function')) return false;
  let idToken = null;
  try { idToken = await window.PortalSSO.getIdToken(); } catch (e) { idToken = null; }
  if (!idToken) return false;
  const data = await api({ action: 'adminSsoLogin', idToken }, { msg: '포털 계정 확인 중... Checking portal account...' });
  if (data && data.success && data.token) {
    sessionStorage.setItem(CONFIG.ADMIN_TOKEN_KEY, data.token);
    sessionStorage.setItem(CONFIG.ADMIN_USER_KEY, data.username || '');
    sessionStorage.setItem(CONFIG.ADMIN_ROLE_KEY, data.role || '');
    sessionStorage.setItem(CONFIG.ADMIN_AT_KEY, String(Date.now()));
    showAdmin();
    return true;
  }
  if (data && data.error && data.error !== 'SSO_BAD_TOKEN' && data.error !== 'SSO_REPLAY') toast(errMsg(data.error));
  return false;
}

function adminLogout() {
  sessionStorage.removeItem(CONFIG.ADMIN_TOKEN_KEY);
  sessionStorage.removeItem(CONFIG.ADMIN_USER_KEY);
  sessionStorage.removeItem(CONFIG.ADMIN_ROLE_KEY);
  sessionStorage.removeItem(CONFIG.ADMIN_AT_KEY);
  $('#whoami').textContent = '';
  if (admToPortal('')) return;
  toast('로그아웃되었습니다. / Signed out.');
  loadNameGrid();
}

function showAdmin() {
  $('#whoami').textContent = admUser() + (admRole() === 'master' ? ' (master)' : '');
  switchTab('dash');
  showScreen('scr-admin');
  loadDash();
}

/* ---------------------------------------------------------
 * 7. 관리자: 탭 / 현황 대시보드
 * --------------------------------------------------------- */
function switchTab(name) {
  $all('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  ['dash', 'maids', 'admins', 'export'].forEach(t => {
    $('#tab-' + t).style.display = (t === name) ? 'block' : 'none';
  });
  if (name === 'dash') { loadDash(); initCalDate(); }
  if (name === 'maids') loadMaids();
  if (name === 'admins') loadAdmins();
  if (name === 'export') initExportDates();
}

let lastDashData = null;

async function loadDash() {
  const data = await adminApi({ action: 'adminGetDashboard' }, { msg: '현황 불러오는 중... Loading status...' });
  if (!data) return;
  if (apiFail(data)) return;
  lastDashData = data;
  $('#st-total').textContent = data.totalMaids != null ? data.totalMaids : '-';
  $('#st-in').textContent = data.checkedInCount != null ? data.checkedInCount : '-';
  $('#st-y').textContent = data.lunchYes != null ? data.lunchYes : '-';
  $('#st-n').textContent = data.lunchNo != null ? data.lunchNo : '-';

  $('#dash-lunch-lock-notice').style.display = data.lunchLocked ? 'block' : 'none';

    // [2026-07-18] 표(table) → 컴팩트 리스트(.ci-row)로 렌더링 변경.
  // #tbl-in은 이제 <table>이 아니라 <div class="ci-list">이다.
  const inBody = $('#tbl-in');
  inBody.innerHTML = '';
  (data.checkedInList || []).forEach(r => {
  const name = r.name || r.maidName;
  const lv = r.lunch;
  const pill = isLunchYes(lv) ? '<span class="pill y">먹음/Yes</span>'
  : isLunchNo(lv) ? '<span class="pill n">안먹음/No</span>'
  : '<span class="pill gray">-</span>';
  const updated = r.lunchUpdatedAt ? '<span class="ci-updated">변경 ' + escapeHtml(r.lunchUpdatedAt) + '</span>' : '';
  const row = document.createElement('div');
  row.className = 'ci-row';
  row.innerHTML = '<div class="ci-left">'
  + '<div class="ci-name">' + escapeHtml(name) + '</div>'
  + '<div class="ci-lunch-line">' + pill + updated + '</div>'
  + '</div>'
  + '<div class="ci-right">'
  + '<div class="ci-time">' + escapeHtml(r.checkInTime || '') + '</div>'
  + '<div class="row-actions">'
  + '<button class="btn small" data-lunch-edit="Y" data-id="' + r.maidId + '" data-name="' + escapeHtml(name) + '">먹음<span class="en">Yes</span></button>'
  + '<button class="btn small danger" data-lunch-edit="N" data-id="' + r.maidId + '" data-name="' + escapeHtml(name) + '">안먹음<span class="en">No</span></button>'
  + '</div>'
  + '</div>';
  inBody.appendChild(row);
  });
  if (!(data.checkedInList || []).length) {
  inBody.innerHTML = '<p class="notice ci-empty">아직 출근한 메이드가 없습니다. / No one has checked in yet.</p>';
  }

  const outBody = $('#tbl-out tbody');
  outBody.innerHTML = '';
  (data.notCheckedInList || []).forEach(r => {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td>' + escapeHtml(r.name || r.maidName) + '</td>';
    outBody.appendChild(tr);
  });
  if (!(data.notCheckedInList || []).length) {
    outBody.innerHTML = '<tr><td class="notice">미출근 인원이 없습니다. / Everyone has checked in.</td></tr>';
  }
}

/* ---------------------------------------------------------
 * 7-0. 관리자: 대시보드에서 점심 값 직접 수정 (13:00 마감 이후에도 항상 허용)
 * --------------------------------------------------------- */
async function adminEditLunch(maidId, lunch, name) {
  const data = await adminApi({ action: 'adminUpdateLunch', maidId, lunch }, { msg: (name || '') + ' 점심 수정 중... Updating lunch...' });
  if (!data) return;
  if (apiFail(data)) return;
  toast((name || '') + '님 점심이 "' + (lunch === 'Y' ? '먹음' : '안먹음') + '"으로 수정되었습니다. / Lunch updated to "' + (lunch === 'Y' ? 'Yes' : 'No') + '".');
  loadDash();
}

/* ---------------------------------------------------------
 * 7-1. 관리자: 대시보드 카드 → 상세 모달
 * --------------------------------------------------------- */
function lunchPillHtml(lv) {
  return isLunchYes(lv) ? '<span class="pill y">먹음/Yes</span>'
    : isLunchNo(lv) ? '<span class="pill n">안먹음/No</span>'
    : '<span class="pill gray">-</span>';
}

function checkedInTableHtml(rows) {
  if (!rows.length) return '<p class="notice" style="text-align:left">해당하는 인원이 없습니다. / No one matches.</p>';
  let html = '<table class="list"><thead><tr><th>이름 <span class="slash-en">Name</span></th><th>출근 <span class="slash-en">In</span></th><th>점심 <span class="slash-en">Lunch</span></th><th>점심변경 <span class="slash-en">Updated</span></th></tr></thead><tbody>';
  rows.forEach(r => {
    html += '<tr><td>' + escapeHtml(r.name || r.maidName) + '</td><td>' + escapeHtml(r.checkInTime || '') + '</td><td>' + lunchPillHtml(r.lunch) + '</td><td>' + escapeHtml(r.lunchUpdatedAt || '') + '</td></tr>';
  });
  return html + '</tbody></table>';
}

function openDetailModal(titleHtml, bodyHtml) {
  $('#detail-title').innerHTML = titleHtml;
  $('#detail-body').innerHTML = bodyHtml;
  $('#detail-modal').classList.add('on');
}
function closeDetailModal() {
  $('#detail-modal').classList.remove('on');
}

function showDashDetail(key) {
  if (!lastDashData) {
    toast('현황을 아직 불러오는 중입니다. 잠시 후 다시 시도해 주세요. / Status is still loading. Please try again shortly.');
    return;
  }
  const checkedIn = lastDashData.checkedInList || [];
  const notIn = lastDashData.notCheckedInList || [];

  if (key === 'total') {
    let html = '<table class="list"><thead><tr><th>이름 <span class="slash-en">Name</span></th><th>상태 <span class="slash-en">Status</span></th></tr></thead><tbody>';
    checkedIn.forEach(r => {
      html += '<tr><td>' + escapeHtml(r.name || r.maidName) + '</td><td><span class="pill y">출근/In</span></td></tr>';
    });
    notIn.forEach(r => {
      html += '<tr><td>' + escapeHtml(r.name || r.maidName) + '</td><td><span class="pill gray">미출근/Not in</span></td></tr>';
    });
    html += '</tbody></table>';
    if (!checkedIn.length && !notIn.length) html = '<p class="notice" style="text-align:left">등록된 메이드가 없습니다. / No maids registered.</p>';
    openDetailModal('전체 메이드 (' + (checkedIn.length + notIn.length) + '명)<span class="en">All maids</span>', html);
  } else if (key === 'in') {
    openDetailModal('출근한 메이드 (' + checkedIn.length + '명)<span class="en">Checked in</span>', checkedInTableHtml(checkedIn));
  } else if (key === 'y') {
    const yes = checkedIn.filter(r => isLunchYes(r.lunch));
    openDetailModal('점심 먹음 (' + yes.length + '명)<span class="en">Lunch: Yes</span>', checkedInTableHtml(yes));
  } else if (key === 'n') {
    const no = checkedIn.filter(r => isLunchNo(r.lunch));
    openDetailModal('점심 안 먹음 (' + no.length + '명)<span class="en">Lunch: No</span>', checkedInTableHtml(no));
  }
}

/* ---------------------------------------------------------
 * 7-2. 관리자: 날짜별 조회 (기존 adminExportRange 재사용)
 * --------------------------------------------------------- */
function initCalDate() {
  if (!$('#cal-date').value) {
    const iso = new Date().toISOString().slice(0, 10);
    $('#cal-date').value = iso;
  }
}

async function searchCalDate() {
  const date = $('#cal-date').value;
  if (!date) {
    toast('조회할 날짜를 선택해 주세요. / Please choose a date to look up.');
    return;
  }
  const data = await adminApi({ action: 'adminExportRange', startDate: date, endDate: date }, { msg: '기록 조회 중... Looking up records...' });
  if (!data) return;
  if (apiFail(data)) return;
  const rows = data.rows || [];
  const box = $('#cal-result');
  if (!rows.length) {
    box.innerHTML = '<p class="notice" style="text-align:left">' + escapeHtml(date) + '에는 출근 기록이 없습니다.<span class="en">No check-in records on ' + escapeHtml(date) + '.</span></p>';
    return;
  }
  const yesCount = rows.filter(r => isLunchYes(r.lunch)).length;
  const noCount = rows.filter(r => isLunchNo(r.lunch)).length;
  let html = '<p class="notice" style="text-align:left;margin-bottom:10px">출근 ' + rows.length + '명 · 점심 먹음 ' + yesCount + '명 · 안먹음 ' + noCount + '명'
    + '<span class="en">Checked in: ' + rows.length + ' · Lunch yes: ' + yesCount + ' · no: ' + noCount + '</span></p>';
  html += '<table class="list"><thead><tr><th>이름 <span class="slash-en">Name</span></th><th>출근 <span class="slash-en">In</span></th><th>점심 <span class="slash-en">Lunch</span></th><th>점심변경 <span class="slash-en">Updated</span></th></tr></thead><tbody>';
  rows.forEach(r => {
    html += '<tr><td>' + escapeHtml(r.maidName || '') + '</td><td>' + escapeHtml(r.checkInTime || '') + '</td><td>' + lunchPillHtml(r.lunch) + '</td><td>' + escapeHtml(r.lunchUpdatedAt || '') + '</td></tr>';
  });
  html += '</tbody></table>';
  box.innerHTML = html;
}

/* ---------------------------------------------------------
 * 8. 관리자: 메이드 관리
 * --------------------------------------------------------- */
const PURGE_MIN_DAYS = 30; // 서버(PURGE_MIN_DAYS)와 같은 값. 서버가 다시 검사한다.

function removedAtMs(v) {
  const s = String(v || '').trim();
  if (!s) return NaN;
  return Date.parse(s.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : '+09:00'));
}
function purgeDaysLeft(deletedAt) {
  const ms = removedAtMs(deletedAt);
  if (isNaN(ms)) return null;
  return Math.max(0, Math.ceil(PURGE_MIN_DAYS - (Date.now() - ms) / 86400000));
}

function showMaidPane(which) {
  const gone = which === 'gone';
  $('#pane-active').style.display = gone ? 'none' : '';
  $('#pane-gone').style.display = gone ? '' : 'none';
  $('#btn-bulk-del-maid').style.display = gone ? 'none' : '';
  $('#mtab-active').setAttribute('aria-pressed', gone ? 'false' : 'true');
  $('#mtab-gone').setAttribute('aria-pressed', gone ? 'true' : 'false');
  $('#mtab-active').style.cssText = gone ? 'background:#ECE9F8;color:#4A4580' : '';
  $('#mtab-gone').style.cssText = gone ? '' : 'background:#ECE9F8;color:#4A4580';
}

async function loadMaids() {
  const data = await adminApi({ action: 'adminGetMaidList' }, { msg: '메이드 명단 불러오는 중... Loading maids...' });
  if (!data) return;
  if (apiFail(data)) return;
  const all = data.maids || [];
  const act = all.filter(m => m.status === 'active');
  const gone = all.filter(m => m.status !== 'active');
  $('#active-count').textContent = '(' + act.length + ')';
  $('#gone-count').textContent = '(' + gone.length + ')';

  const body = $('#tbl-maids tbody');
  body.innerHTML = '';
  act.forEach(m => {
    const statusPill = '<span class="pill y">활동중/Active</span>' + (m.hasPin ? '' : ' <span class="pill gray">PIN 미등록/No PIN</span>');
    const actions = '<div class="row-actions">'
      + '<button class="btn small" data-act="rename" data-id="' + m.maidId + '" data-name="' + escapeHtml(m.name) + '">이름변경<span class="en">Rename</span></button>'
      + '<button class="btn small" data-act="pinreset" data-id="' + m.maidId + '" data-name="' + escapeHtml(m.name) + '">PIN초기화<span class="en">Reset PIN</span></button>'
      + '<button class="btn small danger" data-act="del" data-id="' + m.maidId + '" data-name="' + escapeHtml(m.name) + '">삭제<span class="en">Remove</span></button>'
      + '</div>';
    const chk = '<input type="checkbox" class="maid-chk" data-id="' + m.maidId + '" data-name="' + escapeHtml(m.name) + '">';
    const tr = document.createElement('tr');
    tr.innerHTML = '<td>' + chk + '</td><td>' + escapeHtml(m.name) + '</td><td>' + statusPill + '</td><td>' + actions + '</td>';
    body.appendChild(tr);
  });
  if (!act.length) {
    body.innerHTML = '<tr><td colspan="4" class="notice">근무 중인 메이드가 없습니다. / No active maids.</td></tr>';
  }

  const gbody = $('#tbl-gone tbody');
  gbody.innerHTML = '';
  // 최근 퇴사자가 위로
  gone.sort((x, y) => (removedAtMs(y.deletedAt) || 0) - (removedAtMs(x.deletedAt) || 0));
  gone.forEach(m => {
    const left = purgeDaysLeft(m.deletedAt);
    const dateTxt = isNaN(removedAtMs(m.deletedAt)) ? '<span class="pill gray">날짜 없음/No date</span>' : escapeHtml(String(m.deletedAt).slice(0, 10));
    let purgeBtn;
    if (left === null) purgeBtn = '<button class="btn small danger" disabled>완전삭제<span class="en">Purge</span></button>';
    else if (left > 0) purgeBtn = '<button class="btn small danger" disabled>' + left + '일 후<span class="en">in ' + left + 'd</span></button>';
    else purgeBtn = '<button class="btn small danger" data-act="purge" data-id="' + m.maidId + '" data-name="' + escapeHtml(m.name) + '">완전삭제<span class="en">Purge</span></button>';
    const tr = document.createElement('tr');
    tr.innerHTML = '<td>' + escapeHtml(m.name) + '</td><td>' + dateTxt + '</td><td><div class="row-actions">'
      + '<button class="btn small" data-act="restore" data-id="' + m.maidId + '" data-name="' + escapeHtml(m.name) + '">복직<span class="en">Restore</span></button>'
      + '<button class="btn small" data-act="hksync" data-id="' + m.maidId + '" data-name="' + escapeHtml(m.name) + '">정비계정 중지<span class="en">Suspend HK</span></button>'
      + purgeBtn + '</div></td>';
    gbody.appendChild(tr);
  });
  if (!gone.length) {
    gbody.innerHTML = '<tr><td colspan="3" class="notice">퇴사자가 없습니다. / No departed maids.</td></tr>';
  }
}


/* ---------------------------------------------------------
 * 정비앱 계정 연동 (퇴사 → 사용 중지, 복직 → 다시 사용). 삭제가 아니라 상태만 바꾼다 (정비 이력 보존).
 * 출근 명단 처리가 먼저 끝난 뒤에 부른다. 실패해도 출근 쪽 결과는 그대로이고, 같은 요청을 다시 보내도 결과는 같다.
 * --------------------------------------------------------- */
const HK_STATE_TXT = {
  done: { disabled: '정비앱 계정도 사용 중지했어요. / Housekeeping account suspended.', active: '정비앱 계정도 다시 사용할 수 있게 했어요. / Housekeeping account re-enabled.' },
  same: { disabled: '정비앱 계정은 이미 사용 중지 상태예요. / Housekeeping account was already suspended.', active: '정비앱 계정은 이미 사용 중이에요. / Housekeeping account was already active.' },
  none: { disabled: '연결된 정비앱 계정이 없어요. / No housekeeping account found.', active: '연결된 정비앱 계정이 없어요. / No housekeeping account found.' }
};
const HK_FAIL_TXT = {
  nosession: '정비앱에 로그인되어 있지 않아요. 다른 탭에서 정비앱에 로그인한 뒤 다시 시도해 주세요. / Please sign in to the housekeeping app (another tab), then retry.',
  pwchange: '정비앱에서 임시 비밀번호를 먼저 바꿔야 해요. / Change your temporary password in the housekeeping app first.',
  forbidden: '이 정비앱 계정에는 메이드 계정을 바꿀 권한이 없어요. / Your housekeeping account cannot change maid accounts.',
  fail: '정비 서버에 연결하지 못했어요. / Could not reach the housekeeping server.'
};
async function hkSetStatus(name, status) {
  if (!window.HKPROV) return { state: 'fail' };
  try { return await window.HKPROV.setStatusByName(name, status); } catch (e) { return { state: 'fail' }; }
}
/* 결과 문구를 돌려준다. 실패하면 '다시 시도할까요?'를 물어, 로그인·네트워크를 고친 뒤 이어서 할 수 있게 한다. */
async function hkSyncWithRetry(name, status) {
  for (let tries = 0; tries < 5; tries++) {
    const r = await hkSetStatus(name, status);
    if (HK_STATE_TXT[r.state]) return { ok: true, state: r.state, text: HK_STATE_TXT[r.state][status] };
    const why = HK_FAIL_TXT[r.state] || HK_FAIL_TXT.fail;
    if (!confirm('[' + name + '] 정비앱 계정 처리에 실패했어요.\n' + why + '\n\n다시 시도할까요? (취소하면 출근 쪽 처리만 완료된 상태로 남습니다)\nRetry?')) {
      return { ok: false, state: r.state, text: '정비앱 계정은 아직 바뀌지 않았어요. 퇴사자 탭의 [정비계정 중지]로 다시 할 수 있어요. / Housekeeping account NOT changed yet.' };
    }
  }
  return { ok: false, state: 'fail', text: '정비앱 계정은 아직 바뀌지 않았어요. / Housekeeping account NOT changed yet.' };
}

async function goneRowAction(act, maidId, name) {
  if (act === 'restore') {
    if (!confirm('[' + name + '] 메이드를 복직시킬까요? PIN·폰 등록은 비워지고 본인이 다시 등록해야 합니다.\nRestore [' + name + ']? Their PIN and phone registration are cleared.')) return;
    const data = await adminApi({ action: 'adminRestoreMaid', maidId }, { msg: '복직 처리 중... Restoring...' });
    if (!data) return;
    if (data.success === false && data.error === 'NAME_EXISTS') { toast('같은 이름의 근무 중 메이드가 이미 있어요. 이름을 먼저 바꿔 주세요. / An active maid with the same name exists.'); return; }
    if (apiFail(data)) return;
    loadMaids();
    const hk = await hkSyncWithRetry(name, 'active');
    toast('복직 처리되었습니다. / Restored. ' + hk.text);
  } else if (act === 'hksync') {
    const hk = await hkSyncWithRetry(name, 'disabled');
    toast(hk.text);
  } else if (act === 'purge') {
    if (!confirm('[' + name + '] 메이드를 완전삭제할까요?\n- 명단에서 지워지고 되돌릴 수 없어요.\n- 출근 기록은 남지만 이름은 \'퇴사자-번호\'로 바뀝니다.\n- 삭제 직전에 백업 탭이 자동으로 만들어집니다.\nPermanently remove [' + name + ']? This cannot be undone. Attendance records stay with the name anonymized.')) return;
    const typed = prompt('확인을 위해 이름을 그대로 입력해 주세요: ' + name + '\nType the name to confirm: ' + name);
    if (typed == null) return;
    if (String(typed).trim() !== String(name).trim()) { toast('이름이 달라서 취소했어요. / Name did not match. Cancelled.'); return; }
    const data = await adminApi({ action: 'adminPurgeMaid', maidId }, { msg: '완전삭제 중... Purging...' });
    if (!data) return;
    if (data.success === false) {
      const map = {
        MASTER_ONLY: '완전삭제는 마스터 계정만 할 수 있어요. / Master account only.',
        TOO_EARLY: '아직 1개월이 지나지 않았어요 (' + (data.daysLeft || '?') + '일 남음). / Not yet 1 month.',
        NO_DELETED_DATE: '퇴사일이 기록되어 있지 않아 삭제할 수 없어요. / No removal date recorded.',
        NOT_REMOVED: '퇴사 처리된 메이드가 아니에요. / Not a removed maid.',
        MAID_NOT_FOUND: '이미 삭제되었거나 찾을 수 없어요. / Maid not found.'
      };
      toast(map[data.error] || ('완전삭제에 실패했어요 (' + data.error + '). / Purge failed.'));
      loadMaids();
      return;
    }
    toast('완전삭제했어요. 출근 기록 ' + (data.attendanceRows || 0) + '건은 \'' + data.anonName + '\'로 보존됩니다. / Purged.');
    loadMaids();
  }
}

/* ---------------------------------------------------------
 * 8-1. 관리자: 메이드 일괄 추가 / 일괄 삭제
 * --------------------------------------------------------- */
async function bulkAddMaids() {
  const raw = $('#bulk-maid-names').value;
  const names = raw.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
  if (!names.length) {
    toast('추가할 이름을 한 줄에 하나씩 입력해 주세요. / Enter one name per line to add.');
    return;
  }
  // 현재 활동중인 메이드 명단을 먼저 조회해 중복 이름은 건너뜀 (방어적 처리)
  const listData = await adminApi({ action: 'adminGetMaidList' }, { msg: '중복 확인 중... Checking duplicates...' });
  if (!listData) return;
  if (apiFail(listData)) return;
  const existing = new Set((listData.maids || [])
    .filter(m => m.status === 'active')
    .map(m => m.name.trim().toLowerCase()));

  // 이번 입력 내 중복도 제거
  const seen = new Set();
  const toAdd = [];
  const skippedDup = [];
  names.forEach(n => {
    const key = n.toLowerCase();
    if (existing.has(key) || seen.has(key)) { skippedDup.push(n); return; }
    seen.add(key);
    toAdd.push(n);
  });

  if (!toAdd.length) {
    toast('입력한 이름이 모두 이미 등록되어 있습니다. / All entered names are already registered.');
    return;
  }

  showOverlay('일괄 추가 중... (0/' + toAdd.length + ') Adding...');
  let okCount = 0;
  const failed = [];
  for (let i = 0; i < toAdd.length; i++) {
    $('.msg', $('#overlay')).textContent = '일괄 추가 중... (' + (i + 1) + '/' + toAdd.length + ') Adding...';
    const data = await adminApi({ action: 'adminAddMaid', name: toAdd[i] }, { silent: true });
    if (data && data.success) okCount++;
    else failed.push(toAdd[i]);
  }
  hideOverlay();

  $('#bulk-maid-names').value = '';
  let msg = okCount + '명 추가 완료. / ' + okCount + ' added.';
  if (skippedDup.length) msg += ' (중복 건너뜀 ' + skippedDup.length + '명 / ' + skippedDup.length + ' skipped as duplicates)';
  if (failed.length) msg += ' (실패 ' + failed.length + '명: ' + failed.join(', ') + ')';
  toast(msg);
  loadMaids();
}

function getSelectedMaidChecks() {
  return $all('.maid-chk').filter(c => c.checked);
}

async function bulkDeleteMaids() {
  const checked = getSelectedMaidChecks();
  if (!checked.length) {
    toast('삭제할 메이드를 먼저 선택해 주세요. / Please select maids to delete first.');
    return;
  }
  const names = checked.map(c => c.dataset.name);
  const ok = confirm(
    '다음 ' + checked.length + '명을 삭제할까요? 과거 출근기록은 이름 그대로 보존됩니다.\n' + names.join(', ')
    + '\n\nRemove these ' + checked.length + ' maids? Past attendance records will be kept under their names.\n' + names.join(', ')
  );
  if (!ok) return;

  showOverlay('일괄 삭제 중... (0/' + checked.length + ') Removing...');
  let okCount = 0;
  const failed = [];
  const removedNames = [];
  for (let i = 0; i < checked.length; i++) {
    $('.msg', $('#overlay')).textContent = '일괄 삭제 중... (' + (i + 1) + '/' + checked.length + ') Removing...';
    const data = await adminApi({ action: 'adminDeleteMaid', maidId: checked[i].dataset.id }, { silent: true });
    if (data && data.success) { okCount++; removedNames.push(checked[i].dataset.name); }
    else failed.push(checked[i].dataset.name);
  }
  hideOverlay();
  loadMaids();

  // 정비앱 계정은 팝업 없이 한꺼번에 처리하고, 못 바꾼 이름만 모아서 알린다 (퇴사자 탭의 [정비계정 중지]로 다시 할 수 있다)
  const hkPending = [];
  for (let i = 0; i < removedNames.length; i++) {
    const r = await hkSetStatus(removedNames[i], 'disabled');
    if (!HK_STATE_TXT[r.state]) hkPending.push(removedNames[i]);
  }

  let msg = okCount + '명 삭제 완료. / ' + okCount + ' removed.';
  if (failed.length) msg += ' (실패: ' + failed.join(', ') + ')';
  if (hkPending.length) msg += ' 정비앱 계정을 아직 못 바꾼 사람: ' + hkPending.join(', ') + ' — 퇴사자 탭의 [정비계정 중지]를 눌러 주세요. / Housekeeping accounts not suspended yet.';
  toast(msg);
}

async function addMaid() {
  const name = $('#new-maid-name').value.trim();
  if (!name) { toast(errMsg('MISSING_NAME')); return; }
  const data = await adminApi({ action: 'adminAddMaid', name }, { msg: '추가 중... Adding...' });
  if (!data) return;
  if (apiFail(data)) return;
  $('#new-maid-name').value = '';
  toast('메이드가 추가되었습니다. / Maid added.');
  loadMaids();
  // 정비앱 계정도 같이 만든다 (실패해도 출근 명단 추가는 이미 끝났다. 결과 창에서 다시 시도할 수 있다)
  await provisionHkAccount(name);
}

/* 정비앱 계정 자동 생성 + 결과 안내. 임시 비밀번호는 이 창에서 한 번만 보인다. */
async function provisionHkAccount(name, typedId) {
  if (!window.HKPROV) return;
  const r = await window.HKPROV.provision(name, typedId ? { id: typedId } : undefined);
  const safeName = escapeHtml(name);
  if (r && r.ok) {
    openDetailModal('정비앱 계정이 만들어졌어요<span class="en">Housekeeping account created</span>',
      '<p class="notice" style="text-align:left"><b>' + safeName + '</b><br>'
      + '아이디 / ID: <b>' + escapeHtml(r.id) + '</b><br>'
      + '임시 비밀번호 / Temporary password: <b>' + escapeHtml(r.password) + '</b></p>'
      + '<p class="notice" style="text-align:left">이 비밀번호는 지금 한 번만 보여요. 메이드에게 직접 전달해 주세요. 첫 로그인 때 새 비밀번호로 바꾸게 됩니다.'
      + '<span class="en">This password is shown only once. Give it to the maid in person. They must change it at first sign-in.</span></p>');
    return;
  }
  const code = (r && r.code) || 'FAILED';
  if (code === 'NEED_ID' || code === 'BAD_ID') {
    openDetailModal('정비앱 아이디를 적어 주세요<span class="en">Type a housekeeping ID</span>',
      '<p class="notice" style="text-align:left"><b>' + safeName + '</b> — ' + escapeHtml((r && r.error) || '') + '</p>'
      + '<input type="text" id="hk-id-input" autocomplete="off" autocapitalize="none" maxlength="20" placeholder="예: erica01 / e.g. erica01">'
      + '<button class="btn" id="hk-id-go" type="button" style="margin-top:14px">만들기<span class="en">Create</span></button>');
    const go = $('#hk-id-go');
    if (go) go.onclick = () => { const v = ($('#hk-id-input').value || '').trim(); closeDetailModal(); provisionHkAccount(name, v); };
    return;
  }
  let why;
  if (code === 'NO_SESSION') why = '정비앱에 먼저 로그인해 주세요. 로그인한 뒤 아래 \'다시 시도\'를 누르면 됩니다.<span class="en">Sign in to the housekeeping app first, then tap Retry.</span>';
  else if (code === 'FORBIDDEN') why = '이 계정은 메이드 계정을 만들 권한이 없어요. 점장·부점장·매니저에게 요청해 주세요.<span class="en">This account cannot create maid accounts. Ask a manager.</span>';
  else why = escapeHtml((r && r.error) || '알 수 없는 오류') + '<span class="en">Could not create the housekeeping account.</span>';
  openDetailModal('정비앱 계정은 아직 만들지 못했어요<span class="en">Housekeeping account not created yet</span>',
    '<p class="notice" style="text-align:left"><b>' + safeName + '</b> — 출근 명단에는 추가되었어요.<span class="en">Added to the attendance list.</span></p>'
    + '<p class="notice" style="text-align:left">' + why + '</p>'
    + '<button class="btn" id="hk-retry" type="button">다시 시도<span class="en">Retry</span></button>');
  const btn = $('#hk-retry');
  if (btn) btn.onclick = () => { closeDetailModal(); provisionHkAccount(name); };
}

async function maidRowAction(act, maidId, name) {
  if (act === 'rename') {
    const newName = prompt('새 이름을 입력해 주세요. / Enter the new name:', name);
    if (newName == null) return;
    const trimmed = newName.trim();
    if (!trimmed) { toast(errMsg('MISSING_NAME')); return; }
    const data = await adminApi({ action: 'adminEditMaid', maidId, newName: trimmed }, { msg: '이름 변경 중... Renaming...' });
    if (!data) return;
    if (apiFail(data)) return;
    toast('이름이 변경되었습니다. / Name updated.');
    loadMaids();
  } else if (act === 'pinreset') {
    if (!confirm('[' + name + '] PIN을 초기화할까요? 본인이 다시 등록해야 합니다.\nReset the PIN for [' + name + ']? They will need to register a new PIN.')) return;
    const data = await adminApi({ action: 'adminResetMaidPin', maidId }, { msg: 'PIN 초기화 중... Resetting PIN...' });
    if (!data) return;
    if (apiFail(data)) return;
    toast('PIN이 초기화되었습니다. / PIN has been reset.');
    loadMaids();
  } else if (act === 'del') {
    if (!confirm('[' + name + '] 메이드를 삭제할까요? 과거 출근기록은 이름 그대로 보존됩니다.\nRemove maid [' + name + ']? Past attendance records will be kept under this name.')) return;
    const data = await adminApi({ action: 'adminDeleteMaid', maidId }, { msg: '삭제 중... Removing...' });
    if (!data) return;
    if (apiFail(data)) return;
    loadMaids();
    const hk = await hkSyncWithRetry(name, 'disabled');
    toast('삭제되었습니다. / Removed. ' + hk.text);
  }
}

/* ---------------------------------------------------------
 * 9. 관리자: 관리자 계정 관리 / 비밀번호 변경
 * --------------------------------------------------------- */
async function loadAdmins() {
  const data = await adminApi({ action: 'adminGetAdminList' }, { msg: '관리자 목록 불러오는 중... Loading admins...' });
  if (!data) return;
  if (apiFail(data)) return;
  const body = $('#tbl-admins tbody');
  body.innerHTML = '';
  const iAmMaster = admRole() === 'master';
  const me = admUser();
  (data.admins || []).forEach(a => {
    const rolePill = a.role === 'master'
      ? '<span class="pill y">마스터/Master</span>'
      : '<span class="pill gray">일반/Staff</span>';
    let actions = '<div class="row-actions">';
    if (iAmMaster && a.role !== 'master') {
      actions += '<button class="btn small" data-act="transfer" data-id="' + a.adminId + '" data-name="' + escapeHtml(a.username) + '">마스터위임<span class="en">Make master</span></button>';
      actions += '<button class="btn small danger" data-act="deladm" data-id="' + a.adminId + '" data-name="' + escapeHtml(a.username) + '">삭제<span class="en">Delete</span></button>';
    } else if (a.role !== 'master' && a.username !== me) {
      actions += '<button class="btn small danger" data-act="deladm" data-id="' + a.adminId + '" data-name="' + escapeHtml(a.username) + '">삭제<span class="en">Delete</span></button>';
    }
    actions += '</div>';
    const tr = document.createElement('tr');
    tr.innerHTML = '<td>' + escapeHtml(a.username) + '</td><td>' + rolePill + '</td><td>' + actions + '</td>';
    body.appendChild(tr);
  });
}

async function addAdmin() {
  const username = $('#new-adm-id').value.trim();
  const password = $('#new-adm-pw').value;
  if (!username || !password) {
    toast('아이디와 비밀번호를 입력해 주세요. / Please enter a username and password.');
    return;
  }
  const data = await adminApi({ action: 'adminAddAdmin', username, password }, { msg: '추가 중... Adding...' });
  if (!data) return;
  if (apiFail(data)) return;
  $('#new-adm-id').value = '';
  $('#new-adm-pw').value = '';
  toast('관리자가 추가되었습니다. / Admin added.');
  loadAdmins();
}

async function adminRowAction(act, targetAdminId, name) {
  if (act === 'deladm') {
    if (!confirm('[' + name + '] 관리자를 삭제할까요?\nDelete admin [' + name + ']?')) return;
    const data = await adminApi({ action: 'adminDeleteAdmin', targetAdminId }, { msg: '삭제 중... Deleting...' });
    if (!data) return;
    if (apiFail(data)) return;
    toast('삭제되었습니다. / Deleted.');
    loadAdmins();
  } else if (act === 'transfer') {
    if (!confirm('[' + name + '] 계정에 마스터 권한을 위임할까요? 내 권한은 일반 관리자로 바뀝니다.\nTransfer master role to [' + name + ']? Your role will become a regular admin.')) return;
    const data = await adminApi({ action: 'adminTransferMaster', targetAdminId }, { msg: '위임 중... Transferring...' });
    if (!data) return;
    if (apiFail(data)) return;
    sessionStorage.setItem(CONFIG.ADMIN_ROLE_KEY, 'admin');
    $('#whoami').textContent = admUser();
    toast('마스터 권한이 위임되었습니다. / Master role transferred.');
    loadAdmins();
  }
}

async function changeOwnPassword() {
  const oldPassword = $('#pw-old').value;
  const newPassword = $('#pw-new').value;
  if (!oldPassword || !newPassword) {
    toast('현재/새 비밀번호를 모두 입력해 주세요. / Please enter both current and new passwords.');
    return;
  }
  const data = await adminApi({ action: 'adminChangeOwnPassword', oldPassword, newPassword }, { msg: '비밀번호 변경 중... Changing password...' });
  if (!data) return;
  if (apiFail(data)) return;
  $('#pw-old').value = '';
  $('#pw-new').value = '';
  toast('비밀번호가 변경되었습니다. / Password changed.');
}

/* ---------------------------------------------------------
 * 10. 관리자: 정산 엑셀 다운로드 (SheetJS)
 * --------------------------------------------------------- */
function initExportDates() {
  const today = new Date();
  const iso = d => d.toISOString().slice(0, 10);
  const first = new Date(today.getFullYear(), today.getMonth(), 1);
  if (!$('#exp-start').value) $('#exp-start').value = iso(first);
  if (!$('#exp-end').value) $('#exp-end').value = iso(today);
}

async function exportRange() {
  const startDate = $('#exp-start').value;
  const endDate = $('#exp-end').value;
  if (!startDate || !endDate) {
    toast('시작일과 종료일을 선택해 주세요. / Please choose both start and end dates.');
    return;
  }
  if (startDate > endDate) {
    toast('시작일이 종료일보다 늦을 수 없습니다. / The start date cannot be after the end date.');
    return;
  }
  const data = await adminApi({ action: 'adminExportRange', startDate, endDate }, { msg: '정산 데이터 불러오는 중... Loading export data...' });
  if (!data) return;
  if (apiFail(data)) return;
  const rows = data.rows || [];
  if (!rows.length) {
    toast('해당 기간에 기록이 없습니다. / No records in this period.');
    return;
  }
  if (typeof XLSX === 'undefined') {
    toast('엑셀 모듈을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요. / Excel module failed to load. Please refresh and try again.');
    return;
  }

  // 1) 기간 내 모든 날짜 목록 생성 (UTC 기준 계산으로 타임존 시프트 방지, 최대 약 10년 안전장치)
  function parseYmd(s) {
    const p = String(s || '').split('-');
    return { y: parseInt(p[0], 10), m: parseInt(p[1], 10), d: parseInt(p[2], 10) };
  }
  function formatYmd(y, m, d) {
    const mm = String(m).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    return y + '-' + mm + '-' + dd;
  }
  const startP = parseYmd(startDate);
  const endP = parseYmd(endDate);
  const dateList = [];
  if (startP.y && startP.m && startP.d && endP.y && endP.m && endP.d) {
    let cursor = Date.UTC(startP.y, startP.m - 1, startP.d);
    const endTime = Date.UTC(endP.y, endP.m - 1, endP.d);
    let guard = 0;
    while (cursor <= endTime && guard < 3660) {
      const dt = new Date(cursor);
      dateList.push(formatYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()));
      cursor += 86400000;
      guard++;
    }
  }
  if (!dateList.length) {
    toast('날짜 범위를 확인해 주세요. / Please check the date range.');
    return;
  }

  // 2) 기간 내 등장한 메이드 목록 (이름 기준 정렬, 이름 없으면 ID로 대체)
  const maidSet = {};
  rows.forEach(r => {
    const name = r.maidName || r.maidId || '이름없음/Unknown';
    maidSet[name] = true;
  });
  const maidNames = Object.keys(maidSet).sort((a, b) => a.localeCompare(b, 'ko'));

  // 3) 날짜×메이드 조회용 맵 (같은 날 중복 기록이 있으면 마지막 기록을 채택)
  const cellMap = {};
  rows.forEach(r => {
    const name = r.maidName || r.maidId || '이름없음/Unknown';
    const key = (r.date || '') + '|' + name;
    cellMap[key] = r;
  });

  // 4) 병합 헤더 2행(메이드 이름 / 출근·점심) + 날짜별 데이터 행
  const row0 = ['날짜 Date'];
  const row1 = [''];
  maidNames.forEach(name => {
    row0.push(name, '');
    row1.push('출근시각 Check-in', '점심 Lunch');
  });
  const aoa = [row0, row1];
  dateList.forEach(date => {
    const line = [date];
    maidNames.forEach(name => {
      const rec = cellMap[date + '|' + name];
      const checkIn = rec ? (rec.checkInTime || '') : '';
      const lunchCell = rec && isLunchYes(rec.lunch) ? '먹음/Yes' : '';
      line.push(checkIn, lunchCell);
    });
    aoa.push(line);
  });

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  // 5) 병합 셀: 날짜 헤더 세로 병합 + 메이드 이름 가로(2칸) 병합
  const merges = [{ s: { r: 0, c: 0 }, e: { r: 1, c: 0 } }];
  maidNames.forEach((name, idx) => {
    const col = 1 + idx * 2;
    merges.push({ s: { r: 0, c: col }, e: { r: 0, c: col + 1 } });
  });
  ws['!merges'] = merges;

  // 6) 열 너비
  const cols = [{ wch: 12 }];
  maidNames.forEach(() => { cols.push({ wch: 12 }, { wch: 12 }); });
  ws['!cols'] = cols;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '정산');
  XLSX.writeFile(wb, '출근기록_attendance_' + startDate + '_' + endDate + '.xlsx');
  toast('엑셀 파일이 다운로드되었습니다. / Excel file downloaded.');
}

/* ---------------------------------------------------------
 * 11. 이벤트 바인딩
 * --------------------------------------------------------- */
setupPinBoxes();

$('#pin-submit').addEventListener('click', submitPin);
$('#pin-reset-link').addEventListener('click', () => {
  pinMode = 'reset';
  renderPinScreen();
  focusFirstPin();
});
$('#pin-back').addEventListener('click', () => { currentMaid = null; loadNameGrid(); });

$all('#lunch-pre button').forEach(b => {
  b.addEventListener('click', () => {
    preLunch = b.dataset.v;
    paintLunchToggle('#lunch-pre', preLunch);
  });
});
$('#btn-checkin').addEventListener('click', doCheckIn);
$all('#lunch-post button').forEach(b => {
  b.addEventListener('click', () => {
    if (b.disabled) return;
    changeLunch(b.dataset.v);
  });
});
$('#main-logout').addEventListener('click', () => { currentMaid = null; loadNameGrid(); });

$('#goto-admin').addEventListener('click', async () => {
  if (admToken()) {
    showAdmin();
  } else if (!(await adminSsoLogin())) {
    showScreen('scr-admin-login');
  }
});
$('#adm-login-btn').addEventListener('click', adminLogin);
$('#adm-pw').addEventListener('keydown', e => { if (e.key === 'Enter') adminLogin(); });
$('#adm-back').addEventListener('click', () => loadNameGrid());
$('#adm-logout').addEventListener('click', adminLogout);

$all('.tabs button').forEach(b => {
  b.addEventListener('click', () => switchTab(b.dataset.tab));
});
$('#dash-refresh').addEventListener('click', loadDash);

$('#stat-row').addEventListener('click', e => {
  const card = e.target.closest('.stat[data-key]');
  if (!card) return;
  showDashDetail(card.dataset.key);
});
$('#detail-close').addEventListener('click', closeDetailModal);
$('#detail-modal').addEventListener('click', e => {
  if (e.target.id === 'detail-modal') closeDetailModal();
});

$('#cal-search').addEventListener('click', searchCalDate);

$('#tbl-in').addEventListener('click', e => {
  const b = e.target.closest('button[data-lunch-edit]');
  if (!b) return;
  adminEditLunch(b.dataset.id, b.dataset.lunchEdit, b.dataset.name);
});

$('#btn-add-maid').addEventListener('click', addMaid);
$('#new-maid-name').addEventListener('keydown', e => { if (e.key === 'Enter') addMaid(); });
$('#btn-bulk-add-maid').addEventListener('click', bulkAddMaids);
$('#btn-bulk-del-maid').addEventListener('click', bulkDeleteMaids);
$('#mtab-active').addEventListener('click', () => showMaidPane('active'));
$('#mtab-gone').addEventListener('click', () => showMaidPane('gone'));
$('#tbl-gone').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]');
  if (!b || b.disabled) return;
  goneRowAction(b.dataset.act, b.dataset.id, b.dataset.name);
});
$('#tbl-maids').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  maidRowAction(b.dataset.act, b.dataset.id, b.dataset.name);
});

$('#btn-add-admin').addEventListener('click', addAdmin);
$('#tbl-admins').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  adminRowAction(b.dataset.act, b.dataset.id, b.dataset.name);
});
$('#btn-pw-change').addEventListener('click', changeOwnPassword);

$('#btn-export').addEventListener('click', exportRange);

/* ---------------------------------------------------------
 * 12. 초기 진입
 * --------------------------------------------------------- */
const nameGridReady = loadNameGrid();
/* 포털 타일(#admin)로 들어온 경우에만 관리자 화면 자동 진입을 시도한다.
   메이드 출근용 공용 기기에서 누군가의 포털 로그인이 남아 있어도 관리자 화면이 저절로 열리지 않게 하기 위함 */
if (location.hash === '#admin') {
  (async () => {
    // 명단 로딩이 끝난 뒤 관리자 화면으로 넘어가야 명단 화면이 관리자 화면을 덮어쓰지 않는다
    try { await nameGridReady; } catch (e) { /* 명단 실패와 무관하게 관리자 진입은 계속 */ }
    if (admToken() && admDailyExpired()) {
      sessionStorage.removeItem(CONFIG.ADMIN_TOKEN_KEY);
      sessionStorage.removeItem(CONFIG.ADMIN_USER_KEY);
      sessionStorage.removeItem(CONFIG.ADMIN_ROLE_KEY);
      sessionStorage.removeItem(CONFIG.ADMIN_AT_KEY);
    }
    if (admToken()) { showAdmin(); return; }
    if (!(await adminSsoLogin())) showScreen('scr-admin-login');
  })();
}

/* 직원 포털 연동: 관리자 화면에서의 조작을 포털에 알리고, 포털이 로그아웃하면 관리자 세션도 닫는다.
   메이드 출근 화면(관리자 토큰 없음)은 기록하지도, 닫지도 않는다. */
if (window.HaBridge) {
  window.HaBridge.init({
    isActive: function () { return !!admToken(); },
    onPortalLogout: function () {
      sessionStorage.removeItem(CONFIG.ADMIN_TOKEN_KEY);
      sessionStorage.removeItem(CONFIG.ADMIN_USER_KEY);
      sessionStorage.removeItem(CONFIG.ADMIN_ROLE_KEY);
      sessionStorage.removeItem(CONFIG.ADMIN_AT_KEY);
      $('#whoami').textContent = '';
      if (admToPortal('')) return;
      toast('포털에서 로그아웃해서 관리자 화면도 닫았어요. / Signed out from the portal.');
      showScreen('scr-admin-login');
    }
  });
}

/* 관리자 화면을 켜 둔 채 20:30 이 지나거나 절전에서 깨어난 경우를 잡는다. 메이드 출근 화면(관리자 토큰 없음)은 건드리지 않는다. */
function admDailyTick() {
  if (!admToken() || !admDailyExpired()) return;
  sessionStorage.removeItem(CONFIG.ADMIN_TOKEN_KEY);
  sessionStorage.removeItem(CONFIG.ADMIN_USER_KEY);
  sessionStorage.removeItem(CONFIG.ADMIN_ROLE_KEY);
  sessionStorage.removeItem(CONFIG.ADMIN_AT_KEY);
  $('#whoami').textContent = '';
  if (admToPortal('cut')) return;
  toast('저녁 8시 30분이 지나 로그아웃했어요. 다시 들어와 주세요. / Signed out after 8:30 PM.');
  showScreen('scr-admin-login');
}
setInterval(admDailyTick, 30000);
document.addEventListener('visibilitychange', admDailyTick);
window.addEventListener('focus', admDailyTick);
window.addEventListener('pageshow', admDailyTick);
