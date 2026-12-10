/* ============================================================
 * hk-provision.js (DEV) — 출근앱에서 메이드를 추가할 때 정비앱 계정을 같이 만든다.
 *
 * 방식: 두 앱은 같은 도메인이라, 관리자가 이미 정비앱(DEV)에 로그인해 두었으면
 *       그 로그인(localStorage 'hk_auth')으로 정비 서버의 기존 '계정 생성(createAccount)'을 부른다.
 *       정비 서버가 권한(점장·부점장·매니저 이상)과 role=maid 제한, 이름·아이디 중복을 다시 검사한다.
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
    ID_ALPHABET: 'abcdefghijklmnopqrstuvwxyz0123456789',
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

  /* 반환: { ok:true, id, password } 또는 { ok:false, code, error }
   * code: NO_SESSION(정비앱 로그인 필요) / NO_CRYPTO / BAD_NAME / NETWORK / 서버가 준 code
   */
  async function provision(name) {
    var nm = normName(name);
    if (nm.length < 2) return { ok: false, code: 'BAD_NAME', error: '이름이 너무 짧습니다 / Name is too short' };
    var s = session();
    if (!s) return { ok: false, code: 'NO_SESSION', error: '정비앱(DEV)에 먼저 로그인해 주세요 / Please sign in to the housekeeping app first' };

    var last = null;
    for (var i = 0; i < HK.TRIES; i++) {
      var id = 'm' + randomChars(HK.ID_ALPHABET, 7);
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
      // 아이디가 우연히 겹친 경우만 다른 아이디로 다시 시도. 그 밖의 실패(권한·이름 중복 등)는 바로 보고.
      if (String(last.error || '').indexOf('이미 사용 중인 아이디') < 0) break;
    }
    return { ok: false, code: last.code || 'FAILED', error: last.error || '계정을 만들지 못했습니다 / Could not create the account' };
  }

  window.HKPROV = { provision: provision, hasSession: function () { return !!session(); } };
})();
