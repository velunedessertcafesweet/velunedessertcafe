/* maps.js: peta Google Maps Velune (lacak pesanan & area layanan)
 *
 * Peta dasar = Google Maps Embed API (pakai MAP_API) atau embed tanpa key bila kosong.
 * Titik, garis rute, dan driver digambar di atas peta memakai proyeksi Web Mercator yang sama
 * dengan Google, jadi posisinya pas dan bisa bergerak mulus tanpa memuat ulang peta.
 *
 * Pemakaian:
 *   <div id="peta"></div>
 *   <script src="maps.js"></script>
 *   VeluneMaps.config.MAP_API = 'API_KEY_ANDA';
 *   var m = VeluneMaps.create(document.getElementById('peta'), { height: 420 });
 *
 *   // 1) Area layanan: banyak titik + klik titik
 *   m.setMarkers([{ lat:-6.2, lng:106.6, label:'Karawaci', color:'#1a73e8', onClick:function(){ ... } },
 *                 { lat:-6.1736, lng:106.529, emoji:'🧁', label:'Velune Dessert Cafe', fixed:true }]);
 *   m.fit();
 *
 *   // 2) Lacak pesanan: rute + driver bergerak + tujuan
 *   m.setRoute([[lat,lng], [lat,lng], ...]);          // garis biru
 *   m.setMarkers([{ id:'home', lat:..., lng:..., emoji:'🏠' }]);
 *   m.setMarker({ id:'driver', lat:..., lng:..., emoji:'🛵' });   // panggil tiap detik untuk menggerakkan
 *   m.fit();
 *
 *   m.zoom(1) / m.zoom(-1)   // tombol + dan −
 *   m.destroy()
 */
(function (root) {
  'use strict';
  var config = { MAP_API: '', CAFE: { lat: -6.1736, lng: 106.529 } };

  /* ===== proyeksi Web Mercator (sama dengan Google) ===== */
  function project(lat, lng, z) {
    var s = 256 * Math.pow(2, z), sn = Math.sin(lat * Math.PI / 180);
    return [(lng + 180) / 360 * s, (0.5 - Math.log((1 + sn) / (1 - sn)) / (4 * Math.PI)) * s];
  }
  function unproject(x, y, z) {
    var s = 256 * Math.pow(2, z), n = Math.PI - 2 * Math.PI * y / s;
    return [180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), x / s * 360 - 180];
  }
  /* zoom & pusat terbaik agar semua titik muat di kotak w x h */
  function fitView(points, w, h, pad) {
    pad = pad == null ? 60 : pad;
    var z, x0, x1, y0, y1;
    for (z = 17; z > 5; z--) {
      x0 = y0 = 1e12; x1 = y1 = -1e12;
      points.forEach(function (p) {
        var c = project(p[0], p[1], z);
        x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]);
      });
      if (x1 - x0 <= w - pad * 2 && y1 - y0 <= h - pad * 2) break;
    }
    var c = unproject((x0 + x1) / 2, (y0 + y1) / 2, z);
    return { lat: c[0], lng: c[1], z: z };
  }

  /* ===== URL embed Google ===== */
  function embedUrl(lat, lng, z) {
    var k = config.MAP_API;
    return k
      ? 'https://www.google.com/maps/embed/v1/view?key=' + encodeURIComponent(k) + '&center=' + lat + ',' + lng + '&zoom=' + z + '&maptype=roadmap&language=id'
      : 'https://www.google.com/maps?hl=id&ll=' + lat + ',' + lng + '&z=' + z + '&t=m&output=embed';
  }
  function openUrl(lat, lng, z) {
    return 'https://www.google.com/maps/@?api=1&map_action=map&center=' + lat + ',' + lng + '&zoom=' + z;
  }
  function dirUrl(from, to) {
    return 'https://www.google.com/maps/dir/?api=1&origin=' + from[0] + ',' + from[1] + '&destination=' + to[0] + ',' + to[1] + '&travelmode=driving';
  }

  /* ===== komponen peta ===== */
  function create(box, opt) {
    opt = opt || {};
    var markers = {}, route = [], view = null, auto = true, uid = 0, lastSrc = '';
    box.style.cssText += ';position:relative;overflow:hidden;background:#e5e3df;border-radius:' + (opt.radius == null ? 18 : opt.radius) + 'px;height:' + (opt.height || 420) + 'px';
    box.innerHTML =
      '<iframe tabindex="-1" referrerpolicy="no-referrer-when-downgrade" title="Google Maps" style="position:absolute;left:0;top:0;width:100%;height:100%;border:0;pointer-events:none"></iframe>' +
      '<svg style="position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none"></svg>' +
      '<div class="vm-pins" style="position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none"></div>' +
      '<div style="position:absolute;top:10px;right:10px;display:flex;flex-direction:column;gap:1px;box-shadow:0 1px 4px rgba(0,0,0,.3);border-radius:2px;overflow:hidden">' +
      '<button type="button" data-z="1" aria-label="perbesar" style="width:40px;height:40px;border:0;background:#fff;color:#666;font:24px/40px Arial;cursor:pointer">+</button>' +
      '<button type="button" data-z="-1" aria-label="perkecil" style="width:40px;height:40px;border:0;background:#fff;color:#666;font:24px/40px Arial;cursor:pointer">−</button></div>';
    var frame = box.querySelector('iframe'), svg = box.querySelector('svg'), pins = box.querySelector('.vm-pins');
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-z]'); if (b) return api.zoom(+b.getAttribute('data-z'));
      var p = e.target.closest('[data-id]'); if (p && markers[p.getAttribute('data-id')] && markers[p.getAttribute('data-id')].onClick) markers[p.getAttribute('data-id')].onClick(markers[p.getAttribute('data-id')]);
    });

    function allPoints() {
      var pts = route.slice();
      Object.keys(markers).forEach(function (k) { pts.push([markers[k].lat, markers[k].lng]); });
      return pts.length ? pts : [[config.CAFE.lat, config.CAFE.lng]];
    }
    function draw() {
      var w = box.clientWidth, h = box.clientHeight; if (!w || !h) return;
      if (!view) view = fitView(allPoints(), w, h, opt.pad);
      var src = embedUrl(+view.lat.toFixed(6), +view.lng.toFixed(6), view.z);
      if (src !== lastSrc) { lastSrc = src; frame.src = src; }
      var c = project(view.lat, view.lng, view.z);
      function xy(la, ln) { var a = project(la, ln, view.z); return [w / 2 + a[0] - c[0], h / 2 + a[1] - c[1]]; }
      svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      var pts = route.map(function (p) { var a = xy(p[0], p[1]); return a[0].toFixed(1) + ',' + a[1].toFixed(1); }).join(' ');
      svg.innerHTML = route.length > 1
        ? '<polyline points="' + pts + '" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>' +
          '<polyline points="' + pts + '" fill="none" stroke="#1a73e8" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>'
        : '';
      var html = '';
      Object.keys(markers).forEach(function (k) {
        var m = markers[k], a = xy(m.lat, m.lng);
        if (a[0] < -30 || a[1] < -30 || a[0] > w + 30 || a[1] > h + 30) return;
        var pos = 'position:absolute;left:' + a[0].toFixed(1) + 'px;top:' + a[1].toFixed(1) + 'px;';
        if (m.emoji) {
          html += '<div data-id="' + k + '" style="' + pos + 'transform:translate(-50%,-50%);width:38px;height:38px;border-radius:50%;background:#fff;border:3px solid #f5a623;box-shadow:0 2px 8px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;font-size:1.4rem;' + (m.onClick ? 'cursor:pointer;pointer-events:auto;' : 'pointer-events:none;') + '">' + m.emoji +
            (m.label ? '<b style="position:absolute;left:100%;margin-left:6px;white-space:nowrap;font:700 11px Roboto,Arial;color:#c5221f;text-shadow:0 0 3px #fff,0 0 3px #fff">' + m.label + '</b>' : '') + '</div>';
        } else {
          html += '<button type="button" data-id="' + k + '" aria-label="' + (m.label || '') + '" style="' + pos + 'width:18px;height:18px;margin:-9px 0 0 -9px;padding:0;border-radius:50%;border:3px solid #fff;background:' + (m.color || '#1a73e8') + ';box-shadow:0 1px 4px rgba(0,0,0,.5);cursor:pointer;pointer-events:auto">' +
            (m.label && view.z >= 11 ? '<span style="position:absolute;left:50%;top:100%;transform:translateX(-50%);margin-top:2px;white-space:nowrap;font:500 11px Roboto,Arial;color:#3c4043;text-shadow:0 0 3px #fff,0 0 3px #fff">' + m.label + '</span>' : '') + '</button>';
        }
      });
      pins.innerHTML = html;
    }

    var api = {
      /* tambah/ubah satu penanda (id sama = pindah posisi, dipakai untuk driver bergerak) */
      setMarker: function (m) { m.id = m.id || ('m' + (++uid)); markers[m.id] = m; draw(); return m.id; },
      /* ganti semua penanda sekaligus; yang punya fixed:true selalu dipertahankan */
      setMarkers: function (list) {
        Object.keys(markers).forEach(function (k) { if (!markers[k].fixed) delete markers[k]; });
        list.forEach(function (m) { m.id = m.id || ('m' + (++uid)); markers[m.id] = m; });
        draw();
      },
      removeMarker: function (id) { delete markers[id]; draw(); },
      setRoute: function (pts) { route = pts || []; draw(); },
      /* atur pusat & zoom agar semua titik/rute muat */
      fit: function () { view = null; draw(); },
      setView: function (lat, lng, z) { view = { lat: lat, lng: lng, z: z }; draw(); },
      zoom: function (d) { if (!view) draw(); if (!view) return; view.z = Math.max(5, Math.min(19, view.z + d)); draw(); },
      openUrl: function () { return view ? openUrl(+view.lat.toFixed(5), +view.lng.toFixed(5), view.z) : ''; },
      redraw: draw,
      destroy: function () { root.removeEventListener('resize', draw); box.innerHTML = ''; }
    };
    root.addEventListener('resize', draw);
    return api;
  }

  root.VeluneMaps = { config: config, create: create, project: project, unproject: unproject, fitView: fitView, embedUrl: embedUrl, openUrl: openUrl, dirUrl: dirUrl };
})(typeof window !== 'undefined' ? window : globalThis);
