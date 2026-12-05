/* fx.js — 칠판 전투 장면 효과 층(2026-12-02 효니 «보스 레이드 애니메이션 더 멋드러지게»)
 * .battle 위에 캔버스 한 장을 덮어 도트(네모) 입자로 그린다: 떠다니는 불티·기숙사 기운탄·충격파·불꽃·
 * 보스가 픽셀로 부서지는 처치·꽃가루. DOM·점수 계산은 건드리지 않고 app.js runBattle이 순서만 부른다.
 * 움직임 줄이기(prefers-reduced-motion)면 app.js가 이 장면을 아예 돌리지 않는다. */
(function () {
  "use strict";
  // 기숙사 색(data.js)은 카드용으로 어두워서 빛 효과엔 밝은 짝을 쓴다
  const GLOW = { 청룡: "#4fc3ff", 백호: "#eef3ff", 주작: "#ff6a3d", 현무: "#3fe0a0" };
  const glow = (name, fallback) => GLOW[name] || fallback || "#ffd23f";

  function make(el) {
    if (el._fx) el._fx.stop(); // 같은 무대에 두 번 부르면 앞 것을 끄고 새로(캔버스·고리가 쌓이지 않게)
    const cv = document.createElement("canvas");
    cv.className = "bt-fx"; cv.setAttribute("aria-hidden", "true");
    el.appendChild(cv);
    const ctx = cv.getContext("2d");
    let W = 0, H = 0, dpr = 1, raf = 0, last = 0, slow = 1, slowT = 0, stopped = false;
    const later = (fn, ms) => setTimeout(() => { if (!stopped) fn(); }, ms);
    const parts = [], rings = [], bolts = [], embers = [];

    function fit() {
      const r = el.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = r.width; H = r.height;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = false;
    }
    fit();
    const ro = window.ResizeObserver ? new ResizeObserver(fit) : null; if (ro) ro.observe(el);

    // 요소 가운데(이 .battle 안 좌표). 흔들림(transform)은 캔버스도 같이 움직이니 offset 기준으로 잰다
    function center(node, fy) {
      const a = el.getBoundingClientRect(), b = node.getBoundingClientRect();
      return { x: b.left - a.left + b.width / 2, y: b.top - a.top + b.height * (fy == null ? 0.5 : fy), w: b.width, h: b.height };
    }
    const rnd = (a, b) => a + Math.random() * (b - a);

    // 배경 불티: 아래에서 천천히 올라오는 주황 점
    for (let i = 0; i < 26; i++) embers.push({ x: rnd(0, 1), y: rnd(0, 1), v: rnd(0.02, 0.06), s: rnd(2, 4), ph: rnd(0, 6) });

    function burst(x, y, color, n, speed, opt) {
      opt = opt || {};
      for (let i = 0; i < n; i++) {
        const a = opt.dir != null ? opt.dir + rnd(-opt.spread, opt.spread) : rnd(0, Math.PI * 2);
        const v = rnd(speed * 0.35, speed);
        parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (opt.up || 0), g: opt.g == null ? 520 : opt.g,
          life: rnd(0.45, 0.9) * (opt.life || 1), t: 0, s: rnd(opt.min || 3, opt.max || 7), c: Math.random() < (opt.white || 0.25) ? "#fff" : color, drag: opt.drag || 0.9 });
      }
    }
    function ring(x, y, color, r1, dur, w) { rings.push({ x, y, c: color, r0: 8, r1, t: 0, d: dur, w: w || 6 }); }

    function frame(now) {
      if (stopped) return;
      if (!document.body.contains(el)) { stop(); return; }
      const dt = Math.min(0.05, (now - (last || now)) / 1000) * slow; last = now;
      ctx.clearRect(0, 0, W, H);
      // 불티
      ctx.globalCompositeOperation = "lighter";
      embers.forEach(e => {
        e.y -= e.v * dt; e.ph += dt * 2; if (e.y < -0.05) { e.y = 1.05; e.x = rnd(0, 1); }
        const x = e.x * W + Math.sin(e.ph) * 6, y = e.y * H;
        ctx.globalAlpha = 0.25 + 0.25 * Math.sin(e.ph * 1.7) ** 2;
        ctx.fillStyle = "#ff9a3c"; ctx.fillRect(Math.round(x), Math.round(y), e.s, e.s);
      });
      // 기운탄(머리 + 꼬리)
      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i]; // 기운탄은 실제 시계로 움직인다(느린 화면·탭 멈춤과 상관없이 맞는 시각이 app.js 순서와 같게)
        const k = Math.min(1, (now - b.t0) / 1000 / b.d), e = k * k * (3 - 2 * k);
        const x = b.x0 + (b.x1 - b.x0) * e, y = b.y0 + (b.y1 - b.y0) * e - Math.sin(Math.PI * e) * b.arc;
        b.trail.push({ x, y }); if (b.trail.length > 14) b.trail.shift();
        b.trail.forEach((p, j) => { const q = (j + 1) / b.trail.length; ctx.globalAlpha = q * 0.8; ctx.fillStyle = j > b.trail.length - 4 ? "#fff" : b.c; const s = Math.round(4 + q * b.size); ctx.fillRect(Math.round(p.x - s / 2), Math.round(p.y - s / 2), s, s); });
        if (Math.random() < 0.6) parts.push({ x, y, vx: rnd(-40, 40), vy: rnd(-40, 40), g: 0, life: 0.3, t: 0, s: 3, c: b.c, drag: 0.85 });
        if (k >= 1) bolts.splice(i, 1);
      }
      // 충격파 고리(네모 점선 느낌으로 굵게)
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i]; r.t += dt; const k = r.t / r.d; if (k >= 1) { rings.splice(i, 1); continue; }
        ctx.globalAlpha = 1 - k; ctx.strokeStyle = r.c; ctx.lineWidth = r.w * (1 - k) + 1;
        ctx.beginPath(); ctx.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * (1 - (1 - k) ** 3), 0, Math.PI * 2); ctx.stroke();
      }
      // 입자: 빛(불꽃·기운)은 더해 그리고(lighter), 보스 조각·꽃가루(solid)는 제 색 그대로 위에 그린다(겹쳐도 하얗게 타지 않게)
      const draw = p => {
        ctx.globalAlpha = Math.max(0, 1 - (p.t / p.life) ** 2); ctx.fillStyle = p.c;
        const s = Math.max(1, Math.round(p.s * (1 - p.t / p.life * 0.5)));
        ctx.fillRect(Math.round(p.x - s / 2), Math.round(p.y - s / 2), s, s);
      };
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i]; p.t += dt; if (p.t >= p.life) { parts.splice(i, 1); continue; }
        p.vx *= Math.pow(p.drag, dt * 10); p.vy = p.vy * Math.pow(p.drag, dt * 10) + p.g * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (!p.solid) draw(p);
      }
      ctx.globalCompositeOperation = "source-over";
      parts.forEach(p => { if (p.solid) draw(p); });
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    function stop() { stopped = true; cancelAnimationFrame(raf); if (ro) ro.disconnect(); cv.remove(); if (el._fx === api) el._fx = null; }

    const api = {
      glow,
      // 기숙사 → 보스로 기운탄. miss면 보스 위로 빗나간다
      bolt(fromNode, toNode, color, opt) {
        opt = opt || {};
        const a = center(fromNode), b = center(toNode, 0.45);
        const tx = opt.miss ? b.x + rnd(-20, 20) : b.x + rnd(-b.w * 0.12, b.w * 0.12);
        const ty = opt.miss ? -30 : b.y + rnd(-b.h * 0.12, b.h * 0.12);
        const d = opt.d || 0.32;
        bolts.push({ x0: a.x, y0: a.y, x1: tx, y1: ty, arc: opt.miss ? 10 : rnd(30, 70), t0: performance.now(), d, c: color, size: opt.size || 10, trail: [] });
        // 맞는 순간 처리는 타이머로(그림 프레임이 밀려도 점수·HP 순서가 꼬이지 않게)
        if (opt.done) later(() => opt.done(tx, ty), d * 1000);
        burst(a.x, a.y, color, 10, 160, { g: 0, life: 0.5, min: 2, max: 4 });
      },
      // 맞은 자리: 하얀 고리 + 색 고리 + 불꽃. power 1~3
      impact(x, y, color, power) {
        power = power || 1;
        ring(x, y, "#fff", 50 + 40 * power, 0.28, 8);
        ring(x, y, color, 80 + 60 * power, 0.5, 10);
        burst(x, y, color, 18 + 14 * power, 260 + 120 * power, { white: 0.35 });
        if (power >= 2) burst(x, y, "#ffd23f", 20, 420, { g: 300, life: 1.2, min: 2, max: 5 });
      },
      // 보스 반격: 보스 → 기숙사 쪽으로 붉은 조각
      counter(fromNode, toNodes) {
        const a = center(fromNode, 0.5);
        ring(a.x, a.y, "#ff3b3b", 160, 0.5, 12);
        toNodes.forEach(n => { const b = center(n); const dir = Math.atan2(b.y - a.y, b.x - a.x); burst(a.x, a.y, "#ff3b3b", 14, 620, { dir, spread: 0.18, g: 0, life: 0.6, min: 4, max: 8, white: 0.1 }); later(() => burst(b.x, b.y, "#ff3b3b", 10, 200, { white: 0.2 }), 260); });
      },
      // 회복: 초록 점이 보스 둘레에서 솟는다
      heal(node) {
        const a = center(node);
        for (let i = 0; i < 26; i++) parts.push({ x: a.x + rnd(-a.w * 0.35, a.w * 0.35), y: a.y + rnd(0, a.h * 0.4), vx: 0, vy: rnd(-160, -80), g: 0, life: rnd(0.7, 1.2), t: 0, s: rnd(3, 6), c: Math.random() < 0.3 ? "#fff" : "#5be37d", drag: 0.98 });
      },
      // 처치: 보스 그림의 픽셀을 떼어 흩뿌린다(같은 출처 그림만 읽힘, 못 읽으면 불꽃만)
      shatter(imgNode, colors) {
        const a = center(imgNode);
        let made = 0;
        try {
          const N = 48, c = document.createElement("canvas"); c.width = N; c.height = N;
          const g = c.getContext("2d"); g.imageSmoothingEnabled = false;
          const iw = imgNode.naturalWidth || N, ih = imgNode.naturalHeight || N, sc = Math.min(N / iw, N / ih);
          const dw = iw * sc, dh = ih * sc, ox = (N - dw) / 2, oy = (N - dh) / 2;
          g.drawImage(imgNode, ox, oy, dw, dh);
          const d = g.getImageData(0, 0, N, N).data;
          const k = Math.min(a.w / dw, a.h / dh), cell = Math.max(3, Math.round(k));
          for (let yy = 0; yy < N; yy++) for (let xx = 0; xx < N; xx++) {
            const i = (yy * N + xx) * 4; if (d[i + 3] < 100) continue;
            const px = a.x + (xx - N / 2) * k, py = a.y + (yy - N / 2) * k;
            const ang = Math.atan2(py - a.y, px - a.x) + rnd(-0.4, 0.4), v = rnd(60, 420);
            parts.push({ x: px, y: py, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v - rnd(80, 260), g: 600, life: rnd(1.0, 2.0), t: -rnd(0, 0.25), s: cell, c: `rgb(${d[i]},${d[i + 1]},${d[i + 2]})`, drag: 0.94, solid: true });
            made++;
          }
        } catch (e) { made = 0; }
        ring(a.x, a.y, "#fff", Math.max(W, H) * 0.6, 0.7, 16);
        ring(a.x, a.y, "#ffd23f", Math.max(W, H) * 0.45, 0.9, 12);
        burst(a.x, a.y, "#ffd23f", made ? 40 : 90, 700, { white: 0.4, life: 1.4 });
        (colors || []).forEach((col, i) => later(() => burst(a.x, a.y, col, 26, 560, { life: 1.3 }), 150 + i * 120));
        return made > 0;
      },
      // 꽃가루: 위에서 기숙사 색 네모가 흩날린다
      confetti(colors) {
        for (let i = 0; i < 120; i++) parts.push({ x: rnd(0, W), y: rnd(-H * 0.6, -10), vx: rnd(-60, 60), vy: rnd(40, 160), g: 120, life: rnd(2.2, 3.6), t: 0, s: rnd(4, 8), c: colors[i % colors.length], drag: 0.97, solid: true });
      },
      // 시간 느리게(처치 직전 슬로 모션)
      slowmo(f, ms) { slow = f; clearTimeout(slowT); slowT = setTimeout(() => { slow = 1; }, ms); },
      stop
    };
    el._fx = api;
    return api;
  }
  window.FX = { make, glow };
})();
