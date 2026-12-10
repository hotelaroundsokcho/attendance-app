/* ============================================================
 * hk-provision.js (DEV) — 출근앱에서 메이드를 추가할 때 정비앱 계정을 같이 만든다.
 *
 * 방식: 두 앱은 같은 도메인이라, 관리자가 이미 정비앱(DEV)에 로그인해 두었으면
 *       그 로그인(localStorage 'hk_auth')으로 정비 서버의 기존 '계정 생성(createAccount)'을 부른다.
 *       정비 서버가 권한(점장·부점장·매니저 이상)과 role=maid 제한, 이름·아이디 중복을 다시 검사한다.
 * 아이디: 이름에서 만든다(영문·숫자만, 4~20자, 예: Mongolian Erica → mongolianerica). 한글·몽골어 이름처럼
 *         영문이 모자라 4자가 안 되면 NEED_ID 로 돌려보내 관리자가 직접 적게 한다. 겹치면 숫자(2,3,4)를 붙인다.
 * 비밀번호: 이 화면에서 무작위 임시 비밀번호를 만들고, 정비앱과 같은 방식(아이디를 섞은 SHA-256)으로 암호화해 보낸다.
 *           평문은 관리자 화면에 한 번만 보이고, 첫 로그인 때 정비 서버가 비밀번호 변경을 강제한다.
 * 주의: 시트·서버 설정에는 손대지 않는다. 실패해도 출근 명단 추가는 이미 끝난 상태다(재시도 가능).
 * ============================================================ */
(function () {
  'use strict';

  var HK = {
    API_URL: 'https://script.google.com/macros/s/AKfycbxXvijGfTXZ4tBnqizmhMS5hDlG4ZkOldsUV_T5eTq6-zSeMoRauGIvMRGxl7aWlMTK/exec',
    SESSION_KEY: 'hk_auth',
    PW_ALPHABET: 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', // 헷갈리는 글자(0 O 1 l I) 제외
    PW_LEN: 10,
    ID_RE: /^[a-z0-9_]{4,20}$/,
    TRIES: 3
  };

  function session() {
    try {
      var o = JSON.parse(localStorage.getItem(HK.SESSION_KEY) || 'null');
      if (o && o.token && (!o.exp || o.exp > Date.now())) return o;
    } catch (e) { /* 저장소 접근 불가 */ }
    return null;
  }

  function randomChars(alphabet, n) {
    var bytes = new Uint8Array(n);
    crypto.getRandomValues(bytes);
    var out = '';
    for (var i = 0; i < n; i++) out += alphabet.charAt(bytes[i] % alphabet.length);
    return out;
  }

  async function sha256Hex(s) {
    if (!(window.crypto && window.crypto.subtle)) throw new Error('NO_CRYPTO');
    var buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.prototype.map.call(new Uint8Array(buf), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
  }

  /* 서버의 이름 규칙: 공백은 하나로, 표시명은 소문자·공백 제거 */
  function normName(name) { return String(name || '').trim().replace(/\s+/g, ' '); }
  function maidKey(name) { return normName(name).toLowerCase().replace(/\s+/g, ''); }

  async function post(payload) {
    var res = await fetch(HK.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    return res.json();
  }

  /* 이름 → 아이디 후보. 영문·숫자만 남기고 20자로 자른다. 4자 미만이면 '' (직접 입력 필요) */
  function idFromName(name) {
    var b = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20);
    return HK.ID_RE.test(b) ? b : '';
  }
  function withSuffix(base, n) { // 20자를 넘지 않게 뒤를 자르고 숫자를 붙인다
    return n <= 1 ? base : base.slice(0, 20 - String(n).length) + n;
  }

  /* 반환: { ok:true, id, password } 또는 { ok:false, code, error }
   * code: NO_SESSION(정비앱 로그인 필요) / NEED_ID(아이디를 직접 입력해야 함) / BAD_ID / NO_CRYPTO / BAD_NAME / NETWORK / 서버가 준 code
   * opts.id: 관리자가 직접 적은 아이디(있으면 그대로 쓰고, 겹쳐도 숫자를 붙이지 않는다)
   */
  async function provision(name, opts) {
    var nm = normName(name);
    if (nm.length < 2) return { ok: false, code: 'BAD_NAME', error: '이름이 너무 짧습니다 / Name is too short' };
    var s = session();
    if (!s) return { ok: false, code: 'NO_SESSION', error: '정비앱(DEV)에 먼저 로그인해 주세요 / Please sign in to the housekeeping app first' };

    var typed = opts && opts.id ? String(opts.id).trim().toLowerCase() : '';
    var base = typed || idFromName(nm);
    if (typed && !HK.ID_RE.test(typed)) return { ok: false, code: 'BAD_ID', error: '아이디는 영문 소문자·숫자·밑줄 4~20자예요 / ID: 4-20 chars, a-z 0-9 _' };
    if (!base) return { ok: false, code: 'NEED_ID', error: '이름에서 영문 아이디를 만들 수 없어요. 직접 적어 주세요 / Please type an ID (a-z, 0-9)' };

    var last = null;
    for (var i = 1; i <= HK.TRIES + 1; i++) {
      var id = typed ? base : withSuffix(base, i);
      var pw = randomChars(HK.PW_ALPHABET, HK.PW_LEN);
      var r;
      try {
        r = await post({
          action: 'createAccount', token: s.token, id: id, name: nm, role: 'maid',
          maidName: maidKey(nm), password: await sha256Hex('hk:' + id + ':' + pw)
        });
      } catch (e) {
        return { ok: false, code: e && e.message === 'NO_CRYPTO' ? 'NO_CRYPTO' : 'NETWORK', error: '정비 서버에 연결하지 못했습니다 / Could not reach the housekeeping server' };
      }
      if (r && r.ok) return { ok: true, id: id, password: pw, att: r.att || null };
      last = r || { ok: false, error: 'EMPTY' };
      // 이름에서 만든 아이디가 겹친 경우만 숫자를 붙여 다시 시도. 직접 적은 아이디, 권한, 이름 중복 등은 바로 보고.
      if (typed || String(last.error || '').indexOf('이미 사용 중인 아이디') < 0) break;
    }
    return { ok: false, code: last.code || 'FAILED', error: last.error || '계정을 만들지 못했습니다 / Could not create the account' };
  }

  /* 퇴사·복직 연동: 이름으로 메이드 정비 계정을 찾아 사용 중지(disabled) / 재활성(active). 삭제가 아니다 (정비 이력 보존).
   * 반환 state: done(바뀜) / same(이미 그 상태) / none(연결된 정비 계정 없음) / nosession(정비앱 로그인 필요) /
   *             pwchange(정비앱에서 임시 비밀번호를 먼저 바꿔야 함) / forbidden(권한 없음) / fail(그 밖의 실패, 다시 시도 가능)
   * 서버가 권한(매니저 이상)·메이드 계정 한정을 다시 검사한다. 같은 요청을 여러 번 보내도 결과는 같다. */
  async function setStatusByName(name, status) {
    var nm = normName(name);
    if (nm.length < 2) return { state: 'fail', error: 'BAD_NAME' };
    if (status !== 'active' && status !== 'disabled') return { state: 'fail', error: 'BAD_STATUS' };
    var s = session();
    if (!s) return { state: 'nosession' };
    var r;
    try { r = await post({ action: 'setMaidAccountStatusByName', token: s.token, name: nm, status: status }); }
    catch (e) { return { state: 'fail', error: 'NETWORK' }; }
    if (r && r.ok) return { state: r.found === false ? 'none' : (r.unchanged ? 'same' : 'done'), id: r.id || '' };
    var code = r && r.code;
    if (code === 'AUTH_REQUIRED') return { state: 'nosession' };
    if (code === 'MUST_CHANGE_PASSWORD') return { state: 'pwchange' };
    if (code === 'FORBIDDEN') return { state: 'forbidden' };
    return { state: 'fail', error: (r && r.error) || 'EMPTY' };
  }

  window.HKPROV = { provision: provision, setStatusByName: setStatusByName, hasSession: function () { return !!session(); } };
})();
