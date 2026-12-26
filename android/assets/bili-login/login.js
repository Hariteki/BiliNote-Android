/* B 站手机版登录页：扫码、密码、短信三种方式。
 * 这个页面只管界面，所有网络请求和登录 Cookie 的保存都交给原生桥 BiliLoginAndroid 去做。 */
(function () {
  'use strict';

  var B = window.BiliLoginAndroid;

  function parse(s) {
    if (s == null) return { error: '原生桥不可用' };
    try {
      return JSON.parse(s);
    } catch (e) {
      return { error: String(s).slice(0, 160) };
    }
  }

  function call(name, arg) {
    try {
      var fn = B && B[name];
      if (typeof fn !== 'function') return { error: '原生桥不可用' };
      var out = arguments.length > 1 ? fn.call(B, arg) : fn.call(B);
      return parse(out);
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  }

  function rawCall(name, a, b) {
    try {
      var fn = B && B[name];
      return fn ? fn.call(B, a, b) : null;
    } catch (e) {
      return null;
    }
  }

  function form(obj) {
    return Object.keys(obj)
      .map(function (k) {
        return encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]);
      })
      .join('&');
  }

  function $(id) {
    return document.getElementById(id);
  }

  /* ---------- 公共部分：小提示条和登录成功后的收尾 ---------- */
  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.hidden = true;
    }, 1800);
  }

  var finished = false;
  function onLoginSuccess() {
    if (finished) return;
    finished = true;
    stopQr();
    stopCountdown();
    $('success').hidden = false;
    setTimeout(function () {
      try {
        B.finish();
      } catch (e) {}
    }, 650);
  }

  /* ---------- 切换登录方式的标签 ---------- */
  var tabs = [].slice.call(document.querySelectorAll('.tab'));
  var panels = { qr: $('panel-qr'), pwd: $('panel-pwd'), sms: $('panel-sms') };
  function switchTab(name) {
    tabs.forEach(function (t) {
      t.classList.toggle('active', t.getAttribute('data-tab') === name);
    });
    Object.keys(panels).forEach(function (k) {
      panels[k].hidden = k !== name;
    });
    if (name === 'qr' && !qrKey && !qrLoading && !finished) startQr();
  }
  tabs.forEach(function (t) {
    t.addEventListener('click', function () {
      switchTab(t.getAttribute('data-tab'));
    });
  });

  /* ---------- 扫码登录：拿二维码、画出来、不停查状态 ---------- */
  var qrKey = null;
  var qrPollTimer = null;
  var qrExpireTimer = null;
  var qrLoading = false;

  function stopQr() {
    if (qrPollTimer) {
      clearTimeout(qrPollTimer);
      qrPollTimer = null;
    }
    if (qrExpireTimer) {
      clearTimeout(qrExpireTimer);
      qrExpireTimer = null;
    }
  }

  function setQrStatus(text) {
    $('qrStatus').textContent = text;
  }

  function showQrMask(text) {
    $('qrMaskText').textContent = text;
    $('qrMask').hidden = false;
  }

  function hideMask() {
    $('qrMask').hidden = true;
  }

  function renderQr(text) {
    var holder = $('qr');
    holder.innerHTML = '';
    var qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    var n = qr.getModuleCount();
    var quiet = 2;
    var total = n + quiet * 2;
    var cssCell = Math.floor(220 / total);
    var cssSize = cssCell * total;
    var dpr = window.devicePixelRatio || 1;
    var canvas = document.createElement('canvas');
    canvas.width = Math.round(cssSize * dpr);
    canvas.height = Math.round(cssSize * dpr);
    canvas.style.width = cssSize + 'px';
    canvas.style.height = cssSize + 'px';
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#111111';
    var cellPx = cssCell * dpr;
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(Math.floor((c + quiet) * cellPx), Math.floor((r + quiet) * cellPx), Math.ceil(cellPx), Math.ceil(cellPx));
        }
      }
    }
    holder.appendChild(canvas);
  }

  function startQr() {
    if (finished) return;
    stopQr();
    qrKey = null;
    qrLoading = true;
    hideMask();
    $('qr').innerHTML = '';
    setQrStatus('正在获取二维码…');
    var res = call('qrGenerate');
    qrLoading = false;
    if (!res || res.code !== 0 || !res.data || !res.data.url || !res.data.qrcode_key) {
      setQrStatus('获取二维码失败');
      showQrMask('获取失败，点击重试');
      return;
    }
    qrKey = res.data.qrcode_key;
    try {
      renderQr(res.data.url);
    } catch (e) {
      setQrStatus('二维码生成失败，请重试');
      showQrMask('点击重试');
      return;
    }
    setQrStatus('请使用哔哩哔哩手机客户端扫码登录');
    qrExpireTimer = setTimeout(function () {
      showExpired();
    }, 180000);
    qrPollTimer = setTimeout(pollQr, 600);
  }

  function showExpired() {
    stopQr();
    qrKey = null;
    setQrStatus('');
    showQrMask('二维码已失效');
  }

  function pollQr() {
    if (!qrKey || finished) return;
    var res = call('qrPoll', qrKey);
    if (res && res.error) {
      qrPollTimer = setTimeout(pollQr, 2000);
      return;
    }
    var d = (res && res.data) || {};
    if (res && res.code === 0 && d.code === 0) {
      onLoginSuccess();
      return;
    }
    if (d.code === 86090) {
      setQrStatus('已扫码，请在手机上确认登录');
      qrPollTimer = setTimeout(pollQr, 1200);
      return;
    }
    if (d.code === 86038) {
      showExpired();
      return;
    }
    qrPollTimer = setTimeout(pollQr, 1500);
  }

  $('qrRefresh').addEventListener('click', function () {
    startQr();
  });

  /* ---------- 极验人机验证：拖滑块那个弹窗 ---------- */
  function runCaptcha(onValidate, onFail) {
    var res = call('captcha');
    if (!res || res.code !== 0 || !res.data || !res.data.geetest) {
      onFail('获取验证信息失败，请稍后重试');
      return;
    }
    if (typeof window.initGeetest !== 'function') {
      onFail('验证组件加载失败，请检查网络后重试');
      return;
    }
    var token = res.data.token || '';
    var gt = res.data.geetest.gt;
    var challenge = res.data.geetest.challenge;
    var called = false;
    try {
      window.initGeetest(
        {
          gt: gt,
          challenge: challenge,
          offline: false,
          new_captcha: true,
          product: 'bind',
          next_width: '270px',
        },
        function (captchaObj) {
          captchaObj.appendTo(document.body);
          captchaObj.onReady(function () {
            captchaObj.verify();
          });
          captchaObj.onSuccess(function () {
            var v = captchaObj.getValidate();
            if (v && v.geetest_validate && !called) {
              called = true;
              onValidate(v, token, challenge);
            } else {
              onFail('验证失败，请重试');
            }
          });
          captchaObj.onError(function () {
            if (!called) onFail('验证服务异常，请重试');
          });
          captchaObj.onClose(function () {
            if (!called) onFail('');
          });
        },
      );
    } catch (e) {
      onFail('验证组件初始化失败，请重试');
    }
  }

  function setBusy(btn, busy) {
    if (btn) btn.disabled = !!busy;
  }

  /* ---------- 密码登录：先过极验，再把密码加密后提交 ---------- */
  var pwdBtn = $('pwdSubmit');
  pwdBtn.addEventListener('click', function () {
    var user = $('pwdUser').value.trim();
    var pass = $('pwdPass').value;
    var errEl = $('pwdError');
    errEl.textContent = '';
    if (!user) {
      errEl.textContent = '请输入手机号或邮箱';
      return;
    }
    if (!pass) {
      errEl.textContent = '请输入密码';
      return;
    }
    setBusy(pwdBtn, true);
    runCaptcha(
      function (v, token, challenge) {
        doPasswordLogin(user, pass, token, challenge, v);
      },
      function (msg) {
        setBusy(pwdBtn, false);
        if (msg) errEl.textContent = msg;
      },
    );
  });

  function doPasswordLogin(user, pass, token, challenge, v) {
    var errEl = $('pwdError');
    var keyRes = call('publicKey');
    if (!keyRes || keyRes.code !== 0 || !keyRes.data || !keyRes.data.key) {
      setBusy(pwdBtn, false);
      errEl.textContent = '获取加密公钥失败，请重试';
      return;
    }
    var enc = rawCall('rsaEncrypt', keyRes.data.hash + pass, keyRes.data.key);
    if (!enc || enc.indexOf('ERR:') === 0) {
      setBusy(pwdBtn, false);
      errEl.textContent = '密码加密失败，请重试';
      return;
    }
    var body = form({
      username: user,
      password: enc,
      keep: $('keepLogin').checked ? 1 : 0,
      token: token,
      challenge: challenge,
      validate: v.geetest_validate,
      seccode: v.geetest_seccode,
      source: 'main_web',
      go_url: 'https://www.bilibili.com',
    });
    var res = call('passwordLogin', body);
    setBusy(pwdBtn, false);
    if (!res || res.error) {
      errEl.textContent = '网络异常，请重试';
      return;
    }
    if (res.code === 0) {
      var m = (res.data && res.data.message) || '';
      if (m && /风险|验证/.test(m)) {
        errEl.textContent = m + '，请改用短信或扫码登录';
        return;
      }
      onLoginSuccess();
      return;
    }
    errEl.textContent = pwdErrorText(res.code, res.message);
  }

  function pwdErrorText(code, message) {
    switch (code) {
      case -629:
        return '账号或密码错误';
      case -105:
        return '验证码校验失败，请重试';
      case -653:
        return '账号或密码不能为空';
      case -662:
        return '提交超时，请重试';
      case -2100:
        return '当前登录环境需要验证手机号或邮箱，请改用短信或扫码登录';
      case -400:
        return '请求失败，请稍后重试';
      case 2400:
      case 2404:
      case 2406:
        return '验证信息已过期，请重新点击登录';
      case 86000:
        return '密码加密失败，请重试';
      default:
        return message && message !== '0' ? message : '登录失败（' + code + '）';
    }
  }

  /* ---------- 短信登录：发验证码、倒计时、填码登录 ---------- */
  var smsSendBtn = $('smsSend');
  var smsCount = 0;
  var smsTimer = null;
  var smsCaptchaKey = '';
  var smsKeyPhone = '';

  function stopCountdown() {
    if (smsTimer) {
      clearInterval(smsTimer);
      smsTimer = null;
    }
  }

  function startCountdown() {
    smsCount = 60;
    setBusy(smsSendBtn, true);
    smsSendBtn.textContent = smsCount + 's 后重发';
    stopCountdown();
    smsTimer = setInterval(function () {
      smsCount -= 1;
      if (smsCount <= 0) {
        stopCountdown();
        setBusy(smsSendBtn, false);
        smsSendBtn.textContent = '重新获取';
      } else {
        smsSendBtn.textContent = smsCount + 's 后重发';
      }
    }, 1000);
  }

  smsSendBtn.addEventListener('click', function () {
    var phone = $('smsPhone').value.trim();
    var errEl = $('smsError');
    errEl.textContent = '';
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      errEl.textContent = '请输入正确的 11 位手机号';
      return;
    }
    setBusy(smsSendBtn, true);
    runCaptcha(
      function (v, token, challenge) {
        var res = call(
          'smsSend',
          form({
            // 新版接口的 cid 填的是国际区号（中国大陆是 86），不是旧接口里的国家编号 1
            cid: 86,
            tel: phone,
            source: 'main_web',
            token: token,
            challenge: challenge,
            validate: v.geetest_validate,
            seccode: v.geetest_seccode,
            go_url: 'https://www.bilibili.com',
          }),
        );
        if (res && res.code === 0 && res.data && res.data.captcha_key) {
          smsCaptchaKey = res.data.captcha_key;
          smsKeyPhone = phone;
          startCountdown();
          toast('验证码已发送');
        } else {
          setBusy(smsSendBtn, false);
          errEl.textContent = smsSendErrorText(res);
        }
      },
      function (msg) {
        setBusy(smsSendBtn, false);
        if (msg) errEl.textContent = msg;
      },
    );
  });

  function smsSendErrorText(res) {
    if (!res || res.error) return '网络异常，请重试';
    switch (res.code) {
      case 1002:
        return '手机号格式错误';
      case 86203:
        return '短信发送次数已达上限，请稍后再试';
      case 1003:
        return '验证码已发送，请查看短信';
      case 1025:
        return '该手机号存在封禁记录，无法使用';
      case 2400:
      case 2404:
      case 2406:
        return '验证信息已过期，请重新获取';
      case -400:
        return '请求失败，请稍后重试';
      default:
        return res.message && res.message !== '0' ? res.message : '发送失败，请重试';
    }
  }

  var smsSubmitBtn = $('smsSubmit');
  smsSubmitBtn.addEventListener('click', function () {
    var phone = $('smsPhone').value.trim();
    var code = $('smsCode').value.trim();
    var errEl = $('smsError');
    errEl.textContent = '';
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      errEl.textContent = '请输入正确的 11 位手机号';
      return;
    }
    if (!/^\d{4,6}$/.test(code)) {
      errEl.textContent = '请输入短信验证码';
      return;
    }
    if (!smsCaptchaKey || smsKeyPhone !== phone) {
      errEl.textContent = '请先获取短信验证码';
      return;
    }
    setBusy(smsSubmitBtn, true);
    var res = call(
      'smsLogin',
      form({
        cid: 86,
        tel: phone,
        code: code,
        source: 'main_web',
        captcha_key: smsCaptchaKey,
        keep: 'true',
        go_url: 'https://www.bilibili.com',
      }),
    );
    setBusy(smsSubmitBtn, false);
    if (res && res.code === 0) {
      onLoginSuccess();
      return;
    }
    if (!res || res.error) {
      errEl.textContent = '网络异常，请重试';
      return;
    }
    switch (res.code) {
      case 1006:
        errEl.textContent = '验证码错误，请检查后重试';
        break;
      case 1007:
        errEl.textContent = '验证码已过期，请重新获取';
        break;
      case -400:
        errEl.textContent = '请求失败，请稍后重试';
        break;
      default:
        errEl.textContent = res.message && res.message !== '0' ? res.message : '登录失败，请重试';
    }
  });

  /* 页面打开时默认停在短信登录（见 login.html）；切到扫码标签才会去要二维码（见 switchTab） */
})();
