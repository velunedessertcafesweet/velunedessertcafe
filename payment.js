/* payment.js: klien pembayaran Velune (berpasangan dengan server.js)
 *
 * Pemakaian:
 *   <script src="payment.js"></script>
 *   VelunePay.config.PAY_API = 'https://backend-anda.com';
 *   VelunePay.start({
 *     orderId: 'VLN123456', amount: 45000, method: 'GoPay',
 *     onTick:   function (msLeft) { ...tampilkan hitung mundur, mis. VelunePay.mmss(msLeft)... },
 *     onPaid:   function ()       { ...tampilkan "Pembayaran Berhasil" + pesanan masuk... },
 *     onExpired:function ()       { ...tampilkan "kedaluwarsa"... },
 *     onFailed: function ()       { ...tampilkan "gagal"... }
 *   });
 *   // tombol "Saya sudah membayar":  VelunePay.check(true).then(function (st) { ... });
 *   // batal / ganti metode:          VelunePay.stop();
 *
 * Aturan: status "berhasil" HANYA datang dari server (status 'paid' dari webhook gateway).
 */
(function (root) {
  'use strict';
  var config = { PAY_API: '', POLL_MS: 3000, EXPIRE_MS: 15 * 60000 };
  var cur = null, pollT = null, tickT = null;

  function api(path, opts) {
    if (!config.PAY_API) return Promise.reject(new Error('PAY_API belum diisi'));
    return fetch(config.PAY_API.replace(/\/$/, '') + path, opts).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  function mmss(ms) {
    ms = Math.max(0, ms);
    return Math.floor(ms / 60000) + ':' + ('0' + Math.floor((ms % 60000) / 1000)).slice(-2);
  }
  function finish(kind) {
    var c = cur; stop();
    if (c && c['on' + kind]) c['on' + kind]();
  }
  /* cek status ke server. Mengembalikan 'pending' | 'paid' | 'expired' | 'failed' | 'error' */
  function check() {
    if (!cur) return Promise.resolve('idle');
    var id = cur.orderId;
    return api('/status?orderId=' + encodeURIComponent(id)).then(function (j) {
      if (!cur || cur.orderId !== id) return 'idle';
      if (j.status === 'paid') finish('Paid');
      else if (j.status === 'expired') finish('Expired');
      else if (j.status === 'failed') finish('Failed');
      return j.status;
    }).catch(function () { return 'error'; });
  }
  function onVisible() { if (!document.hidden) check(); }
  function start(o) {
    stop();
    cur = { orderId: o.orderId, exp: Date.now() + config.EXPIRE_MS, onTick: o.onTick, onPaid: o.onPaid, onExpired: o.onExpired, onFailed: o.onFailed };
    api('/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: o.orderId, amount: o.amount, method: o.method })
    }).catch(function () { /* dicoba lagi lewat polling */ });
    tickT = setInterval(function () {
      if (!cur) return;
      var left = cur.exp - Date.now();
      if (left <= 0) return finish('Expired');
      if (cur.onTick) cur.onTick(left);
    }, 1000);
    pollT = setInterval(check, config.POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    root.addEventListener('focus', check);
    if (cur.onTick) cur.onTick(config.EXPIRE_MS);
  }
  function stop() {
    clearInterval(pollT); clearInterval(tickT); pollT = tickT = null; cur = null;
    document.removeEventListener('visibilitychange', onVisible);
    root.removeEventListener('focus', check);
  }

  root.VelunePay = { config: config, start: start, stop: stop, check: check, mmss: mmss };
})(typeof window !== 'undefined' ? window : globalThis);
