/* 수능 던전 2판 — 진행 로직 (app.js, 2026-11-03 재설계)
 * 학생(개인 태블릿): s0 입구 → sHouse 역사 성향 테스트·기숙사 → sPlay 수업(열쇠 글자로 단계 열기) → sEnd 결과·제출. 모의고사는 sMock.
 * 교사(?teacher=1, 전자칠판): 수업 진행(문제·분포·단서·개념 카드·보스) / 기숙사 배정 / 기숙사 포인트 / 문제 은행.
 * 묶음·열쇠는 plan.js, 점수 규칙은 logic.js, 층·기숙사·차시는 data.js. 저장은 history26_backend 기본 제출 경로(gameName = 활동 id),
 * 기숙사 조회·분포는 v141 경로(mode=house·dungeonPick·dungeonTally·houseAssign·houseRoster). */
const CONFIG = {
  SHEET_WEBAPP_URL: "https://script.google.com/macros/s/AKfycbyXSjCfWY_HiZFqW_OBR-FQDoIfF1z_STqyKWUI31MacHeY3u7hbirFSFDvW-5yuUHaJQ/exec",
  GAME_PREFIX: "수능던전",
  GAME_NAME: "" // 차시를 고를 때 채운다: 수능던전_b1 … 수능던전_L7, 수능던전_모의고사
};
const CIRCLE = ["①", "②", "③", "④", "⑤"];
const CONF = [
  { id: "sure", label: "🔥 확신", hint: "맞으면 +3 · 틀리면 −1" },
  { id: "maybe", label: "🙂 아마도", hint: "맞으면 +2" },
  { id: "guess", label: "🎲 모르겠다", hint: "맞으면 +1" }
];
const STEP_SEC = 75; // 문제 하나 풀이 시간(교사 화면 타이머, 넘겨도 막지 않는다)

const S = {
  sid: "", name: "", grade: 0, ban: 0, preview: false, teacher: false,
  session: null, sessIdx: 0, house: "", houseSource: "", steps: [],
  run: null, mock: null, submitted: false, sending: false, timer: null
};
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/* 교사 미리보기(?preview=1)에서는 열쇠 글자·필수 입력 없이 넘어간다. 학생 화면은 그대로. */
const skip = () => S.preview;
const qById = id => QUESTIONS.find(q => q.id === id);
const layerOf = id => LAYERS.find(l => l.id === id);
const bundleOf = id => BUNDLES.find(b => b.id === id);
// 형광펜 단서: 복습 차시는 복습 시범 문제의 단서(plan.js REVIEW), 아니면 묶음 단서(2026-12-02)
const cluesFor = (s, id) => (s && s.review && REVIEW[id] ? REVIEW[id].clues : (bundleOf(id) || {}).clues || []);
const houseByName = n => HOUSES.find(h => h.name === n);
const fmtSec = s => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

function parseSid(sid) {
  if (!/^\d{5}$/.test(sid)) return null;
  return { grade: Number(sid[0]), ban: Number(sid.slice(1, 3)), num: Number(sid.slice(3)) };
}
function show(key) {
  ["s0", "sHouse", "sPlay", "sMock", "sEnd", "sTeacher"].forEach(k => { $(k).hidden = (k !== key); });
  window.scrollTo(0, 0);
}
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 2200);
}
/* 세로로 여러 장인 카드 목록: 보이는 순간 한 번 떠오름(Scroll-triggered) */
function rise(root) {
  const els = (root || document).querySelectorAll(".rise:not(.show)");
  if (!("IntersectionObserver" in window)) { els.forEach(e => e.classList.add("show")); return; }
  const io = new IntersectionObserver((ents) => {
    ents.forEach((en, i) => { if (en.isIntersecting) { setTimeout(() => en.target.classList.add("show"), i * 50); io.unobserve(en.target); } });
  }, { threshold: 0.1 });
  els.forEach(e => io.observe(e));
}
function sessionById(id) { return SESSIONS.find(s => s.id === id); }
function stepsOf(s) { return Logic.steps(bundlesForSession(s)); }
// 열쇠 글자: 차시마다 시작 위치를 달리해 지난 차시 글자로는 안 열리게
function keyFor(sessIdx, k) { return KEYS[(sessIdx * 7 + k) % KEYS.length]; }
const normKey = s => String(s || "").replace(/\s+/g, "");
// 모의고사: 올해 수능(fresh)과 예전 기출을 반반(효니 결정 2026-11-23 «반반 섞기», 올해 수능 3점이 중3에게 어려워서).
// 올해 수능은 절반(올림)을 2점 먼저·시험 번호 순으로, 예전 기출은 지금 문항이 가장 적은 층부터 하나씩 채운다(시대 고르게). 고른 문항은 층(시대) 순서로.
function mockQuestions(n) {
  const pool = QUESTIONS.filter(q => q.mock);
  const fresh = pool.filter(q => q.fresh), old = pool.filter(q => !q.fresh);
  const nf = Math.min(fresh.length, Math.ceil(n / 2)), no = Math.min(old.length, n - nf);
  const f = fresh.map((q, i) => ({ q, i })).sort((a, b) => a.q.pts - b.q.pts || a.i - b.i).slice(0, nf).sort((a, b) => a.i - b.i).map(x => x.q);
  const li = id => LAYERS.findIndex(l => l.id === id);
  const cnt = LAYERS.map(L => f.filter(q => q.layer === L.id).length), left = old.slice(), o = [];
  while (o.length < no && left.length) {
    const has = LAYERS.map((L, i) => left.some(q => q.layer === L.id) ? i : -1).filter(i => i >= 0);
    const i = has.reduce((a, b) => (cnt[b] < cnt[a] ? b : a));
    const k = left.findIndex(q => q.layer === LAYERS[i].id);
    o.push(left.splice(k, 1)[0]); cnt[i]++;
  }
  const pick = f.concat(o);
  return pick.map((q, i) => ({ q, i })).sort((a, b) => li(a.q.layer) - li(b.q.layer) || a.i - b.i).map(x => x.q.id);
}

/* ───────── 문항 그리기(학생·교사 공용) ───────── */
// opt.clues: 형광펜 칠할 단서 / opt.big: 교사 화면 / opt.kind: 'demo'|'attack'
// opt.order: 보기 섞기(Logic.choiceOrder). 화면 번호는 1부터 새로 매기고 data-n은 원래 번호라 고르기·저장·채점은 그대로
// 학생이 풀 때 쓰는 보기 순서. 시범 문제(칠판에서 같이 풂)는 섞지 않는다
function myOrder(q) { return Logic.choiceOrder((S.sid || "") + ":" + q.id, q.ch); }
function questionHTML(q, n, total, opt) {
  opt = opt || {};
  const L = layerOf(q.layer);
  // 자료 안 __낱말__은 원문의 밑줄(문제에서 «밑줄 친 ○○»으로 가리키는 곳)
  let boxHtml = esc(q.box || "").replace(/__(.+?)__/g, "<u>$1</u>");
  (opt.clues || []).forEach(c => { boxHtml = boxHtml.split(esc(c)).join(`<mark class="clue">${esc(c)}</mark>`); });
  const box = q.box ? `<div class="q-box ${q.boxKind === "img" ? "img" : ""}">${boxHtml}</div>` : "";
  const note = q.edited ? `<p class="q-note">※ 사료 어휘를 중학생 수준으로 손봤어(원문 아님).</p>` : "";
  const self = /^self/.test(q.srcKey || "") ? `<p class="q-note">※ 자체 문항(교과서 내용으로 만든 문제)</p>` : "";
  const bogi = q.bogi ? `<div class="q-box"><b style="font-family:var(--sans)">&lt;보기&gt;</b>\n${q.bogi.map(esc).join("\n")}</div>` : "";
  const long = q.ch.some(c => c.length > 28);
  const kindTag = opt.kind === "demo" ? `<span class="tag demo">시범 문제 · 찍어도 괜찮아</span>` : opt.kind === "attack" ? `<span class="tag atk">⚔️ 보스 공격</span>` : `<span class="tag">${esc(q.type)}</span>`;
  return `<div class="card q-card ${opt.big ? "big" : ""}">
    <div class="q-meta"><span>${kindTag} <span class="tag pts">${esc(q.type)}</span></span><span>${n} / ${total} · ${esc(L.short)}</span></div>
    ${q.fresh ? `<p class="q-fresh"><span class="tag fresh">🔥 올해 수능</span> 고3 선배들이 ${q.fresh === "2027" ? "2026년 11월 19일에" : "올해"} 실제로 푼 문제야</p>` : ""}
    <p class="q-stem">${esc(q.q)}</p>${box}${note}${self}${bogi}
    <div class="choices ${long ? "long" : ""}">${(opt.order || q.ch.map((_, i) => i)).map((o, i) => `<button type="button" class="choice" data-n="${o + 1}"><span class="num">${i + 1}</span><span>${esc(q.ch[o])}</span></button>`).join("")}</div>
    <p class="src">출처: ${esc(q.src)}</p>
  </div>`;
}
function markChoices(root, q, pick) {
  root.querySelectorAll(".choice").forEach(b => {
    const n = Number(b.dataset.n); b.disabled = true;
    if (n === q.ans) b.classList.add("right");
    else if (n === pick) b.classList.add("wrong");
  });
}
function conceptCardHTML(b, big) {
  return `<div class="card concept layer-${b.layer} ${big ? "big" : ""}"><p class="eyebrow" style="color:var(--accent)">개념 카드 · ${esc(layerOf(b.layer).short)}</p>
    <h3 class="concept-title">${esc(b.title)}</h3>
    <ol class="concept-flow">${b.card.flow.map(f => `<li>${esc(f)}</li>`).join("")}</ol>
    <p class="concept-trap"><b>헷갈리면 이것만</b> ${esc(b.card.trap)}</p></div>`;
}

/* 공격 문제를 푸는 동안 그 묶음의 개념 카드를 접힌 칸으로 다시 볼 수 있다(2026-11-25 효니 «수업을 안 하고 문풀로 대신해서 적당한 비계 설명이 필요»).
 * 시범 문제에서 선생님이 풀어 준 카드 그대로다. 점수·베팅·제출 값은 건드리지 않고, 펼쳤는지도 기록하지 않는다. 시범 문제·모의고사에는 안 붙는다. */
function cardAgainHTML(st, ph) {
  if (!st || st.kind !== "attack" || ph !== "q") return "";
  const b = bundleOf(st.bundle); if (!b || !b.card) return "";
  return `<details class="more card-again"><summary>📖 방금 배운 개념 카드 다시 보기</summary>${conceptCardHTML(b)}</details>`;
}

/* 낱말 풀이가 엉뚱한 말 속에서 걸리지 않게(2026-11-25 전수 점검에서 22곳). 새 문항을 넣다가 또 보이면 여기에 더한다. */
const GLOSS_EXCEPT = { // 긴 말 속 엉뚱한 풀이(2026-11-25) + 밑줄 많은 문항에서 쉬운 낱말만 그 문장에서 끄기(2026-12-18)
  "주화": ["민주화"], "도교": ["천도교"], "사상": ["역사상", "독립사상", "독립 사상", "사상운동", "사상 운동"], "서인": ["장서인"], "환국": ["전환국"],
  "항로": ["이항로"], "제국": ["제국주의", "옛 대한 제국", "주미 대한 제국", "대한 제국 공사관)", "대한 제국의 재외 공관", "대한 제국의 외교권을"], "동의": ["운동의"], "6조": ["헌의 6조"], "탕평": ["탕탕평평"],
  "전단": ["특전단"], "조세": ["조세는 항상"], "폐단": ["환곡의 폐단을"], "향안": ["기록한 향안", "향안에 이름"], "신분": ["신분을 상승"],
  "박람회": ["조선 박람회", "이 박람회"], "폐지": ["폐지되는 등"], "사절단": ["사절단으로 파견"], "개항": ["개항에 반대했어"], "수교": ["서양 열강과의 수교를"],
  "순국": ["집행되어 순국함"], "성금": ["모은 성금을 통해"], "동원": ["경찰을 총동원하여"], "진압": ["진압에 나섰지만"], "임시 정부": ["민주주의 임시 정부를"],
  "혁명": ["4ㆍ19 혁명"]
};

/* ───────── 입구 ───────── */
function renderGate() {
  const common = SESSIONS.filter(s => s.group === "common");
  const review = SESSIONS.filter(s => s.group === "review");
  const split = SESSIONS.filter(s => s.group === "split");
  const btn = s => `<button type="button" class="pick ${S.session && S.session.id === s.id ? "on" : ""}" data-s="${s.id}"><b>${esc(s.title)}</b><small>${esc(s.desc)}</small></button>`;
  $("sessionPick").innerHTML = common.map(btn).join("");
  $("sessionPickReview").innerHTML = review.map(btn).join("");
  $("sessionPickSplit").innerHTML = split.map(btn).join("");
  document.querySelectorAll(".pick").forEach(b => b.addEventListener("click", () => { S.session = sessionById(b.dataset.s); renderGate(); }));
  $("startBtn").textContent = S.session && S.session.mockOnly ? "모의고사 시작" : "던전 입장";
}

function startApp() {
  const sid = $("sid").value.trim(), name = $("sname").value.trim();
  const p = parseSid(sid);
  if (!p) { $("startErr").textContent = "학번은 숫자 5자리로 써 줘."; return; }
  if (!name) { $("startErr").textContent = "이름을 써 줘."; return; }
  if (!S.session) { $("startErr").textContent = "오늘 던전(차시)을 골라 줘."; return; }
  $("startErr").textContent = "";
  S.sid = sid; S.name = name; S.grade = p.grade; S.ban = p.ban;
  S.outText = ""; S.padletUrl = "";
  loadPadletUrl(p.grade, p.ban).then(u => { S.padletUrl = u; syncPadlet(); });
  S.sessIdx = SESSIONS.indexOf(S.session);
  CONFIG.GAME_NAME = CONFIG.GAME_PREFIX + "_" + S.session.gameId;
  FocusGuard.start({ key: CONFIG.GAME_NAME + ":" + sid }); // 화면 이탈·붙여넣기 기록
  if (window.DraftGuard) DraftGuard.start({ key: CONFIG.GAME_NAME, sid: sid }); // «왜 틀렸나» 칸 임시저장
  if (S.session.mockOnly) { startMock(S.session.mockCount); return; }
  const cached = store.get("sd2:house:" + sid);
  if (cached && cached.name === name && houseByName(cached.house)) {
    S.house = cached.house; S.houseSource = cached.source || "server";
    $("startBtn").disabled = true; $("startBtn").textContent = "기숙사 확인 중…";
    // 들어올 때마다 명단을 다시 묻는다(명단이 있으면 명단 기숙사로 바꾼다 — 점수가 가는 곳과 맞추려고).
    // 2026-11-30: 전에는 명단에서 받은 기숙사(source "server")는 다시 묻지 않아, 선생님이 houseAssign으로 다시 나눠도 기기에 남은 옛 기숙사로 냈다
    // (문화사 발굴단에서 같은 틀로 2차시 혼선 — 효니 «다음엔 이런 오류 없도록»). 명단을 못 읽으면(실패·6초) 저장된 기숙사 그대로.
    fetchHouse().then(h => {
      if (h) {
        if (h !== S.house) toast("🏰 선생님 명단이 바뀌어서 기숙사가 " + S.house + " → " + h + "(으)로 바뀌었어");
        S.house = h; S.houseSource = "server"; store.set("sd2:house:" + sid, { name, house: h, source: "server" });
      }
      $("startBtn").disabled = false; renderGate(); // 첫 화면으로 돌아오면 입장 단추가 다시 눌리게
      startRun();
    });
    return;
  }
  // 2026-12-01 효니 «2차시부터는 성향 테스트 안 해도 되지 않아?»: 이 기기에 저장이 없어도(태블릿이 바뀜·기록 지움)
  // 첫 차시(ⓑ1)가 아니고 명단에 기숙사가 있으면 테스트 없이 바로 들어간다. 명단에 없거나 못 읽으면 지금처럼 테스트.
  if (S.session.id !== SESSIONS[0].id) {
    $("startBtn").disabled = true; $("startBtn").textContent = "기숙사 확인 중…";
    fetchHouse().then(h => {
      $("startBtn").disabled = false; renderGate();
      if (!h) { startHouseTest(); return; }
      S.house = h; S.houseSource = "server"; store.set("sd2:house:" + sid, { name, house: h, source: "server" });
      toast("🏰 " + h + " 기숙사로 입장!");
      startRun();
    });
    return;
  }
  startHouseTest();
}
// 백엔드 명단의 기숙사 이름(없거나 실패하면 "")
async function fetchHouse() {
  if (S.preview) return HOUSES[Number(S.sid.slice(3)) % HOUSES.length].name;
  try {
    const u = CONFIG.SHEET_WEBAPP_URL + "?mode=house&studentId=" + encodeURIComponent(S.sid) + "&name=" + encodeURIComponent(S.name);
    const json = await Promise.race([fetch(u).then(r => r.json()), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 6000))]);
    if (json.result === "success" && json.found && houseByName(json.house)) return json.house;
  } catch (e) { /* 못 찾음·느림은 같이 처리 */ }
  return "";
}

/* ───────── 역사 성향 테스트 → 기숙사 ─────────
 * 테스트 답은 결과에 쓰지 않는다. 결과는 백엔드가 성적 균형으로 미리 정한 기숙사(mode=house). 못 찾으면 학생이 고른다. */
function startHouseTest() {
  S.test = { i: 0 };
  show("sHouse");
  renderTest();
}
// 그림(2026-11-20): 보스·기숙사 문장. 그림을 못 불러오면 그 자리에 원래 이모지가 나온다(onerror).
function artIco(src, icon, alt, size, cls) {
  return `<span class="ico art ${cls || ""}"><img src="${src}" alt="${esc(alt)}" width="${size}" height="${size}" decoding="async" data-fb="${esc(icon)}" onerror="this.parentNode.classList.remove('art');this.parentNode.textContent=this.dataset.fb"></span>`;
}
function bossArt(b) { return b.img ? artIco(b.img, b.icon, b.name, 512, "boss-art") : `<div class="ico">${b.icon}</div>`; }
function houseArt(h) { return artIco(h.img, h.icon, h.name + " 기숙사 문장", 384, "house-art"); }
function renderTest() {
  const v = $("houseView"), i = S.test.i, t = TEST[i];
  v.innerHTML = `<header class="gate-head"><p class="eyebrow">기숙사 배정 · 역사 성향 테스트</p><h1 class="title" style="font-size:1.6rem">너는 어떤 역사 인물과 닮았을까?</h1></header>${i === 0 ? `<figure class="cover-banner corridor-banner"><img src="img/dungeon-corridor.webp" width="1280" height="720" alt="" decoding="async"></figure>` : ""}
    <div class="card rise"><p class="q-meta"><span>${i + 1} / ${TEST.length}</span></p><p class="q-stem">${esc(t.q)}</p>
    <div class="choices long">${t.opts.map((o, n) => `<button type="button" class="choice" data-n="${n}"><span class="num">${n + 1}</span><span>${esc(o)}</span></button>`).join("")}</div></div>`;
  v.querySelectorAll(".choice").forEach(b => b.addEventListener("click", () => {
    b.classList.add("picked");
    setTimeout(() => { S.test.i++; if (S.test.i < TEST.length) renderTest(); else revealHouse(); }, 220);
  }));
  rise(v);
}
async function revealHouse() {
  const v = $("houseView");
  v.innerHTML = `<div class="card boss-card"><div class="ico spin">🔮</div><h2>기숙사가 너를 고르는 중…</h2></div>`;
  const [house] = await Promise.all([fetchHouse(), new Promise(r => setTimeout(r, 900))]);
  if (!house) { renderHousePick(); return; }
  S.house = house; S.houseSource = "server";
  store.set("sd2:house:" + S.sid, { name: S.name, house, source: "server" });
  const h = houseByName(house);
  v.innerHTML = `<div class="card house-reveal rise" style="--hcolor:${h.color}">${h.img ? houseArt(h) : `<div class="ico">${h.icon}</div>`}
    <p class="eyebrow">너는</p><h2>${esc(h.persona.type)}!</h2>
    <p>${esc(h.persona.desc)}</p>
    <p class="house-name">${esc(h.name)} 기숙사가 너를 골랐어</p>
    <p class="hint">이 기숙사로 수능 던전을 끝까지 함께해.</p>
    <button class="btn-main" type="button" id="enterBtn">던전 입장</button></div>`;
  $("enterBtn").addEventListener("click", startRun);
  rise(v);
}
function renderHousePick() {
  const v = $("houseView");
  v.innerHTML = `<div class="card"><h2 class="h2">기숙사를 아직 못 찾았어</h2><p>학번과 이름이 명단과 다르거나, 선생님이 아직 기숙사를 정하지 않았을 수 있어. <b>선생님께 내 기숙사를 물어보고</b> 골라 줘. 다음에 들어올 때 명단이 생겼으면 명단 기숙사로 바뀌어.</p>
    <div class="house-grid">${HOUSES.map(h => `<button type="button" class="house" style="--hcolor:${h.color}" data-h="${esc(h.name)}">${h.img ? houseArt(h) : `<span class="ico">${h.icon}</span>`}${esc(h.name)}</button>`).join("")}</div>
    <button class="btn" type="button" id="retryHouse">학번·이름 다시 쓰기</button></div>`;
  v.querySelectorAll(".house").forEach(b => b.addEventListener("click", () => {
    if (!confirm(`${b.dataset.h} 기숙사가 맞아? 선생님께 들은 대로 골라야 해.`)) return;
    S.house = b.dataset.h; S.houseSource = "self";
    store.set("sd2:house:" + S.sid, { name: S.name, house: S.house, source: "self" });
    startRun();
  }));
  $("retryHouse").addEventListener("click", () => show("s0"));
}

/* ───────── 수업(개인 태블릿) ─────────
 * run.cur = 열린 단계(-1 = 대기실, steps.length = 마무리). phase: 'q' 풀기 / 'locked' 제출함 / 'result' 지난 문제 결과.
 * 다음 단계는 교사 화면의 열쇠 글자를 넣어야 열린다. 늦게 온 학생은 지금 글자를 넣으면 거기서 합류(놓친 문제는 0점). */
const runKey = () => "sd2:run:" + CONFIG.GAME_NAME + ":" + S.sid;
function saveRun() { store.set(runKey(), { ...S.run, house: S.house, houseSource: S.houseSource }); }
function startRun() {
  S.steps = stepsOf(S.session);
  const saved = store.get(runKey());
  if (saved && saved.submitted && saved.done) {
    show("sEnd"); S.submitted = true;
    $("endView").innerHTML = `<div class="card"><h2 class="h2">${esc(S.session.title)}</h2><p>이 차시 결과는 이미 보냈어 ✓</p><button class="btn-main" type="button" id="submitBtn" disabled>보냈어 ✓</button>${PADLET_BOX}</div>`;
    $("copyBtn").addEventListener("click", copyOut);
    afterSubmit(); return;
  }
  S.run = saved && saved.steps === S.steps.length ? saved : { steps: S.steps.length, cur: -1, phase: "lobby", answers: {}, notes: {}, cards: [], pending: null, picked: null, conf: "", submitted: false };
  S.submitted = !!S.run.submitted;
  show("sPlay");
  renderPlay();
}
function answersList() {
  return S.steps.map(st => S.run.answers[st.qid] ? { ...S.run.answers[st.qid], id: st.qid, kind: st.kind } : { id: st.qid, kind: st.kind, pick: 0, ok: false });
}
function myScore() {
  const notes = Object.entries(S.run.notes).map(([id, text]) => ({ id, text }));
  return Logic.personal(answersList().filter((a, i) => i < Math.max(0, S.run.cur) || S.run.answers[a.id]), notes);
}
function renderHud() {
  const h = houseByName(S.house);
  const st = S.steps[S.run.cur];
  $("sPlay").className = "page layer-" + (st ? st.layer : S.session.parts[0].layer);
  $("hudFloor").textContent = st ? layerOf(st.layer).short : S.session.title;
  $("hudStep").textContent = S.run.cur < 0 ? "대기실" : S.run.cur >= S.steps.length ? "마무리" : `${S.run.cur + 1} / ${S.steps.length}`;
  $("hudHouse").innerHTML = h ? `<span class="hbadge" style="--hcolor:${h.color}">${h.icon} ${esc(h.name)}</span>` : "";
  const sc = myScore();
  $("hudPts").textContent = sc.pts; $("hudDmg").textContent = sc.dmg; $("hudCards").textContent = S.run.cards.length;
}
function keyBoxHTML(msg) {
  return `<div class="card key-card"><p>${msg}</p>
    <div class="key-row"><input id="keyIn" type="text" maxlength="4" autocomplete="off" placeholder="두 글자" aria-label="열쇠 글자"><button class="btn primary" type="button" id="keyBtn">열기</button></div>
    <p id="keyErr" class="err" style="color:var(--bad)"></p>${skip() ? `<button class="btn" type="button" id="keySkip">(미리보기) 다음 단계</button>` : ""}</div>`;
}
function bindKey() {
  const go = () => {
    const val = normKey($("keyIn").value);
    // 2026-12-02 ✅ 정답 열쇠를 뺐다(효니 «사실상 잘 안 쓰게 됨»). 다음 🔑 열쇠를 넣으면 지난 문제 결과부터 보여 주고 «다음 문제»로 간다(openStep)
    for (let j = S.run.cur + 1; j <= S.steps.length; j++) {
      if (val && val === keyFor(S.sessIdx, j)) { openStep(j); return; }
    }
    $("keyErr").textContent = val ? "열쇠 글자가 달라. 칠판을 다시 봐 줘." : "칠판의 두 글자를 써 줘.";
  };
  $("keyBtn").addEventListener("click", go);
  $("keyIn").addEventListener("keydown", e => { if (e.key === "Enter") go(); });
  if ($("keySkip")) $("keySkip").addEventListener("click", () => openStep(S.run.cur + 1));
}
// 단계 j를 연다. 지금 단계에서 답했는데 결과를 아직 못 봤으면 결과부터 보여 준다(«다음 문제» 단추로 j).
function openStep(j) {
  const prev = S.run.cur;
  const answeredPrev = prev >= 0 && prev < S.steps.length && S.run.answers[S.steps[prev].qid];
  // 2026-11-25 자동 저장: 묶음이 끝나거나 마지막 문제를 넘기면 지금까지 결과를 조용히 보낸다(«결과 보내기» 안 눌러도 마감 가능)
  if (prev >= 0 && prev < S.steps.length && (j >= S.steps.length || (S.steps[j] || {}).bundle !== S.steps[prev].bundle)) autoSave();
  if (answeredPrev && S.run.phase !== "result") { S.run.pending = j; S.run.phase = "result"; saveRun(); renderPlay(); return; }
  goStep(j);
}
function goStep(j) {
  // 열지 못하고 지나간 데모의 개념 카드도 도감에 넣는다(설명은 칠판에서 들었으니)
  for (let k = Math.max(0, S.run.cur); k < Math.min(j, S.steps.length); k++) {
    const st = S.steps[k];
    if (st.kind === "demo" && S.run.cards.indexOf(st.bundle) < 0) S.run.cards.push(st.bundle);
  }
  S.run.cur = j; S.run.pending = null; S.run.picked = null; S.run.conf = "";
  S.run.phase = j >= S.steps.length ? "end" : "q";
  saveRun();
  if (S.run.phase === "end") { finishRun(); return; }
  renderPlay();
}
/* 지난 차시 도감 카드(같은 태블릿에 남은 기록). 없으면 [] → 칸을 숨긴다. */
function prevCards() {
  for (const ps of prevSessionsOf(S.session)) {
    const r = store.get("sd2:run:" + CONFIG.GAME_PREFIX + "_" + ps.gameId + ":" + S.sid);
    const ids = r && Array.isArray(r.cards) ? r.cards.filter(id => bundleOf(id)) : [];
    if (ids.length) return { s: ps, ids };
  }
  return null;
}
function prevCardsHTML() {
  const pc = prevCards();
  if (!pc) return "";
  return `<div class="card prev-cards rise" id="prevCards"><h2 class="h2">📖 지난 시간 도감 다시 보기</h2>
    <p class="hint">${esc(pc.s.title)}에서 모은 카드 ${pc.ids.length}장. 선생님이 시작하기 전에 «헷갈리면 이것만»부터 다시 읽어 봐.</p></div>` +
    pc.ids.map(id => `<div class="rise">${conceptCardHTML(bundleOf(id))}</div>`).join("");
}
function renderPlay() {
  renderHud();
  const v = $("playView"), ph = S.run.phase;
  if (S.submitted || ph === "end") { finishRun(); return; }
  if (ph === "lobby") {
    const h = houseByName(S.house);
    v.innerHTML = `<div class="card boss-card rise">${bossArt(layerOf(S.session.parts[0].layer).boss)}
      <p class="eyebrow" style="color:var(--accent)">${esc(S.session.title)}</p><h2>대기실</h2>
      <p>오늘은 선생님이 <b>시범 문제</b>를 칠판에서 같이 풀며 개념을 설명하고, 바로 같은 개념의 <b>보스 공격 문제</b>를 네가 혼자 풀어.</p>
      <p>문제마다 <b>자신감</b>을 골라: 🔥 확신(+3/−1) · 🙂 아마도(+2) · 🎲 모르겠다(+1). 기숙사 점수는 기숙사원 <b>평균</b>이라 한 명 한 명이 다 중요해.</p>
      <p>🔥 확신 정답은 보스에게 <b>2배 피해</b>, 🔥 확신 오답은 <b>보스가 반격해서 HP가 1 회복</b>돼.</p>
      <p>⚔️ 보스 공격 문제는 <b>보기 순서가 사람마다 달라</b>. 친구한테 번호를 알려 줘도 소용없어 — 정답 공개 뒤엔 칠판과 같은 순서로 돌아와.</p>
      <p class="hint">${h ? h.icon + " " + esc(h.name) + " 기숙사" : ""}</p></div>` + keyBoxHTML("선생님 칠판에 뜬 <b>열쇠 글자</b>를 넣으면 첫 문제가 열려.") + prevCardsHTML();
    bindKey(); rise(v); return;
  }
  const st = S.steps[S.run.cur];
  const q = qById(st.qid);
  if (ph === "q" || ph === "locked") {
    const a = S.run.answers[st.qid];
    const order = st.kind === "attack" ? myOrder(q) : null;
    const shown = n => CIRCLE[order ? order.indexOf(n - 1) : n - 1]; // 원래 번호 → 이 학생 화면 번호
    v.innerHTML = questionHTML(q, S.run.cur + 1, S.steps.length, { kind: st.kind, order }) +
      cardAgainHTML(st, ph) +
      (ph === "q"
        ? `<div class="card conf-card"><p class="h2">자신감</p><div class="conf-row">${CONF.map(c => `<button type="button" class="conf ${S.run.conf === c.id ? "on" : ""}" data-c="${c.id}"><b>${c.label}</b><small>${st.kind === "demo" ? "시범은 내면 +1" : c.hint}</small></button>`).join("")}</div>
           <button class="btn-main" type="button" id="lockBtn" disabled>제출하기</button><p class="hint">제출하면 바꿀 수 없어.</p></div>
           <details class="more late"><summary>못 풀었는데 선생님이 다음으로 넘어갔어</summary>${keyBoxHTML("칠판의 지금 <b>열쇠 글자</b>를 넣으면 거기로 가(이 문제는 0점).")}</details>`
        : `<div class="card locked-card"><p class="lead-ok">✔ 제출했어 — ${shown(a.pick)} ·${esc((CONF.find(c => c.id === a.conf) || CONF[2]).label)}</p><p>정답과 해설은 칠판에서 같이 봐. 선생님이 <b>다음 🔑 열쇠</b>를 보여 주면 네 결과부터 보여 줄게.</p></div>` + keyBoxHTML("칠판의 다음 <b>🔑 열쇠</b>"));
    if (ph === "q") {
      const ready = () => { $("lockBtn").disabled = !(S.run.picked && S.run.conf); };
      v.querySelectorAll(".choice").forEach(b => {
        if (Number(b.dataset.n) === S.run.picked) b.classList.add("picked");
        b.addEventListener("click", () => { S.run.picked = Number(b.dataset.n); v.querySelectorAll(".choice").forEach(x => x.classList.toggle("picked", Number(x.dataset.n) === S.run.picked)); ready(); });
      });
      v.querySelectorAll(".conf").forEach(b => b.addEventListener("click", () => { S.run.conf = b.dataset.c; v.querySelectorAll(".conf").forEach(x => x.classList.toggle("on", x === b)); ready(); }));
      ready();
      $("lockBtn").addEventListener("click", lockAnswer);
      bindKey();
    } else {
      v.querySelectorAll(".choice").forEach(b => { b.disabled = true; if (Number(b.dataset.n) === a.pick) b.classList.add("picked"); });
      bindKey();
    }
    return;
  }
  if (ph === "result") {
    const a = S.run.answers[st.qid]; // 12-02 전에 저장된 «정답 열쇠로 연 결과»(못 낸 문제)면 없음(0점)
    const b = bundleOf(st.bundle);
    const isDemo = st.kind === "demo";
    if (isDemo && S.run.cards.indexOf(st.bundle) < 0) { S.run.cards.push(st.bundle); saveRun(); renderHud(); }
    const waiting = S.run.pending == null; // 12-02 전 정답 열쇠로 연 상태(pending 없음)면 다음 열쇠를 기다린다. 지금은 늘 pending이 있다
    const pts = a ? Logic.answerPts({ ...a, kind: st.kind }) : 0;
    const lead = !a ? "이 문제는 못 냈어(0점). 정답은 " + CIRCLE[q.ans - 1] + "."
      : a.ok ? (isDemo ? "맞혔어!" : "정답! 보스에게 " + Logic.damage({ ...a, kind: "attack" }) + "만큼 피해.") : "아직 자라는 중이야 🌱 정답은 " + CIRCLE[q.ans - 1] + "." + (Logic.heal({ ...a, kind: st.kind }) ? " (🔥확신이라 보스가 반격 — HP +1)" : "");
    const ok = a && a.ok;
    // 2026-11-25 «정답 열쇠 뒤 학습 장치»: 설명 듣는 동안 ① 자료에서 단서 찾기(시범은 단서 형광펜) ② 한 줄 정리.
    // 한 줄은 S.run.notes에 저장 → 틀린 공격 문제면 결과 화면 «왜 틀렸나»에 그대로 들어가 +1(규칙 그대로).
    const clueOn = !!(S.run.clueSeen || {})[st.qid];
    const wrongAtk = !isDemo && !ok;
    const notePrompt = !a ? "정답이 " + CIRCLE[q.ans - 1] + "인 근거를 자료에서 찾아 한 줄로"
      : ok ? "어떤 단서를 보고 맞혔는지 한 줄로(친구에게 설명하듯)"
      : "왜 정답이 " + CIRCLE[q.ans - 1] + "인지 한 줄로" + (wrongAtk ? ` — ${Logic.NOTE_MIN}자 이상이면 +1점` : "");
    // 공격 문제는 풀 때 보기를 섞었다 → 결과는 원래 순서(칠판 «정답 ③»과 같은 번호)로 돌려 보여 준다
    v.innerHTML = (!isDemo && myOrder(q).some((o, i) => o !== i) ? `<p class="hint order-back">↩ 보기가 칠판과 같은 순서로 돌아왔어.${a ? " 네가 고른 보기에 표시가 있어." : ""}</p>` : "") +
      questionHTML(q, S.run.cur + 1, S.steps.length, { kind: st.kind, clues: isDemo && clueOn ? cluesFor(S.session, st.bundle) : [] }) +
      (ok && !isDemo ? (() => { const bs = layerOf(st.layer).boss; return `<div class="mini-hit" aria-hidden="true">${pxImg(bs.px, bs.img, "")}<b class="bt-pop">−${Logic.damage({ ...a, kind: "attack" })}</b></div>`; })() : "") +
      `<div class="feedback ${ok ? "ok" : "bad"}"><b class="lead">${lead}</b>
        <span class="pts-chip">${pts > 0 ? "+" : ""}${pts}점</span><br>${ok ? "" : "<b>왜?</b> "}${esc(q.exp)}${!isDemo && (!ok || clueOn) ? `<p class="clue-line"><b>🔑 핵심 단서</b> ${esc(b.card.trap)}</p>` : ""}</div>` +
      `<div class="card learn-card"><p class="h2">✍️ 설명 들으며 정리</p>
        <ol class="learn-steps">
          <li><b>단서 찾기</b> — 위 자료에서 답을 가리키는 낱말을 먼저 스스로 찾아 봐. ${(isDemo || ok) && !clueOn ? `<button class="btn" type="button" id="clueBtn">🔍 찾았으면 단서 확인</button>` : clueOn ? `<span class="hint">${isDemo ? "형광펜 친 곳이 단서야." : "핵심 단서는 위에 있어."}</span>` : `<span class="hint">핵심 단서는 위에 있어.</span>`}</li>
          <li><b>한 줄 정리</b> — ${esc(notePrompt)}
            <textarea id="learnNote" class="learn-note" rows="2" aria-label="한 줄 정리">${esc(S.run.notes[st.qid] || "")}</textarea></li>
        </ol></div>` +
      (isDemo ? `<p class="eyebrow got">📖 도감에 개념 카드가 들어왔어</p>${conceptCardHTML(b)}` : "") +
      (waiting
        ? `<div class="card wait-card"><p class="h2">👂 선생님 설명 듣기</p><p>칠판에서 개념을 같이 확인해. 설명이 끝나면 선생님이 <b>다음 열쇠</b>를 보여 줘.</p></div>` + keyBoxHTML("다음 <b>열쇠 글자</b>")
        : `<button class="btn-main" type="button" id="nextBtn" style="margin-top:12px">${S.run.pending >= S.steps.length ? "결과 보기" : "다음 문제"}</button>`);
    markChoices(v, q, a ? a.pick : 0);
    $("learnNote").addEventListener("input", e => { S.run.notes[st.qid] = e.target.value; saveRun(); });
    if ($("clueBtn")) $("clueBtn").addEventListener("click", () => { S.run.clueSeen = { ...(S.run.clueSeen || {}), [st.qid]: true }; saveRun(); renderPlay(); });
    if (waiting) bindKey(); else $("nextBtn").addEventListener("click", () => goStep(S.run.pending));
    rise(v); return;
  }
}
function lockAnswer() {
  const st = S.steps[S.run.cur], q = qById(st.qid);
  if (!S.run.picked || !S.run.conf) return;
  const ok = S.run.picked === q.ans;
  S.run.answers[st.qid] = { pick: S.run.picked, conf: S.run.conf, ok, kind: st.kind, bundle: st.bundle, layer: st.layer, type: q.type };
  S.run.phase = "locked";
  saveRun();
  sendPick(st.qid, S.run.picked, S.run.conf);
  renderPlay();
}
// 교사 화면 분포용. 실패해도 수업·점수에는 상관없다(한 번만 다시 시도).
async function sendPick(qid, pick, conf) {
  if (S.preview) return;
  const body = { action: "dungeonPick", studentId: S.sid, session: S.session.gameId, qid, pick, conf, house: S.house };
  for (let i = 0; i < 2; i++) {
    try { const r = await fetch(CONFIG.SHEET_WEBAPP_URL, { method: "POST", body: JSON.stringify(body) }); const j = await r.json(); if (j.result === "success") return; } catch (e) { /* 다시 */ }
  }
}

/* 마무리 → 제출 (ⓑ5는 제출 뒤 모의고사로 이어진다) */
function finishRun() {
  clearInterval(S.timer);
  autoSave();
  show("sEnd");
  const sc = myScore();
  const list = answersList();
  const h = houseByName(S.house);
  const wrongs = list.filter(a => a.kind === "attack" && a.pick && !a.ok);
  const missed = list.filter(a => !a.pick).length;
  $("endView").innerHTML = `<div class="card rise"><figure class="cover-banner victory-banner"><img src="img/dungeon-victory.webp" width="1280" height="720" alt="" decoding="async"></figure><p class="eyebrow" style="color:var(--accent)">던전 결과 · ${h ? h.icon + " " + esc(h.name) : ""} 기숙사</p>
    <h2 class="h2" style="font-size:1.4rem">${esc(S.session.title)}</h2>
    <div class="sum-grid">
      <div class="stat"><b id="endPts">${sc.pts}</b><span>내 점수</span></div>
      <div class="stat"><b>${sc.attackOk}/${sc.attackN}</b><span>보스 공격 정답</span></div>
      <div class="stat"><b>${sc.dmg}</b><span>보스에게 준 피해</span></div>
      <div class="stat"><b>${S.run.cards.length}</b><span>도감 개념 카드</span></div>
    </div>
    ${missed ? `<p class="hint">놓친 문제 ${missed}개는 0점이야.</p>` : ""}
    <p class="hint">내 점수는 기숙사 <b>평균</b>에 들어가. 지금까지 결과는 자동으로 저장됐어. «왜 틀렸나»를 쓰고 보내면 +1점씩 더해져.</p></div>
    ${wrongs.length ? `<div class="card rise"><h2 class="h2">틀린 보스 공격 문제 — «왜 틀렸나» 한 줄 (하나에 +1, ${Logic.NOTE_MIN}자 이상)</h2>
      ${wrongs.map((a, i) => { const q = qById(a.id); return `<div class="wrong-item"><p class="st">${esc(q.q)}</p><p class="ex">내 답 ${CIRCLE[a.pick - 1]} ${esc(q.ch[a.pick - 1])} · 정답 ${CIRCLE[q.ans - 1]} ${esc(q.ch[q.ans - 1])}<br>${esc(q.exp)}</p>
        <label class="field note-box"><span>왜 헷갈렸는지 한 줄</span><textarea name="why_${i}" data-q="${esc(a.id)}" placeholder="떠오르는 대로 한 줄">${esc(S.run.notes[a.id] || "")}</textarea></label></div>`; }).join("")}</div>` : ""}
    <div class="card rise"><h2 class="h2">📖 오늘의 도감</h2>${S.run.cards.map(id => conceptCardHTML(bundleOf(id))).join("") || "<p>아직 모은 카드가 없어.</p>"}</div>
    <div class="card rise"><p id="endErr" class="err" style="color:var(--bad)"></p>
    <button class="btn-main" type="button" id="submitBtn" ${S.submitted ? "disabled" : ""}>${S.submitted ? "보냈어 ✓" : "제출하고 복사하기"}</button>
    <p class="hint">보내면 고칠 수 없어. 보낼 때 글이 복사돼.</p>
    ${PADLET_BOX}</div>`;
  $("endView").querySelectorAll("textarea[data-q]").forEach(t => t.addEventListener("input", () => {
    if (S.submitted) return;
    S.run.notes[t.dataset.q] = t.value; saveRun();
    $("endPts").textContent = myScore().pts;
  }));
  $("submitBtn").addEventListener("click", submitRun);
  $("copyBtn").addEventListener("click", copyOut);
  syncPadlet();
  if (S.submitted) afterSubmit();
  rise($("endView"));
}

/* ── 제출하고 복사하기 → 패들렛 (제출 안 누르고 패들렛으로 가는 일을 막는다. 2026-11-10) ── */
const PADLET_BOX = '<div class="padlet-box" style="margin-top:10px"><a id="padletBtn" class="btn-main" target="_blank" rel="noopener" style="text-decoration:none;text-align:center" hidden>우리 반 패들렛 열기</a>' +
  '<button class="btn ghost" type="button" id="copyBtn" style="margin-top:8px" hidden>다시 복사</button><p id="padletMsg" class="hint"></p></div>';
function ensureUrlScheme(u) { u = String(u || "").trim(); return u && !/^https?:\/\//i.test(u) ? "https://" + u : u; }
/* 패들렛 링크는 백엔드 학년정보(포트폴리오)에서 가져온다(반 정보가 든 링크라 레포에 적지 않는다). */
async function loadPadletUrl(grade, ban) {
  try {
    const res = await fetch(CONFIG.SHEET_WEBAPP_URL + "?mode=curriculum");
    const json = await res.json();
    const pf = json && json.grades && json.grades[String(grade)] && json.grades[String(grade)].portfolio;
    if (!pf) return "";
    return ensureUrlScheme(pf.urlByBan ? (pf.urlByBan[ban] || pf.urlByBan[String(ban)] || "") : (pf.url || ""));
  } catch (e) { return ""; }
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch (e) {
    const ta = document.createElement("textarea"); ta.value = text; ta.setAttribute("data-no-draft", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e2) { ok = false; }
    ta.remove();
    return ok;
  }
}
const copyFirst = (text) => Promise.race([copyText(text), new Promise(r => setTimeout(() => r(false), 3000))]); // 클릭 직후에 복사를 먼저 시작해야 브라우저가 허용한다
function syncPadlet() {
  const a = $("padletBtn"), c = $("copyBtn"), m = $("padletMsg");
  if (!a || !c || !m) return;
  c.hidden = !(S.submitted && S.outText); // 제출한 글은 태블릿에 남기지 않아서, 새로고침하면 다시 복사는 못 한다
  if (!S.submitted) { a.hidden = true; m.textContent = S.padletUrl ? "보내면 패들렛 버튼이 열려." : ""; }
  else if (S.padletUrl) { a.href = S.padletUrl; a.hidden = false; m.textContent = ""; }
  else { a.hidden = true; m.textContent = "패들렛 링크는 선생님이 알려 준 곳을 써 줘."; }
}
async function copyOut() {
  const ok = S.outText ? await copyText(S.outText) : false;
  toast(ok ? "복사했어. 패들렛에 붙여 넣어 줘." : "복사가 안 됐어. 한 번 더 눌러 줘.");
}
function runText(sc, notes) {
  const h = houseByName(S.house);
  const head = ["[수능 던전] " + S.session.title + (h ? " · " + h.name + " 기숙사" : ""),
    "내 점수 " + sc.pts + "점 · 보스 공격 정답 " + sc.attackOk + "/" + sc.attackN + " · 피해 " + sc.dmg + " · 도감 카드 " + S.run.cards.length];
  // 2026-11-25: 결과 화면 «한 줄 정리»는 맞힌 문제에도 쓰므로, 틀린 공격 문제 것만 «왜 헷갈렸나», 나머지는 «정리한 한 줄»로 나눈다
  const wrong = new Set(answersList().filter(a => a.kind === "attack" && a.pick && !a.ok).map(a => a.id));
  const w = notes.filter(n => wrong.has(n.id)), o = notes.filter(n => !wrong.has(n.id));
  return head.concat(w.length ? ["", "왜 헷갈렸나"].concat(w.map(n => "- " + n.text)) : [])
    .concat(o.length ? ["", "정리한 한 줄"].concat(o.map(n => "- " + n.text)) : []).join("\n");
}
/* v183 (2026-11-17) 저장 재시도 — history26 snippets/submit_retry.js 원본을 복사(설명은 원본에).
 * 오류 화면·HTTP 오류·네트워크 끊김·30초 초과면 1~3초 쉬고 최대 2번 더(기본 제출만, 같은 clientId로). 정상 JSON 오류는 다시 안 보냄. */
async function postWithRetry(url, payload) {
  const body = Object.assign({}, payload);
  const canRetry = !body.action;
  if (canRetry && !body.clientId) body.clientId = newClientId();
  let lastErr = null;
  for (let i = 0; i < (canRetry ? 3 : 1); i++) {
    if (i) await new Promise(r => setTimeout(r, 1000 + submitRand() * 2000));
    const ctl = typeof AbortController === "function" ? new AbortController() : null; // 30초 넘게 멈추면 끊고 다시
    const timer = ctl ? setTimeout(() => ctl.abort(), 30000) : null;
    try {
      const res = await fetch(url, { method: "POST", body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch (e) { /* 구글 오류 화면(HTML) */ }
      if (res.ok && json && typeof json === "object") return json;
      lastErr = new Error("서버가 붐벼 저장하지 못했어. 잠시 뒤 다시 눌러 줘.");
    } catch (e) {
      lastErr = new Error("인터넷 연결이 불안정해 저장하지 못했어. 잠시 뒤 다시 눌러 줘.");
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  throw lastErr;
}
/* 제출 하나를 알아보는 무작위 값(영숫자·하이픈 8~64자 — 백엔드 submitClientId_ 규칙). */
function newClientId() {
  try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* 아래로 */ }
  let s = "c" + Date.now().toString(36);
  for (let i = 0; i < 3; i++) s += Math.floor(submitRand() * 4294967296).toString(36);
  return s;
}
/* 0 이상 1 미만 무작위. Math.random을 안 쓰는 까닭: 일부 앱(survive-eras)의 검사기가 app.js 안 Math.random을 막는다(게임 판정은 학번으로만). */
function submitRand() {
  try { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] / 4294967296; } catch (e) { return (Date.now() % 1000) / 1000; }
}

async function postBody(body) {
  Object.assign(body, FocusGuard.payload());
  const json = await postWithRetry(CONFIG.SHEET_WEBAPP_URL, body);
  if (json.result !== "success") throw new Error(json.message || "저장 실패");
  return json;
}
/* 제출 본문(손으로 보내기·자동 저장 같이 쓴다). 자동 저장 행은 choicesJson.auto = true. 교사 «기숙사 포인트»는 학생마다 마지막 행을 쓴다. */
function runBody(auto) {
  const sc = myScore(), list = answersList();
  const notes = Object.entries(S.run.notes).filter(([, t]) => String(t).trim()).map(([id, text]) => ({ id, text: String(text).trim() }));
  const body = {
    studentId: S.sid, studentName: S.name, gameName: CONFIG.GAME_NAME, groupId: S.house,
    choiceSummary: `${S.house} · ${S.session.title} · ${sc.pts}점 · 공격 ${sc.attackOk}/${sc.attackN} · 피해 ${sc.dmg} · 카드 ${S.run.cards.length}`,
    reflection: notes.map(n => `[${n.id}] ${n.text}`).join("\n"),
    choicesJson: JSON.stringify({ v: 2, house: S.house, houseSource: S.houseSource, session: S.session.id, pts: sc.pts, dmg: sc.dmg, heal: sc.heal, attackN: sc.attackN, attackOk: sc.attackOk, noteN: sc.noteN,
      answers: list.map(a => ({ id: a.id, kind: a.kind, type: (qById(a.id) || {}).type, pick: a.pick || 0, conf: a.conf || "", ok: !!a.ok })), notes, cards: S.run.cards, auto: !!auto })
  };
  return { body, sc, notes };
}
/* 자동 저장: 답한 수가 지난 자동 저장보다 늘었을 때만. 실패해도 수업은 그대로(마지막에 손으로 보내면 된다). */
function autoSave() {
  if (S.preview || S.submitted || !S.run) return;
  const n = Object.keys(S.run.answers || {}).length;
  if (!n || n <= (S.run.savedN || 0)) return;
  const { body } = runBody(true);
  S.autoP = postBody(body).then(() => { S.run.savedN = n; saveRun(); }).catch(() => {}).finally(() => { S.autoP = null; });
}
async function submitRun() {
  if (S.sending || S.submitted) return;
  if (S.autoP) { try { await S.autoP; } catch (e) { /* 무시 */ } } // 자동 저장이 손 제출보다 늦게 도착해 «왜 틀렸나»를 덮지 않게
  const { body, sc, notes } = runBody(false);
  const out = runText(sc, notes);
  const copyP = copyFirst(out);
  if (S.preview) { toast("미리보기라 저장하지 않았어"); S.submitted = true; S.outText = out; afterSubmit(); return; }
  S.sending = true; $("submitBtn").disabled = true; $("submitBtn").textContent = "보내는 중…";
  try {
    await postBody(body);
    if (window.DraftGuard) DraftGuard.clear(); // 저장 성공 → 임시저장 삭제
    S.submitted = true; S.run.submitted = true;
    store.set(runKey(), { steps: S.run.steps, submitted: true, done: true }); // 공용 태블릿: 답·메모는 지운다
    S.outText = out; // 메모리에만 둔다(공용 태블릿에 글을 남기지 않는다)
    const copied = await copyP;
    toast(copied ? "보냈고 글도 복사했어!" : "보냈어! 복사가 안 됐으니 «다시 복사»를 눌러 줘."); afterSubmit();
  } catch (e) {
    $("endErr").textContent = /로그인/.test(e.message || "") ? e.message : "저장이 안 됐어. 인터넷을 확인하고 다시 눌러 줘. (답은 이 태블릿에 남아 있어)";
    $("submitBtn").disabled = false; $("submitBtn").textContent = "다시 보내기";
  } finally { S.sending = false; }
}
function afterSubmit() {
  syncPadlet();
  $("submitBtn").textContent = "보냈어 ✓"; $("submitBtn").disabled = true;
  $("endView").querySelectorAll("textarea[data-q]").forEach(t => { t.disabled = true; });
  if (S.session.mockCount && !$("mockGo")) {
    const b = document.createElement("button"); b.className = "btn-main"; b.type = "button"; b.id = "mockGo"; b.style.marginTop = "10px";
    b.textContent = `통합 모의고사 ${S.session.mockCount}문항 (개인전) 시작`;
    b.addEventListener("click", () => { S.submitted = false; CONFIG.GAME_NAME = CONFIG.GAME_PREFIX + "_모의고사"; startMock(S.session.mockCount); });
    $("submitBtn").after(b);
  }
}

/* ───────── 통합 모의고사(개인전) ───────── */
function startMock(n) {
  const qids = mockQuestions(n);
  S.mock = { qids, idx: 0, picks: {}, startAt: Date.now(), limitSec: n >= 20 ? 25 * 60 : 20 * 60, done: false };
  show("sMock");
  $("sMock").className = "page layer-M";
  $("mockTime").textContent = fmtSec(S.mock.limitSec);
  clearInterval(S.timer);
  S.timer = setInterval(() => {
    const left = S.mock.limitSec - (Date.now() - S.mock.startAt) / 1000;
    $("mockTime").textContent = fmtSec(Math.max(0, left));
    if (left <= 0 && !S.mock.done) gradeMock(true);
  }, 500);
  renderMock();
}
function renderMock() {
  const m = S.mock, q = qById(m.qids[m.idx]), v = $("mockView");
  $("mockProg").textContent = `${m.idx + 1} / ${m.qids.length}`;
  v.innerHTML = questionHTML(q, m.idx + 1, m.qids.length, { order: myOrder(q) }) +
    `<div class="btn-row"><button class="btn" type="button" id="mockPrevBtn" ${m.idx === 0 ? "disabled" : ""}>◀ 이전</button>
     <button class="btn primary" type="button" id="mockNextBtn">${m.idx + 1 < m.qids.length ? "다음 ▶" : "답안 제출"}</button></div>
     <p class="hint">답한 문제 ${Object.keys(m.picks).length} / ${m.qids.length}</p>`;
  v.querySelectorAll(".choice").forEach(b => {
    if (Number(b.dataset.n) === m.picks[q.id]) b.classList.add("picked");
    b.addEventListener("click", () => { m.picks[q.id] = Number(b.dataset.n); v.querySelectorAll(".choice").forEach(x => x.classList.toggle("picked", Number(x.dataset.n) === m.picks[q.id])); });
  });
  $("mockPrevBtn").addEventListener("click", () => { m.idx--; renderMock(); });
  $("mockNextBtn").addEventListener("click", () => {
    if (m.idx + 1 < m.qids.length) { m.idx++; renderMock(); return; }
    const left = m.qids.length - Object.keys(m.picks).length;
    if (left > 0 && !skip() && !confirm(`아직 ${left}문제를 안 풀었어. 그래도 제출할까?`)) return;
    gradeMock(false);
  });
}
function mockTitle(correct, total) {
  const r = correct / total;
  return TITLES.find(t => r >= t.min) || TITLES[TITLES.length - 1];
}
function typeStatsHTML(answers) {
  const by = {};
  answers.forEach(a => { by[a.type] = by[a.type] || { n: 0, ok: 0 }; by[a.type].n++; if (a.ok) by[a.type].ok++; });
  const rows = Object.entries(by).map(([t, x]) => `<tr><td>${esc(t)}</td><td class="num">${x.ok}/${x.n}</td><td><div class="meter"><i style="width:${Math.round(x.ok / x.n * 100)}%"></i></div></td></tr>`).join("");
  return `<table class="tbl" style="margin-top:10px"><thead><tr><th>유형</th><th>정답</th><th>정답률</th></tr></thead><tbody>${rows}</tbody></table>`;
}
function gradeMock(timeout) {
  const m = S.mock; if (m.done) return;
  m.done = true; clearInterval(S.timer);
  m.sec = Math.round((Date.now() - m.startAt) / 1000);
  m.results = m.qids.map(id => { const q = qById(id); const pick = m.picks[id] || 0; return { id, type: q.type, layer: q.layer, pick, ok: pick === q.ans, pts: q.pts }; });
  const correct = m.results.filter(r => r.ok).length;
  const score = m.results.filter(r => r.ok).reduce((s, r) => s + r.pts, 0);
  const t = mockTitle(correct, m.qids.length);
  show("sEnd");
  $("endView").innerHTML = `<div class="card rise"><figure class="cover-banner victory-banner"><img src="img/dungeon-victory.webp" width="1280" height="720" alt="" decoding="async"></figure><p class="eyebrow" style="color:var(--accent)">통합 모의고사 결과${timeout ? " · 시간 종료" : ""}</p>
    <div style="text-align:center"><span class="title-badge">${esc(t.icon)} ${esc(t.name)}</span><p class="hint">${esc(t.desc)}</p></div>
    <div class="sum-grid">
      <div class="stat"><b>${correct}/${m.qids.length}</b><span>정답</span></div>
      <div class="stat"><b>${score}</b><span>점수(배점 합)</span></div>
      <div class="stat"><b>${fmtSec(m.sec)}</b><span>걸린 시간</span></div>
      <div class="stat"><b>${Math.round(correct / m.qids.length * 100)}%</b><span>정답률</span></div>
    </div>
    ${typeStatsHTML(m.results)}
    <p id="endErr" class="err" style="color:var(--bad)"></p>
    <button class="btn-main" type="button" id="submitBtn">제출하고 복사하기</button>
    <p class="hint">보낼 때 결과가 복사돼.</p>
    ${PADLET_BOX}</div>
    <div class="card rise"><h2 class="h2">틀린 문제 해설</h2>${m.results.filter(r => !r.ok).map(r => { const q = qById(r.id); return `<div class="wrong-item"><p class="st">${esc(q.q)}</p>
      <p class="ex">${q.ch.map((c, i) => `${i + 1 === q.ans ? "<b>" : ""}${CIRCLE[i]} ${esc(c)}${i + 1 === q.ans ? " ✔</b>" : i + 1 === r.pick ? " ← 내 답" : ""}`).join("<br>")}</p>
      <p class="ex">내 답 ${r.pick ? CIRCLE[r.pick - 1] : "(안 함)"} · 정답 ${CIRCLE[q.ans - 1]}<br>${esc(q.exp)}</p><p class="src">출처: ${esc(q.src)}</p></div>`; }).join("") || "<p>전부 맞혔어!</p>"}${m.results.some(r => !r.ok) ? `<p class="hint">↩ 해설은 원래 보기 순서(①~⑤) 기준이야. 풀 때는 순서가 섞여 있었어.</p>` : ""}</div>`;
  $("copyBtn").addEventListener("click", copyOut);
  syncPadlet();
  $("submitBtn").addEventListener("click", async () => {
    if (S.sending || S.submitted) return;
    const body = {
      studentId: S.sid, studentName: S.name, gameName: CONFIG.GAME_PREFIX + "_모의고사", groupId: S.house || "",
      choiceSummary: `${t.name} · 정답 ${correct}/${m.qids.length} · ${score}점 · ${fmtSec(m.sec)}${timeout ? " · 시간 종료" : ""}`,
      reflection: "",
      choicesJson: JSON.stringify({ house: S.house, session: S.session.id, title: t.name, correct, total: m.qids.length, score, sec: m.sec, timeout: !!timeout, answers: m.results.map(r => ({ id: r.id, type: r.type, pick: r.pick, ok: r.ok })) })
    };
    const outM = "[통합 모의고사] " + t.name + " · 정답 " + correct + "/" + m.qids.length + " · " + score + "점 · " + fmtSec(m.sec) + (timeout ? " · 시간 종료" : "");
    const copyPM = copyFirst(outM);
    if (S.preview) { toast("미리보기라 저장하지 않았어"); S.submitted = true; S.outText = outM; syncPadlet(); $("submitBtn").textContent = "보냈어 ✓"; $("submitBtn").disabled = true; return; }
    S.sending = true; $("submitBtn").disabled = true; $("submitBtn").textContent = "보내는 중…";
    try { await postBody(body); if (window.DraftGuard) DraftGuard.clear(); S.outText = outM; const cpd = await copyPM; S.submitted = true; toast(cpd ? "보냈고 결과도 복사했어!" : "보냈어! 복사가 안 됐으니 «다시 복사»를 눌러 줘."); syncPadlet(); $("submitBtn").textContent = "보냈어 ✓"; }
    catch (e) { $("endErr").textContent = /로그인/.test(e.message || "") ? e.message : "저장이 안 됐어. 인터넷을 확인하고 다시 눌러 줘."; $("submitBtn").disabled = false; $("submitBtn").textContent = "다시 보내기"; }
    finally { S.sending = false; }
  });
  rise($("endView"));
}

/* ═════════ 교사 화면 ═════════
 * 토큰은 화면에서 받아 sessionStorage에만 둔다(코드·레포에 적지 않는다). 수업 진행 상태도 sessionStorage(새로고침해도 이어서). */
const T = { tab: "live", token: "", live: null, poll: null, tickT: null, assign: null, rows: null, roster: null, loading: false, ban: "" };
function ss(k, v) { try { if (v === undefined) return JSON.parse(sessionStorage.getItem(k) || "null"); sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } }
function teacherToken() { if (!T.token) T.token = ss("sd_teacher_token") || ""; return T.token; }
function setToken(tk) { T.token = tk; ss("sd_teacher_token", tk); }
async function tGet(params) {
  const u = CONFIG.SHEET_WEBAPP_URL + "?" + Object.entries(params).map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&");
  return (await fetch(u)).json();
}
async function tPost(body) {
  return (await fetch(CONFIG.SHEET_WEBAPP_URL, { method: "POST", body: JSON.stringify(body) })).json();
}
/* 토큰 칸은 탭마다 하나씩 그려지고 안 보이는 탭도 DOM에 남는다 — id로 찾으면 숨은 첫 칸(빈 값)을 읽는다(2026-11-25 효니 «토큰 넣어달래»).
 * 그래서 class로 찾아 «지금 보이는 칸»을 읽고, 한 칸에 넣으면 다른 탭의 칸에도 같이 넣는다. */
function tokenField() { return `<label class="field"><span>교사 토큰</span><input class="tokenIn" type="password" autocomplete="off" value="${esc(teacherToken())}" oninput="tokenTyped(this)"></label>`; }
function tokenTyped(el) { const v = el.value.trim(); if (v) setToken(v); document.querySelectorAll("input.tokenIn").forEach(o => { if (o !== el) o.value = el.value; }); }
function readToken() {
  const els = [...document.querySelectorAll("input.tokenIn")];
  const el = els.find(e => !e.closest("[hidden]") && e.value.trim()) || els.find(e => e.value.trim());
  if (el) setToken(el.value.trim());
  return T.token;
}

function renderTeacher() {
  show("sTeacher");
  document.querySelectorAll(".tab").forEach(b => {
    b.classList.toggle("on", b.dataset.tab === T.tab);
    b.onclick = () => { T.tab = b.dataset.tab; T.assignOpen = false; T.ptsOpen = false; renderTeacher(); }; // 탭을 옮기면 «교사용»(성적)·개인 점수 칸은 닫힌다
  });
  $("tLive").hidden = T.tab !== "live"; $("tHouses").hidden = T.tab !== "houses"; $("tPoints").hidden = T.tab !== "points"; $("tBank").hidden = T.tab !== "bank";
  if (T.tab !== "live") stopPoll();
  if (T.tab === "live") renderLive();
  if (T.tab === "houses") renderAssign();
  if (T.tab === "points") renderPoints();
  if (T.tab === "bank") renderBank();
}

/* ───────── 수업 진행 ───────── */
function liveSave() { ss("sd2_live", T.live); }
function stopPoll() { clearInterval(T.poll); T.poll = null; T.pollQid = ""; clearInterval(T.tickT); T.tickT = null; }
function renderLive() {
  if (!T.live) T.live = ss("sd2_live");
  const v = $("tLive");
  if (!T.live) {
    v.innerHTML = `<div class="card"><h2 class="h2">수업 시작</h2>
      <div class="row3">${tokenField()}<label class="field"><span>반</span><input id="banIn" type="text" inputmode="numeric" maxlength="2" value="${esc(T.ban || "5")}"></label>
      <label class="field"><span>차시</span><select id="sessIn">${SESSIONS.filter(s => !s.mockOnly).map(s => `<option value="${s.id}">${esc(s.title)}</option>`).join("")}</select></label></div>
      <p class="hint">토큰이 있으면 학생들이 고른 답의 분포가 2초마다 뜬다. 없어도 문제·단서·개념 카드는 쓸 수 있어. 토큰은 이 탭을 닫으면 지워져.</p>
      <button class="btn primary" type="button" id="liveGo">수업 시작</button></div>`;
    $("liveGo").addEventListener("click", () => {
      readToken();
      const ban = String($("banIn").value.trim() || "5");
      T.ban = ban;
      const s = sessionById($("sessIn").value);
      T.live = { sessionId: s.id, gb: "3" + ban.padStart(2, "0"), k: -1, reveal: false, dist: false, clue: false, card: false, layerCard: false, snaps: {}, present: {}, openedAt: Date.now() };
      liveSave(); renderLive();
    });
    return;
  }
  const L = T.live, s = sessionById(L.sessionId), steps = stepsOf(s), sIdx = SESSIONS.indexOf(s);
  migrateLive(L, steps);
  const st = steps[L.k];
  const keyNow = keyFor(sIdx, L.k + 1 > steps.length ? steps.length : Math.max(0, L.k));
  const layer = st ? st.layer : (L.k < 0 ? s.parts[0].layer : s.parts[s.parts.length - 1].layer);
  const bundleIdx = st ? bundlesForSession(s).findIndex(b => b.id === st.bundle) + 1 : 0;
  const label = L.k < 0 ? "대기실 — 학생 입장" : L.k >= steps.length ? "마무리" : `묶음 ${bundleIdx}/${bundlesForSession(s).length} · ${st.kind === "demo" ? "시범 문제(풀어 주며 설명)" : "⚔️ 보스 공격(학생 혼자)"}`;
  v.className = "tab-pane layer-" + layer;
  v.innerHTML = `<div class="live-top">
      <div class="live-head"><span class="live-title">${esc(s.title)} · ${Number(L.gb.slice(1))}반</span><span class="live-label">${esc(label)}</span>
        <span class="key-pill" title="학생이 넣을 열쇠 글자(이 문제 열기)">🔑 ${esc(L.k < 0 ? keyFor(sIdx, 0) : keyNow)}</span></div>
      ${progressHTML(steps, L.k)}
      ${st ? `<div class="big-timer" id="bigTimer"><span class="bt-num" id="liveTime"></span><div class="bt-track"><i id="liveTimeBar"></i></div>
        <button class="btn ghost bt-btn" type="button" id="lPlus">＋30초</button><button class="btn ghost bt-btn" type="button" id="lSound" aria-pressed="${soundOn()}">${soundOn() ? "🔔 소리 켬" : "🔕 소리 끔"}</button></div>` : ""}
      <div class="live-bars" id="liveBars">${liveBarsHTML(s, steps, layer)}</div>
    </div>
    <div id="liveBody"></div>
    <div class="live-ctrl">
      <button class="btn ghost" type="button" id="lPrev" ${L.k < 0 ? "disabled" : ""}>◀ 이전</button>
      ${st ? `<button class="btn ${L.dist ? "primary" : ""}" type="button" id="lDist">분포 ${L.dist ? "숨기기" : "보기"}</button>
      <button class="btn ${L.reveal ? "primary" : ""}" type="button" id="lReveal">${L.reveal ? "정답 숨기기" : "정답 공개"}</button>` : ""}
      ${st && st.kind === "demo" ? `<button class="btn ${L.clue ? "primary" : ""}" type="button" id="lClue">🖍 단서</button><button class="btn ${L.card ? "primary" : ""}" type="button" id="lCard">📖 개념 카드</button>` : ""}
      <button class="btn ${L.layerCard ? "primary" : ""}" type="button" id="lLayer">층 정리</button>
      <button class="btn primary" type="button" id="lNext" ${L.k >= steps.length ? "disabled" : ""}>${L.k + 1 >= steps.length ? "마무리 ▶" : "다음 ▶"}</button>
      <button class="btn ghost" type="button" id="lEnd">설정</button>
    </div>`;
  const body = $("liveBody");
  if (L.k < 0) {
    body.innerHTML = `<div class="card boss-card">${bossArt(layerOf(layer).boss)}<h2>${esc(layerOf(layer).boss.name)}</h2><p>${esc(layerOf(layer).boss.line)}</p>
      <p class="big-key">열쇠 글자 <b>${esc(keyFor(sIdx, 0))}</b></p><p>학생: 학번·이름 → (처음이면 성향 테스트) → 대기실에서 위 글자를 넣으면 첫 문제가 열린다.</p>
      <div class="btn-row"><button class="btn primary" type="button" id="lDraw">🎲 기숙사 발표</button></div></div>
      <div id="absBox">${absentBoxHTML(L)}</div>` + (L.layerCard ? layerCardHTML(layer) : "");
  } else if (L.k >= steps.length) {
    body.innerHTML = liveEndHTML(s, steps, sIdx) + (L.layerCard ? layerCardHTML(layer) : "");
  } else {
    const q = qById(st.qid), b = bundleOf(st.bundle);
    body.innerHTML = (L.reveal && st.kind === "attack" ? battleHTML(s, steps, st) : "") +
      `<div class="live-grid ${L.card && st.kind === "demo" ? "with-card" : ""}"><div>${questionHTML(q, L.k + 1, steps.length, { kind: st.kind, big: true, clues: L.clue ? cluesFor(s, st.bundle) : [] })}</div>
      ${L.card && st.kind === "demo" ? `<div>${conceptCardHTML(b, true)}</div>` : ""}</div>
      ${L.reveal ? studyHTML(q, b, st) : ""}
      ${L.dist || L.reveal ? `<div class="card dist" id="distBox">${distHTML(q, L.snaps[st.qid] || [], L.reveal)}</div>` : ""}
      ${L.layerCard ? layerCardHTML(layer) : ""}`;
    if (L.reveal) markChoices(body, q, 0);
    if (L.reveal && st.kind === "attack") runBattle(st);
  }
  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener("click", fn); };
  bind("lPrev", () => liveMove(-1));
  bind("lNext", () => liveMove(1));
  bind("lDist", () => { L.dist = !L.dist; liveSave(); renderLive(); });
  bind("lReveal", async () => {
    if (!L.reveal && teacherToken() && !confirmReveal(steps)) return;
    // 공개 직전 2초 안에 낸 답도 피해에 들어가게 분포를 한 번 더 받는다(최대 3초)
    if (!L.reveal && st && st.kind === "attack" && teacherToken() && !S.preview && !(L.hit || {})[st.qid]) {
      const btn = $("lReveal"); if (btn) { btn.disabled = true; btn.textContent = "분포 받는 중…"; }
      await Promise.race([pollOnce(st.qid), new Promise(r => setTimeout(r, 3000))]);
      if (T.live !== L) return;
    }
    L.reveal = !L.reveal; if (L.reveal) { fixPresent(steps); recordHit(steps); if (steps[L.k]) L.shown = { ...(L.shown || {}), [steps[L.k].qid]: true }; } liveSave(); renderLive(); if (L.reveal && steps[L.k] && steps[L.k].kind === "attack") window.scrollTo({ top: 0, behavior: "smooth" }); }); // 전투 장면은 맨 위(고정 머리 바로 아래)에 있다
  bind("lClue", () => { L.clue = !L.clue; liveSave(); renderLive(); });
  bind("lCard", () => { L.card = !L.card; liveSave(); renderLive(); });
  bind("lLayer", () => { L.layerCard = !L.layerCard; liveSave(); renderLive(); });
  // 시간이 이미 끝났으면 «지금부터 30초», 남아 있으면 남은 시간에 30초를 더한다
  bind("lPlus", () => { const el = (Date.now() - L.openedAt) / 1000, left = STEP_SEC + (L.plus || 0) - el; L.plus = (left > 0 ? (L.plus || 0) : Math.ceil(el) - STEP_SEC) + 30; liveSave(); T.beep = null; liveTick(); });
  bind("lSound", () => { setSound(!soundOn()); if (soundOn()) beep(880, 0.12); renderLive(); });
  bind("lDraw", () => openDraw(L));
  bindAbsent(L);
  bind("lEnd", () => { if (!confirm("수업 진행을 끝내고 설정으로 돌아갈까? (기록한 분포는 지워져)")) return; stopPoll(); T.live = null; ss("sd2_live", null); renderLive(); });
  // 타이머(표시만)와 분포 폴링 — 이미 같은 문제를 폴링 중이면 그대로 둔다(다시 그릴 때마다 새로 시작하면 요청이 끝없이 이어진다)
  if (!T.tickT) T.tickT = setInterval(liveTick, 500);
  liveTick();
  const qid = st && teacherToken() && !S.preview ? st.qid : "";
  if (T.pollQid !== qid) {
    clearInterval(T.poll); T.poll = null; T.pollQid = qid;
    if (qid) { pollOnce(qid); T.poll = setInterval(() => pollOnce(qid), 2000); }
  }
}
/* 문제 타이머(2026-11-25 수업 뒤: 더 크게 + 소리). 넘겨도 막지 않는다. 정답을 공개하면 멈춘다.
 * 소리: 10초 남으면 «띵» 한 번, 3·2·1초 짧게, 끝나면 세 번. 🔔 버튼으로 끄고 켠다(이 기기에 저장). */
let AC = null;
function soundOn() { return store.get("sd2_sound") !== false; }
function setSound(on) { store.set("sd2_sound", !!on); }
function beep(freq, dur, when) {
  if (!soundOn()) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === "suspended") AC.resume();
    const t0 = AC.currentTime + (when || 0), o = AC.createOscillator(), g = AC.createGain();
    o.type = "square"; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(AC.destination); o.start(t0); o.stop(t0 + dur + 0.05);
  } catch (e) { /* 소리 못 내는 기기 */ }
}
// 쿵 울림(전투 장면 타격·등장): 잡음을 낮은 음만 남기고 짧게. 세기 0~1
function rumble(power, when) {
  if (!soundOn()) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const len = Math.round(AC.sampleRate * (0.15 + power * 0.35)), buf = AC.createBuffer(1, len, AC.sampleRate), ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    const src = AC.createBufferSource(), lp = AC.createBiquadFilter(), g = AC.createGain(), t0 = AC.currentTime + (when || 0);
    src.buffer = buf; lp.type = "lowpass"; lp.frequency.value = 180 + power * 400; g.gain.value = 0.25 + power * 0.45;
    src.connect(lp); lp.connect(g); g.connect(AC.destination); src.start(t0);
  } catch (e) { /* 소리 못 내는 기기 */ }
}
// 브라우저는 클릭 전에는 소리를 막아서, 교사 화면 첫 클릭 때 소리 장치를 깨운다
document.addEventListener("pointerdown", () => { if (!AC && soundOn() && !$("sTeacher").hidden) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } }, { once: false, passive: true });
function liveTick() {
  const el = $("liveTime"), L = T.live; if (!el || !L) return;
  const st = stepsOf(sessionById(L.sessionId))[L.k];
  if (!st) { el.textContent = ""; return; }
  const total = STEP_SEC + (L.plus || 0);
  const left = Math.ceil(total - (Date.now() - L.openedAt) / 1000);
  const box = $("bigTimer"), bar = $("liveTimeBar");
  if (L.reveal) { el.textContent = "정답 공개"; if (box) box.className = "big-timer stop"; if (bar) bar.style.width = "0%"; return; }
  el.textContent = left > 0 ? fmtSec(left) : "시간 끝!";
  if (bar) bar.style.width = Math.max(0, Math.min(100, left / total * 100)) + "%";
  if (box) box.className = "big-timer" + (left <= 0 ? " over" : left <= 10 ? " hurry" : "");
  // 소리: 같은 초에 두 번 울리지 않게 문제·초를 기억
  const tag = L.k + ":" + L.openedAt + ":" + (L.plus || 0);
  if (!T.beep || T.beep.tag !== tag) T.beep = { tag, done: {} };
  const ring = (k, fn) => { if (!T.beep.done[k]) { T.beep.done[k] = 1; fn(); } };
  if (left === 10) ring(10, () => beep(988, 0.25));
  if (left >= 1 && left <= 3) ring(left, () => beep(660, 0.1));
  if (left <= 0 && left > -2) ring(0, () => { beep(880, 0.3); beep(880, 0.3, 0.4); beep(1175, 0.6, 0.8); });
}

/* ───────── 오늘 결석 체크(2026-11-25 수업 뒤) ─────────
 * 대기실에서 명단 번호를 눌러 결석 표시 → «기숙사 포인트» 탭 결석 칸과 같은 곳(sd2_absent[반:차시])에 저장돼 평균 분모에서 빠진다.
 * 기숙사 발표에서도 빠진다. 명단은 houseRoster(토큰 필요). */
function absentKey(L) { return L.gb + ":" + L.sessionId; }
function absentNums(L) { return ((store.get("sd2_absent") || {})[absentKey(L)] || "").split(/[,\s]+/).filter(Boolean).map(n => String(Number(n))); }
function setAbsentNums(L, nums) { const all = store.get("sd2_absent") || {}; all[absentKey(L)] = nums.sort((a, b) => a - b).join(","); store.set("sd2_absent", all); }
async function loadRoster() {
  if (T.roster && T.roster.length) return T.roster;
  const j = await tGet({ mode: "houseRoster", token: T.token, grade: "3" });
  if (j.result !== "success") throw new Error(j.message || "명단을 못 불러왔어");
  T.roster = j.list; return T.roster;
}
function absentBoxHTML(L) {
  const abs = absentNums(L);
  const mine = (T.roster || []).filter(r => r.studentId.slice(0, 3) === L.gb).sort((a, b) => a.studentId < b.studentId ? -1 : 1);
  if (!mine.length) return `<div class="card abs-card"><p class="h2">오늘 결석 체크</p>
    <p class="hint">${teacherToken() ? "명단을 불러오면 번호를 눌러 결석을 표시할 수 있어." : "토큰을 넣고 시작해야 명단을 불러와. 대신 번호를 직접 써도 돼."}</p>
    <div class="btn-row">${teacherToken() ? `<button class="btn" type="button" id="absLoad">명단 불러오기</button>` : ""}</div>
    <label class="field"><span>결석 번호(쉼표로)</span><input id="absTxt" type="text" inputmode="numeric" value="${esc(abs.join(","))}"></label></div>`;
  return `<div class="card abs-card"><p class="h2">오늘 결석 체크 <small class="hint">— 눌러서 표시 · 결석 ${abs.length}명 · 기숙사 평균에서 빠짐</small></p>
    <div class="abs-grid">${mine.map(r => { const n = String(Number(r.studentId.slice(3))); return `<button type="button" class="abs-chip ${abs.includes(n) ? "on" : ""}" data-n="${n}" aria-pressed="${abs.includes(n)}">${n} ${esc(r.name)}</button>`; }).join("")}</div></div>`;
}
function bindAbsent(L) {
  const box = $("absBox"); if (!box) return;
  const redraw = () => { box.innerHTML = absentBoxHTML(L); bindAbsent(L); };
  const ld = $("absLoad");
  if (ld) ld.addEventListener("click", async () => { ld.disabled = true; ld.textContent = "불러오는 중…"; try { await loadRoster(); } catch (e) { toast(e.message || "명단을 못 불러왔어"); } redraw(); });
  const tx = $("absTxt");
  if (tx) tx.addEventListener("change", () => { setAbsentNums(L, tx.value.split(/[,\s]+/).filter(Boolean).map(n => String(Number(n)))); toast("결석 저장"); });
  box.querySelectorAll(".abs-chip").forEach(b => b.addEventListener("click", () => {
    const set = new Set(absentNums(L)), n = b.dataset.n;
    set.has(n) ? set.delete(n) : set.add(n);
    setAbsentNums(L, [...set]); redraw();
  }));
}

/* ───────── 기숙사 발표(칠판용, 2026-11-25 수업 뒤) ─────────
 * 배정은 성적 균형이지만, 칠판에는 «뽑기»처럼 보이게: 순서를 섞어 한 명씩 이름이 기숙사 사이를 돌다 멈춘다.
 * 점수·순위·띠는 하나도 안 나온다. 결석 체크한 학생은 빠진다(다음 시간 태블릿에서 자기 기숙사를 봄). */
async function openDraw(L) {
  if (!teacherToken()) { toast("토큰을 넣고 시작해야 명단을 불러와"); return; }
  try { await loadRoster(); } catch (e) { toast(e.message || "명단을 못 불러왔어"); return; }
  const abs = absentNums(L);
  const all = T.roster.filter(r => r.studentId.slice(0, 3) === L.gb);
  if (!all.length) { toast("이 반 기숙사 명단이 아직 없어"); return; }
  const list = all.filter(r => !abs.includes(String(Number(r.studentId.slice(3)))));
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ov = document.createElement("div");
  ov.className = "draw-ov"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-label", "기숙사 발표");
  ov.innerHTML = `<div class="draw-head"><b>${Number(L.gb.slice(1))}반 기숙사 뽑기</b><span class="hint" id="drawCnt">0 / ${list.length}</span>
      <span class="draw-btns"><button class="btn primary" type="button" id="drawGo">▶ 뽑기 시작</button><button class="btn" type="button" id="drawAll">⏩ 한꺼번에</button><button class="btn ghost" type="button" id="drawX">닫기</button></span></div>
    <div class="draw-slot" id="drawSlot"><span class="ds-name">?</span><span class="ds-house">🎲</span></div>
    <div class="draw-cols">${HOUSES.map(h => `<div class="draw-col" style="--hcolor:${h.color}" data-h="${esc(h.name)}"><b>${h.icon} ${esc(h.name)}</b><ul></ul></div>`).join("")}</div>
    ${abs.length ? `<p class="hint draw-foot">오늘 없는 ${abs.length}명은 다음 시간에 태블릿에서 자기 기숙사를 봐.</p>` : ""}`;
  document.body.appendChild(ov);
  let i = 0, run = false, stop = false, timer = null;
  const slot = ov.querySelector("#drawSlot"), cnt = ov.querySelector("#drawCnt");
  const place = r => {
    const col = ov.querySelector(`.draw-col[data-h="${CSS.escape(r.house)}"] ul`);
    if (col) { const li = document.createElement("li"); li.textContent = r.name; li.className = "pop"; col.appendChild(li); }
    cnt.textContent = (++i) + " / " + list.length;
  };
  const one = () => new Promise(res => {
    const r = list[i], h = houseByName(r.house);
    slot.querySelector(".ds-name").textContent = r.name;
    if (reduce) { slot.querySelector(".ds-house").textContent = (h ? h.icon + " " : "") + r.house; place(r); return res(); }
    let n = 0, d = 50; const spins = 7 + Math.floor(Math.random() * 4);
    const spin = () => {
      if (stop) return res();
      const hh = n < spins ? HOUSES[n % HOUSES.length] : h;
      slot.style.setProperty("--hcolor", hh ? hh.color : "#888");
      slot.querySelector(".ds-house").textContent = hh ? hh.icon + " " + hh.name : r.house;
      if (n < spins) { beep(500 + (n % 4) * 120, 0.04); n++; d *= 1.13; timer = setTimeout(spin, d); }
      else { beep(1046, 0.25); slot.classList.add("land"); setTimeout(() => slot.classList.remove("land"), 400); place(r); timer = setTimeout(res, 500); }
    };
    spin();
  });
  const go = async () => { if (run) return; run = true; ov.querySelector("#drawGo").disabled = true; while (i < list.length && !stop) await one(); run = false; if (i >= list.length) slot.querySelector(".ds-name").textContent = "끝! 🎉"; };
  ov.querySelector("#drawGo").addEventListener("click", go);
  ov.querySelector("#drawAll").addEventListener("click", () => { stop = true; clearTimeout(timer); while (i < list.length) place(list[i]); slot.querySelector(".ds-name").textContent = "끝! 🎉"; slot.querySelector(".ds-house").textContent = ""; ov.querySelector("#drawGo").disabled = true; });
  ov.querySelector("#drawX").addEventListener("click", () => { stop = true; clearTimeout(timer); ov.remove(); });
}
function liveBarsHTML(s, steps, layer) {
  const L = T.live, aq = L.animQ || T.playing;
  const boss = bossState(s, steps, layer, aq), hs = houseLive(steps); // 전투 장면이 움직이는 동안 위 막대는 공격 전 값(끝나면 renderLiveBars)
  return `<div class="bar boss"><span class="bar-label">${layerOf(layer).boss.icon} ${esc(layerOf(layer).boss.name)}</span><div class="bar-track"><div class="bar-fill" style="width:${boss.hp ? boss.left / boss.hp * 100 : 100}%"></div></div><span class="bar-num">${boss.hp ? boss.left + "/" + boss.hp : "—"}</span></div>
    <div class="house-bars">${HOUSES.map(h => `<span class="hb" style="--hcolor:${h.color}">${h.icon}<i style="width:${hs.max ? Math.round((hs.avg[h.name] || 0) / hs.max * 100) : 0}%"></i><b>${hs.avg[h.name] != null ? hs.avg[h.name].toFixed(1) : "—"}</b></span>`).join("")}</div>`;
}
// 정답을 공개하면 아직 안 낸 학생이 칠판을 보고 고를 수 있어서, 지금 문제를 낸 인원이 앞 문제보다 적으면 한 번 묻는다
function confirmReveal(steps) {
  const L = T.live, st = steps[L.k]; if (!st) return true;
  const now = (L.snaps[st.qid] || []).length;
  const before = Math.max(0, ...steps.slice(0, L.k).map(x => (L.snaps[x.qid] || []).length));
  if (now >= before) return true;
  return confirm(`지금 ${now}명 냈어(앞 문제는 ${before}명). 안 낸 학생이 정답을 보고 고를 수 있어. 그래도 공개할까?`);
}
/* 2026-12-02 효니 «문제가 얼마나 남았는지 잘 안 보여서 진행이 어렵고»: 칠판 고정 머리에 단계 칸 + «남은 문제 N개».
 * 칸: 📖 시범 / ⚔️ 공격, 지난 것은 채움, 지금 것은 크게 테두리. 묶음 사이엔 틈. */
function progressHTML(steps, k) {
  const n = steps.length, cur = Math.max(-1, Math.min(n, k));
  const left = cur < 0 ? n : Math.max(0, n - cur - 1);
  const atkLeft = steps.filter((x, i) => i > cur && x.kind === "attack").length;
  const text = cur < 0 ? `오늘 문제 <b>${n}</b>개 (보스 공격 ${steps.filter(x => x.kind === "attack").length})`
    : cur >= n ? `<b>모두 끝!</b>`
    : `<b>${cur + 1}</b> / ${n} 문제 · 남은 문제 <b>${left}</b>개${atkLeft ? ` (⚔️ ${atkLeft})` : ""}`;
  return `<div class="prog" aria-label="문제 진행">
    <ol class="prog-dots">${steps.map((x, i) => `<li class="${i < cur ? "done" : i === cur ? "now" : ""} ${x.kind}${i && steps[i - 1].bundle !== x.bundle ? " gap" : ""}" title="${i + 1}번 ${x.kind === "demo" ? "시범" : "보스 공격"}">${x.kind === "demo" ? "📖" : "⚔️"}</li>`).join("")}</ol>
    <span class="prog-txt">${text}</span></div>`;
}
function liveMove(d) {
  const L = T.live, s = sessionById(L.sessionId), steps = stepsOf(s);
  L.k = Math.max(-1, Math.min(steps.length, L.k + d));
  L.reveal = false; L.dist = false; L.clue = false; L.card = false; L.plus = 0; L.openedAt = Date.now(); L.animQ = null;
  liveSave(); renderLive(); window.scrollTo(0, 0);
}
async function pollOnce(qid) {
  const L = T.live; if (!L) return;
  try {
    const j = await tGet({ mode: "dungeonTally", token: T.token, gradeBan: L.gb, session: sessionById(L.sessionId).gameId, qid });
    if (j.result !== "success") return;
    if (!T.live) return;
    const prevN = (L.snaps[qid] || []).length;
    L.snaps[qid] = j.picks; liveSave();
    const box = $("distBox");
    const s = sessionById(L.sessionId), steps = stepsOf(s), st = steps[L.k];
    if (box && st && st.qid === qid) box.innerHTML = distHTML(qById(qid), j.picks, L.reveal);
    if (prevN !== j.picks.length) renderLiveBars();
  } catch (e) { /* 다음 폴링에서 */ }
}
// 막대(보스·기숙사)만 다시 그린다(문항·분포·버튼은 그대로)
function renderLiveBars() {
  const L = T.live, el = $("liveBars"); if (!L || !el) return;
  const s = sessionById(L.sessionId), steps = stepsOf(s), st = steps[L.k];
  el.innerHTML = liveBarsHTML(s, steps, st ? st.layer : s.parts[s.parts.length - 1].layer);
}
function distHTML(q, picks, reveal) {
  const n = picks.length;
  const cnt = [0, 0, 0, 0, 0], sureWrong = picks.filter(p => p.c === "sure" && p.p !== q.ans).length;
  picks.forEach(p => { if (p.p >= 1 && p.p <= 5) cnt[p.p - 1]++; });
  const max = Math.max(1, ...cnt);
  // 2026-12-02(출처: 효니 말 «응, 숨겨»): 공개 전엔 보기별 인원을 칠판에 띄우지 않는다 — 학생이 칠판 보기 글을 보고 많이 고른 쪽을 따라 고를 수 있어서. 제출 인원만.
  return `<div class="q-meta"><span><b>제출 ${n}명</b></span>${reveal ? `<span class="warn">🔥 확신했는데 틀림 ${sureWrong}명</span>` : `<span>정답은 아직 숨김</span>`}</div>
    ${!reveal ? `<p class="hint dist-wait">보기별 인원은 «정답 공개» 때 보여 줘.</p>` : `<div class="dist-rows">${q.ch.map((c, i) => `<div class="dist-row ${reveal && i + 1 === q.ans ? "right" : ""}"><span class="dn">${CIRCLE[i]}</span><div class="dist-track"><i style="width:${Math.round(cnt[i] / max * 100)}%"></i></div><span class="dc">${cnt[i]}</span></div>`).join("")}</div>`}
    ${!teacherToken() ? `<p class="hint">토큰 없이 시작해서 분포를 못 불러와. «설정»에서 토큰을 넣고 다시 시작해.</p>` : ""}`;
}
// 보스: 층의 공격 문항 수 × (그 층 첫 공격 문제를 공개할 때 제출 인원) × Logic.BOSS_RATE(0.8). 피해는 정답 공개 때 분포 기준(정답 1, 확신 정답 2, 확신 오답은 반격 +1)
function fixPresent(steps) {
  const L = T.live, st = steps[L.k];
  if (!st || st.kind !== "attack" || L.present[st.layer]) return;
  L.present[st.layer] = (L.snaps[st.qid] || []).length || 0;
}
// 2026-12-01: 피해는 «정답 공개» 때 찍어 둔 L.hit만 센다. 전에는 학생이 낼 때마다 HP가 줄어 칠판만 보고도 정답 쪽을 짐작할 수 있었고,
// 공개 뒤에 늦게 낸 답까지 피해로 들어갔다.
// 2026-12-02: 확신 오답은 보스 반격(HP +1). 남은 HP는 공개한 문제를 차례로(Logic.hpTrack). skipQ = 그 문제는 아직 안 친 것으로(전투 장면이 움직이는 동안)
// 돌려주는 값: hp, left(남은 HP), dmg(= hp − left, 예전 식과 맞춤), at(skipQ 문제의 before·mid·after)
function bossState(s, steps, layer, skipQ) {
  const L = T.live; L.hit = L.hit || {};
  const atk = steps.filter(x => x.kind === "attack" && x.layer === layer);
  const present = L.present[layer] || 0;
  const hp = present ? Logic.bossHp(atk.length, present) : 0;
  const done = atk.filter(x => L.hit[x.qid]);
  const track = Logic.hpTrack(hp, done.map(x => L.hit[x.qid]));
  const i = skipQ ? done.findIndex(x => x.qid === skipQ) : -1;
  const at = i >= 0 ? track[i] : null;
  const left = at ? at.before : track.length ? track[track.length - 1].after : hp;
  return { hp, left, dmg: hp - left, at };
}
// 공개 순간 분포 → {total 피해, by 기숙사별 피해, heal 확신 오답 수, crit 확신 정답 수}
function hitOf(qid, picks) {
  const q = qById(qid), by = {}; let total = 0, heal = 0, crit = 0;
  (picks || []).forEach(p => {
    const a = { kind: "attack", pick: p.p, ok: p.p === q.ans, conf: p.c };
    const d = Logic.damage(a);
    total += d; heal += Logic.heal(a); if (d === 2) crit++;
    if (p.h) by[p.h] = (by[p.h] || 0) + d;
  });
  return { total, by, heal, crit };
}
// 정답 공개 순간의 분포로 이 문제 피해를 찍는다(기숙사별). 한 문제에 한 번만.
function recordHit(steps) {
  const L = T.live, st = steps[L.k]; L.hit = L.hit || {};
  if (!st || st.kind !== "attack" || L.hit[st.qid]) return;
  L.hit[st.qid] = hitOf(st.qid, L.snaps[st.qid]);
  if (!reducedMotion()) L.animQ = st.qid; // animQ: 다음 그리기에서 전투 장면을 한 번 움직인다(움직임 줄이기면 끝 상태만)
}
function reducedMotion() { return matchMedia("(prefers-reduced-motion: reduce)").matches; }
// 장면이 움직이는 동안(메모리에만, T.playing) 위 보스·기숙사 막대는 이 문제를 빼고 그린다
function hideHit(qid) { return T.playing === qid; }
// 이 기능 전에 저장된 수업 상태(sd2_live)에는 hit·shown이 없다 → 지금 문제 앞까지(공개 중이면 지금 문제도) 공개한 것으로 보고 채운다
function migrateLive(L, steps) {
  if (L.shown) return;
  L.shown = {}; L.hit = L.hit || {};
  steps.forEach((x, i) => {
    if (i > L.k || (i === L.k && !L.reveal)) return;
    if (!(L.snaps[x.qid] || []).length) return;
    L.shown[x.qid] = true;
    if (x.kind === "attack" && !L.hit[x.qid]) L.hit[x.qid] = hitOf(x.qid, L.snaps[x.qid]);
  });
}
/* ───────── 칠판 전투 장면(2026-12-01 효니 «RPG 도트 게임처럼 데미지») ─────────
 * 보스 공격 문제에서 «정답 공개»를 누르면 기숙사가 차례로 공격 → 피해 숫자 → 보스 흔들림 → HP 바 줄어듦 → 처치. */
function pxImg(px, img, alt, cls) {
  const src = px || img; if (!src) return "";
  return `<img class="px ${cls || ""}" src="${esc(src)}" alt="${esc(alt || "")}" decoding="async"${px && img ? ` onerror="this.onerror=null;this.classList.remove('px');this.src='${esc(img)}'"` : ""}>`;
}
function battleHTML(s, steps, st) {
  const L = T.live, boss = layerOf(st.layer).boss, b = bossState(s, steps, st.layer, st.qid), h = (L.hit || {})[st.qid] || { total: 0, by: {}, heal: 0 };
  // 앞 문제에서 이미 처치됐으면 before도 0(0 → 0). mid = 기숙사 공격 직후, after = 보스 반격(확신 오답) 뒤
  const at = b.at || { before: b.left, mid: b.left, after: b.left };
  const before = at.before, mid = at.mid, after = at.after;
  const play = L.animQ === st.qid && !reducedMotion();
  const shown = play ? before : after, pct = n => b.hp ? Math.round(n / b.hp * 100) : 100;
  const dead = !play && b.hp && after === 0;
  const msg = !teacherToken() ? "토큰 없이 시작해서 피해를 셀 수 없어."
    : !b.hp ? "이 층 첫 공격의 제출 인원이 없어 보스 HP를 정하지 못했어."
    : play ? "공격 준비…" : battleMsg(boss, h, before, mid, after);
  // 2026-12-02 레이드 연출: 무대 위 띠(BOSS RAID·CRITICAL·RAID CLEAR)·연타 숫자·HP 잔상 막대·위아래 검은 띠. 효과 입자는 fx.js 캔버스
  return `<div class="card battle ${play ? "playing" : ""} ${dead ? "cleared" : ""}" id="battle" data-before="${before}" data-mid="${mid}" data-after="${after}" data-hp="${b.hp}">
    <i class="bt-bar top" aria-hidden="true"></i><i class="bt-bar bot" aria-hidden="true"></i>
    <div class="bt-banner" id="btBanner" aria-hidden="true"></div>
    <div class="bt-combo" id="btCombo" aria-hidden="true"></div>
    <div class="bt-stage">
      <div class="bt-heroes">${HOUSES.map(x => `<div class="bt-hero ${play ? "" : "done"}" data-h="${esc(x.name)}" style="--hcolor:${x.color};--glow:${window.FX ? FX.glow(x.name, x.color) : x.color}">${pxImg(x.px, x.img, x.name + " 기숙사")}<b class="bt-hd ${h.by[x.name] ? "" : "miss"}">${h.by[x.name] ? "−" + h.by[x.name] : "MISS"}</b><span>${esc(x.name)}</span></div>`).join("")}</div>
      <div class="bt-boss ${dead ? "dead" : ""}" id="btBoss"><i class="bt-aura" aria-hidden="true"></i>${pxImg(boss.px, boss.img, boss.name)}</div>
    </div>
    <div class="bt-hp"><span class="bt-name">${esc(boss.name)}</span><div class="bt-hptrack"><div class="bt-hpin"><i class="bt-ghost" id="btGhost" style="width:${pct(shown)}%"></i><i class="bt-fill" id="btFill" style="width:${pct(shown)}%"></i></div></div><b class="bt-hpnum" id="btNum">${b.hp ? shown + "/" + b.hp : "—"}</b></div>
    <p class="bt-msg" id="btMsg">${esc(msg)}</p>
  </div>`;
}
function battleMsg(boss, h, before, mid, after) {
  if (before === 0) return "이미 쓰러진 보스야.";
  if (after === 0) return "처치! " + boss.defeat;
  const heal = after - mid;
  const atk = h.total ? `이번 공격 피해 ${h.total}${h.crit ? ` (🔥 크리티컬 ${h.crit})` : ""}` : "이번 공격은 빗나갔어…";
  return heal > 0 ? `${atk} · 💢 보스 반격! 확신 오답 ${h.heal}명 → HP +${heal}` : atk;
}
/* 2026-12-02 효니 «보스 레이드 애니메이션 더 멋드러지게»(앞 판 «타격 애니메이션 좀 더»를 다시 짬)
 * ① 등장: 위아래 검은 띠 + «⚠ BOSS RAID ⚠» 띠가 지나가고 보스가 포효
 * ② 기숙사마다: 기운을 모아 → 기숙사 색 기운탄이 날아가 → 맞는 순간 잠깐 멈춤(히트 스톱)·충격파·불꽃·피해 숫자·연타 수
 *    큰 타격은 무대가 당겨지고 «CRITICAL!», 빗나가면 기운탄이 보스 위로 샌다
 * ③ 확신 오답이 있으면 보스 반격: 화면 가장자리가 붉어지고 붉은 조각이 기숙사로, HP는 초록으로 차오름
 * ④ 처치: 느린 화면 → 보스가 깜빡이다 픽셀로 부서짐 → «RAID CLEAR!»·꽃가루·팡파르
 * HP 막대는 붉은 칸이 먼저 줄고 하얀 잔상이 뒤따른다. 점수·HP 숫자 계산은 그대로(data-before/mid/after). */
function runBattle(st) {
  const L = T.live, el = $("battle");
  if (!el) return;
  // 끝난 장면도 불티는 잠깐 떠다니게(20초 뒤 끔 — 칠판 PC가 계속 그리지 않게)
  if (!el.classList.contains("playing")) { if (!reducedMotion()) { const f = FX.make(el); setTimeout(f.stop, 20000); } return; }
  L.animQ = null; liveSave(); T.playing = st.qid;
  const hp = Number(el.dataset.hp), mid = Number(el.dataset.mid), after = Number(el.dataset.after), before = Number(el.dataset.before);
  // 앞 문제에서 이미 쓰러진 보스(0 → 0)면 등장·공격 장면 없이 끝 상태만
  if (before === 0) { T.playing = null; el.classList.remove("playing"); const m = $("btMsg"); if (m) m.textContent = battleMsg(layerOf(st.layer).boss, L.hit[st.qid], 0, 0, 0); el.querySelectorAll(".bt-hero").forEach(x => x.classList.add("done")); renderLiveBars(); return; }
  let cur = before, combo = 0, sum = 0;
  const h = L.hit[st.qid], boss = layerOf(st.layer).boss;
  const heroes = [...el.querySelectorAll(".bt-hero")];
  const fx = FX.make(el);
  const alive = () => document.body.contains(el);
  const bossEl = () => $("btBoss"), bossImg = () => { const b = bossEl(); return b && b.querySelector("img"); };
  const at = (ms, fn) => setTimeout(() => { if (alive()) fn(); }, ms);
  const setHp = (n, heal) => {
    const f = $("btFill"), g = $("btGhost"), num = $("btNum"), w = (hp ? Math.round(n / hp * 100) : 100) + "%";
    if (f) { f.style.width = w; f.classList.toggle("heal", !!heal); }
    if (g) { if (heal) g.style.width = w; else setTimeout(() => { g.style.width = w; }, 420); } // 잔상은 조금 늦게 따라온다
    if (num) { num.textContent = n + "/" + hp; num.classList.remove("tick"); void num.offsetWidth; num.classList.add("tick"); }
  };
  const once = (node, cls, ms) => { if (!node) return; node.classList.remove(cls); void node.offsetWidth; node.classList.add(cls); if (ms) setTimeout(() => node.classList.remove(cls), ms); };
  const banner = (txt, cls, ms) => { const b = $("btBanner"); if (!b) return; b.className = "bt-banner " + (cls || ""); b.textContent = txt; void b.offsetWidth; b.classList.add("show"); if (ms) setTimeout(() => b.classList.remove("show"), ms); };
  const pop = (txt, cls, color) => { const b = bossEl(); if (!b) return; const p = document.createElement("b"); p.className = "bt-pop " + (cls || ""); if (color) p.style.setProperty("--hcolor", color); p.style.setProperty("--px", Math.round(Math.random() * 60 - 30) + "px"); p.textContent = txt; b.appendChild(p); setTimeout(() => p.remove(), 1300); };
  const msg = t => { const m = $("btMsg"); if (m) { m.textContent = t; once(m, "bump"); } };
  const comboShow = () => { const c = $("btCombo"); if (!c) return; c.innerHTML = `<b>${combo}</b> HIT<small>총 −${sum}</small>`; once(c, "show"); };

  // ① 등장
  let t = 0;
  at(80, () => { banner("⚠ BOSS RAID ⚠", "warn", 1100); once(bossEl(), "roar", 900); msg(`${boss.name} 등장!`); rumble(0.6); beep(98, 0.35); beep(82, 0.45, 0.2); });
  t = 1250;
  at(t, () => msg("⚔️ 공격!"));
  t += 250;

  // ② 기숙사 차례
  heroes.forEach(hero => {
    const name = hero.dataset.h, d = h.by[name] || 0;
    const color = hero.style.getPropertyValue("--glow").trim() || "#ffd23f";
    const big = d >= Math.max(4, hp * 0.05); // HP의 5%(최소 4) 넘게 한 번에 깎으면 큰 타격
    at(t, () => {
      hero.classList.add("done", "charge");
      beep(d ? 440 : 300, 0.05); beep(d ? 660 : 260, 0.06, 0.05);
      if (big && d && cur > 0) { el.classList.add("zoom"); banner("CRITICAL!", "crit", 700); }
    });
    at(t + 180, () => {
      hero.classList.remove("charge"); hero.classList.add(d ? "atk" : "missed");
      const target = bossImg(); if (!target) { el.classList.remove("zoom"); return; }
      if (!d) { fx.bolt(hero, target, color, { miss: true, d: 0.4, size: 6 }); beep(200, 0.08, 0.15); return; }
      // 앞 기숙사가 이미 HP를 0으로 만들었어도 맞힌 기숙사는 맞힌 것 — 빗나감 대신 «OVERKILL»(HP는 0 그대로)
      if (cur === 0) { fx.bolt(hero, target, color, { d: 0.32, size: 10, done: (x, y) => { if (!alive()) return; fx.impact(x, y, color, 1); once(bossEl(), "hit", 450); once(el, "quake", 400); combo++; sum += d; comboShow(); pop("OVERKILL", "over", color); beep(520, 0.06); beep(780, 0.08, 0.05); } }); return; }
      fx.bolt(hero, target, color, { d: big ? 0.26 : 0.32, size: big ? 16 : 10, done: (x, y) => {
        if (!alive()) return;
        const b = bossEl(), img = bossImg();
        fx.impact(x, y, color, big ? 3 : d >= 2 ? 2 : 1);
        fx.slowmo(0.12, big ? 170 : 90); // 히트 스톱: 맞는 순간 아주 잠깐 멈춘다
        once(img, "stop", big ? 170 : 90); setTimeout(() => once(b, "hit", 450), big ? 170 : 90);
        once(el, big ? "quake-big" : "quake", big ? 600 : 400);
        if (big) once(el, "flash", 300);
        combo++; sum += d; comboShow();
        pop("−" + d, big ? "big" : "", color);
        cur = Math.max(mid, cur - d); setHp(cur);
        rumble(big ? 0.35 : 0.18); beep(big ? 220 : 330, 0.07); beep(big ? 130 : 200, 0.14, 0.05);
        if (big) setTimeout(() => el.classList.remove("zoom"), 450);
      } });
    });
    t += d ? (big ? 1150 : 950) : 520;
  });

  // ③ 보스 반격(확신 오답) — 쓰러졌으면 없다
  if (after > mid) {
    at(t, () => {
      el.classList.add("danger"); banner("💢 COUNTER", "counter", 900);
      once(bossEl(), "counter", 700);
      msg(`💢 보스 반격! 확신했는데 틀린 ${h.heal}명`);
      const img = bossImg(); if (img) fx.counter(img, heroes);
      setTimeout(() => heroes.forEach(x => once(x, "hurt", 500)), 260);
      once(el, "quake", 400); rumble(0.4); beep(140, 0.2); beep(110, 0.25, 0.12);
    });
    t += 800;
    at(t, () => { const b = bossEl(); if (b) fx.heal(b); pop("+" + (after - mid), "heal"); setHp(after, true); beep(523, 0.08); beep(659, 0.08, 0.08); beep(784, 0.1, 0.16); });
    t += 1000;
    at(t, () => el.classList.remove("danger"));
  }

  // ④ 마무리
  const ko = hp && after === 0 && before > 0;
  if (ko) {
    at(t, () => { fx.slowmo(0.35, 900); once(bossImg(), "dying"); msg("…!"); beep(880, 0.06); beep(880, 0.06, 0.25); beep(880, 0.06, 0.5); });
    t += 950;
  }
  setTimeout(() => {
    if (T.playing === st.qid) T.playing = null;
    if (!alive()) { renderLiveBars(); return; }
    setHp(after); el.classList.remove("playing", "intro", "zoom", "danger");
    const c = $("btCombo"); if (c) c.classList.remove("show");
    if (ko) {
      const img = bossImg();
      if (img) { fx.shatter(img, HOUSES.map(x => FX.glow(x.name, x.color))); img.classList.remove("dying"); img.classList.add("gone"); }
      once(el, "quake-big", 700); el.classList.add("ko", "cleared");
      banner("RAID CLEAR!", "clear");
      setTimeout(() => { if (alive()) fx.confetti(HOUSES.map(x => FX.glow(x.name, x.color)).concat(["#ffd23f", "#fff"])); }, 350);
      rumble(0.9);
      msg("처치! " + boss.defeat); [523, 659, 784, 1047, 784, 1047].forEach((f, i) => beep(f, i > 3 ? 0.3 : 0.12, i * 0.13));
    } else msg(battleMsg(boss, h, before, mid, after));
    renderLiveBars();
    setTimeout(fx.stop, ko ? 8000 : 4000); // 꽃가루·불티가 다 내려온 뒤 그리기 고리를 끈다
  }, t + 200);
}
// 정답 공개 뒤 칠판에서 같이 보는 칸: 정답·해설·핵심 단서
function studyHTML(q, b, st) {
  return `<div class="card study-card"><p class="h2">📚 같이 보기 — 정답 ${CIRCLE[q.ans - 1]}</p><p>${esc(q.exp)}</p>${st.kind !== "demo" && b.card && b.card.trap ? `<p class="clue-line"><b>🔑 핵심 단서</b> ${esc(b.card.trap)}</p>` : ""}</div>`;
}
// 기숙사 평균(수업 중 어림값): 지금까지 분포의 점수 합 ÷ 그 기숙사에서 한 번이라도 낸 학생 수. 최종은 «기숙사 포인트» 탭(제출 기준)
function houseLive(steps) {
  const L = T.live, sum = {}, who = {};
  steps.forEach(x => {
    if (!(L.shown || {})[x.qid] || L.animQ === x.qid || hideHit(x.qid)) return; // 2026-12-01: 정답을 공개한 문제만(공개 전 막대가 움직이면 어느 기숙사가 맞혔는지 드러난다)
    const q = qById(x.qid);
    (L.snaps[x.qid] || []).forEach(p => {
      if (!p.h) return;
      sum[p.h] = (sum[p.h] || 0) + Logic.answerPts({ kind: x.kind, pick: p.p, conf: p.c, ok: p.p === q.ans });
      (who[p.h] = who[p.h] || new Set()).add(p.num);
    });
  });
  const avg = {}; let max = 0;
  Object.keys(sum).forEach(h => { avg[h] = sum[h] / who[h].size; max = Math.max(max, avg[h]); });
  return { avg, max };
}
function liveEndHTML(s, steps, sIdx) {
  const layers = [...new Set(steps.map(x => x.layer))];
  const hs = houseLive(steps);
  const order = HOUSES.map(h => ({ h, a: hs.avg[h.name] })).filter(x => x.a != null).sort((a, b) => b.a - a.a);
  return `<div class="card"><h2 class="h2" style="font-size:1.4rem">마무리</h2>
    ${layers.map(l => { const b = bossState(s, steps, l), slain = b.hp && b.dmg >= b.hp; return `<p class="boss-line">${layerOf(l).boss.icon} ${esc(layerOf(l).boss.name)} — ${b.hp ? (slain ? "<b>처치!</b> " + esc(layerOf(l).boss.defeat) : `HP ${b.hp - b.dmg} 남음`) : "분포 기록 없음"}</p>`; }).join("")}
    <h3 class="h2" style="margin-top:12px">오늘 기숙사(수업 중 어림값)</h3>
    <ol class="rank">${order.map(x => `<li style="--hcolor:${x.h.color}">${x.h.icon} ${esc(x.h.name)} <b>${x.a.toFixed(1)}</b></li>`).join("") || "<li>분포 기록이 없어</li>"}</ol>
    <p class="big-key">학생 결과 화면 열쇠 <b>${esc(keyFor(sIdx, steps.length))}</b></p>
    <p>학생 결과는 묶음이 끝날 때마다 자동 저장돼서, 안 보낸 학생도 거기까지 푼 점수로 들어가(한 문제도 안 푼 학생만 0점). «왜 틀렸나» 점수는 «제출하고 복사하기»를 눌러야 들어가. 최종 포인트는 «기숙사 포인트» 탭에서.</p></div>`;
}
function layerCardHTML(layerId) {
  const c = CARDS.find(x => x.layer === layerId); if (!c) return "";
  return `<div class="card slide layer-${c.layer}"><p class="eyebrow" style="color:var(--torch-deep)">층 정리 · ${esc(layerOf(c.layer).name)}</p><h2>${esc(c.title)}</h2>
    <div class="flow">${c.flow.map((f, i) => (i ? "<i>→</i>" : "") + `<span>${esc(f)}</span>`).join("")}</div>
    <h3>헷갈리면 이것만</h3><ul>${c.traps.map(p => `<li>${esc(p)}</li>`).join("")}</ul></div>`;
}

/* ───────── 기숙사 배정(houseAssign) ───────── */
function renderAssign() {
  const v = $("tHouses"), a = T.assign;
  // 2026-11-25 수업 뒤: 전자칠판에 띄워도 «성적으로 나눴다»가 안 보이게, 배정 방식·성적·상중하는 «교사용» 칸을 열어야 보인다
  const open = !!T.assignOpen;
  v.innerHTML = `<div class="card"><h2 class="h2">3학년 기숙사</h2>
    <div class="row3">${tokenField()}<span></span><span></span></div>
    <p id="aErr" class="err" style="color:var(--bad)"></p>
    <div class="btn-row"><button class="btn" type="button" id="aRoster">기숙사 명단 보기</button><button class="btn ghost" type="button" id="aOpen">${open ? "🔒 교사용 닫기" : "🔒 교사용 열기"}</button></div></div>
    ${open ? `<div class="card teacher-only"><p class="warn-box">교사 전용 — 칠판에 띄우지 말 것</p>
    <p class="hint">칠판 발표는 <b>«수업 진행» 대기실의 🎲 기숙사 발표</b>(한 명씩 이름이 돌다 멈춤, 점수 없음).</p>
    <p>반마다 학기말 합계로 줄을 세워 4명씩 띠를 짓고, 띠마다 기숙사 4곳에 1명씩 넣은 뒤 같은 띠 안에서 맞바꿔 기숙사 평균을 맞춘다. 학생은 성향 테스트 뒤 이 기숙사를 결과로 본다(테스트 답과 상관없음).</p>
    <div class="row3"><label class="field"><span>성적 기준</span><select id="basisIn"><option value="both">학기말 합계(수행 30 + 지필 70)</option><option value="exam">지필만</option></select></label><span></span><span></span></div>
    <div class="btn-row"><button class="btn primary" type="button" id="aPrev">미리보기</button>${a && a.result === "success" ? `<button class="btn" type="button" id="aConfirm" ${a.confirmed ? "disabled" : ""}>${a.confirmed ? "확정됨 ✓" : "이대로 확정"}</button>` : ""}</div></div>` : ""}
    ${T.rosterView ? rosterHTML(T.rosterView, open ? a : null) : ""}
    ${open && a && a.result === "success" ? assignHTML(a) : ""}`;
  $("aOpen").addEventListener("click", () => { T.assignOpen = !open; renderAssign(); });
  $("aRoster").addEventListener("click", async () => {
    readToken(); if (!T.token) { $("aErr").textContent = "토큰을 넣어 줘."; return; }
    try { const j = await tGet({ mode: "houseRoster", token: T.token, grade: "3" }); if (j.result !== "success") throw new Error(j.message); T.rosterView = j.list; }
    catch (e) { $("aErr").textContent = e.message || "명단을 불러오지 못했어."; return; }
    renderAssign();
  });
  if ($("aPrev")) $("aPrev").addEventListener("click", async () => {
    readToken(); if (!T.token) { $("aErr").textContent = "토큰을 넣어 줘."; return; }
    $("aPrev").disabled = true; $("aPrev").textContent = "계산 중…";
    try { const j = await tPost({ action: "houseAssign", token: T.token, grade: "3", basis: $("basisIn").value }); if (j.result !== "success") throw new Error(j.message); T.assign = j; T.assign.basis = $("basisIn").value; }
    catch (e) { T.assign = null; renderAssign(); $("aErr").textContent = e.message || "불러오지 못했어(백엔드 재배포 전이면 이 기능이 아직 없어)."; return; }
    renderAssign();
  });
  if ($("aConfirm")) $("aConfirm").addEventListener("click", async () => {
    if (!confirm("이 배정으로 확정할까? 학생들이 성향 테스트 결과로 이 기숙사를 보게 돼.")) return;
    const send = overwrite => tPost({ action: "houseAssign", token: T.token, grade: "3", basis: T.assign.basis, confirm: true, overwrite });
    try {
      let j = await send(false);
      if (j.already && confirm("이미 확정된 배정이 있어. 덮어쓸까? (이미 기숙사를 본 학생은 바뀐 기숙사를 못 봐 — 태블릿에 남은 결과가 우선)")) j = await send(true);
      if (j.result !== "success") throw new Error(j.message);
      T.assign = { ...j, basis: T.assign.basis }; T.roster = null; T.rows = null; T.rosterView = null; toast("확정했어"); renderAssign(); // 발표·결석 칸이 새 명단을 다시 불러오게
    } catch (e) { $("aErr").textContent = e.message || "확정 실패"; }
  });
}
/* 확정 명단: 반마다 기숙사 4칸에 이름. 미리보기를 불러 둔 상태면 반 안 순위로 상·중·하 띠를 붙인다(교사 화면 전용, 칠판에 띄우지 말 것). */
function rosterHTML(list, a) {
  if (!list.length) return `<div class="card"><p>아직 기숙사 명단이 없어.</p></div>`;
  const tier = {};
  if (a && a.list) {
    const byBan = {};
    a.list.forEach(s => { (byBan[s.studentId.slice(1, 3)] = byBan[s.studentId.slice(1, 3)] || []).push(s); });
    Object.values(byBan).forEach(arr => arr.slice().sort((x, y) => y.total - x.total).forEach((s, i, all) => {
      tier[s.studentId] = i < all.length / 3 ? "상" : i < all.length * 2 / 3 ? "중" : "하";
    }));
  }
  const byBan = {};
  list.forEach(s => { (byBan[s.studentId.slice(1, 3)] = byBan[s.studentId.slice(1, 3)] || []).push(s); });
  return `<div class="card"><h2 class="h2">기숙사 명단</h2>${Object.keys(tier).length ? `<p class="hint">이름 옆 상·중·하는 반 안 학기말 합계 순위(세 등분). 학생에게 보이지 말 것.</p>` : T.assignOpen ? `<p class="hint">«미리보기»를 먼저 누르면 이름 옆에 상·중·하 띠가 같이 나와.</p>` : ""}
    ${Object.entries(byBan).sort().map(([ban, arr]) => `<h3 class="bank-b">${Number(ban)}반 (${arr.length}명)</h3>
      <div class="roster-grid">${HOUSES.map(h => { const ms = arr.filter(s => s.house === h.name).sort((x, y) => x.studentId < y.studentId ? -1 : 1);
        const cnt = { 상: 0, 중: 0, 하: 0 }; ms.forEach(s => { if (tier[s.studentId]) cnt[tier[s.studentId]]++; });
        return `<div class="roster-col" style="--hcolor:${h.color}"><b>${h.icon} ${esc(h.name)} · ${ms.length}명</b>${Object.keys(tier).length ? `<small>상 ${cnt.상} · 중 ${cnt.중} · 하 ${cnt.하}</small>` : ""}
          <ul>${ms.map(s => `<li>${Number(s.studentId.slice(3))} ${esc(s.name)}${tier[s.studentId] ? ` <span class="tier t-${tier[s.studentId]}">${tier[s.studentId]}</span>` : ""}</li>`).join("")}</ul></div>`; }).join("")}</div>`).join("")}</div>`;
}
function assignHTML(a) {
  const byBan = {};
  a.list.forEach(s => { (byBan[s.studentId.slice(1, 3)] = byBan[s.studentId.slice(1, 3)] || []).push(s); });
  return `${(a.warnings || []).map(w => `<p class="warn-box">⚠️ ${esc(w)}</p>`).join("")}
    <div class="card"><p class="hint">지필: ${esc(a.examTitle || "-")} · 수행: ${esc(a.perfTitle || "-")}</p>
    <table class="tbl"><thead><tr><th>반</th>${HOUSES.map(h => `<th>${h.icon} ${esc(h.name)}<br><small>인원 · 평균</small></th>`).join("")}<th>평균 차이</th></tr></thead><tbody>
    ${a.summary.map(r => { const avgs = r.houses.map(h => h.avg); return `<tr><td>${Number(r.ban)}반 (${r.total}명)</td>${HOUSES.map(h => { const x = r.houses.find(y => y.house === h.name) || {}; return `<td class="num">${x.count || 0}명 · ${x.avg ?? "-"}</td>`; }).join("")}<td class="num">${(Math.max(...avgs) - Math.min(...avgs)).toFixed(1)}</td></tr>`; }).join("")}
    </tbody></table></div>
    ${Object.entries(byBan).map(([ban, list]) => `<details class="card"><summary><b>${Number(ban)}반 명단</b> (성적 포함 — 학생에게 보이지 말 것)</summary>
      <table class="tbl"><thead><tr><th>학번</th><th>이름</th><th>기숙사</th><th>합계</th><th>빈 점수</th></tr></thead><tbody>
      ${list.slice().sort((x, y) => y.total - x.total).map(s => `<tr><td>${esc(s.studentId)}</td><td>${esc(s.name)}</td><td>${esc(s.house)}</td><td class="num">${s.total}</td><td>${esc(s.missing || "")}</td></tr>`).join("")}</tbody></table></details>`).join("")}`;
}

/* ───────── 기숙사 포인트(제출 기준 최종) ───────── */
function renderPoints() {
  const v = $("tPoints");
  if (!T.rows) {
    v.innerHTML = `<div class="card"><h2 class="h2">기숙사 포인트 불러오기</h2><p class="hint">게임활동_로그의 «수능던전_» 제출과 기숙사 명단을 읽어 차시마다 순위 포인트(40·30·20·10)와 보너스(보스 처치·전원 참여·성장 각 +5)를 계산해. 평균의 분모는 명단 − 결석, 안 낸 학생은 0점.</p>
      <div class="row3">${tokenField()}<label class="field"><span>반</span><input id="banIn2" type="text" inputmode="numeric" maxlength="2" value="${esc(T.ban || "5")}"></label><span></span></div>
      <p id="pErr" class="err" style="color:var(--bad)"></p><button class="btn primary" type="button" id="pLoad" ${T.loading ? "disabled" : ""}>${T.loading ? "불러오는 중…" : "불러오기"}</button></div>`;
    $("pLoad").addEventListener("click", loadPoints);
    return;
  }
  const gb = "3" + String(T.ban).padStart(2, "0");
  const roster = T.roster.filter(r => r.studentId.slice(0, 3) === gb);
  const absentAll = store.get("sd2_absent") || {};
  let prevRate = null;
  const cum = {}; HOUSES.forEach(h => { cum[h.name] = 0; });
  const blocks = [];
  SESSIONS.filter(s => !s.mockOnly).forEach(s => {
    const game = CONFIG.GAME_PREFIX + "_" + s.gameId;
    const subs = {};
    T.rows.forEach(r => {
      if (r.gameName !== game || String(r.studentId || "").slice(0, 3) !== gb) return;
      let j; try { j = JSON.parse(r.choicesJson || "{}"); } catch (e) { return; }
      if (j.v !== 2) return;
      // 2026-11-25 자동 저장으로 한 학생이 여러 행 → 가장 늦은 행(시각이 같거나 없으면 뒤에 온 행)을 쓴다
      const t = Date.parse(r.timestamp) || 0, sid = String(r.studentId), old = subs[sid];
      if (old && t < old.t) return;
      subs[sid] = { t, pts: j.pts || 0, dmg: j.dmg || 0, heal: j.heal || 0, attackN: j.attackN || 0, attackOk: j.attackOk || 0 };
    });
    if (!Object.keys(subs).length) return;
    const key = gb + ":" + s.id;
    const absent = (absentAll[key] || "").split(/[,\s]+/).filter(Boolean).map(n => gb + n.padStart(2, "0"));
    const atk = stepsOf(s).filter(x => x.kind === "attack").length;
    // 성장 +5: 공통 ⓑ와 복습 차시는 한 줄로 이어 비교(복1은 ⓑ5와), 유연 L은 따로(2026-12-02)
    const chain = s.group === "common" || s.group === "review";
    const res = Logic.sessionHouses(roster, subs, absent, chain ? prevRate : null, atk);
    if (chain) { prevRate = {}; Object.values(res.houses).forEach(x => { prevRate[x.house] = x.tried ? x.rate : undefined; }); }
    Object.values(res.houses).forEach(x => { cum[x.house] = (cum[x.house] || 0) + x.total; });
    blocks.push({ s, res, key, absent: absentAll[key] || "", subs, absentIds: absent });
  });
  const cumRank = HOUSES.map(h => ({ h, p: cum[h.name] || 0 })).sort((a, b) => b.p - a.p);
  v.innerHTML = `<div class="card"><div class="q-meta"><span><b>${Number(T.ban)}반</b> · 명단 ${roster.length}명</span><span><button class="btn" type="button" id="pReload">새로고침</button> <button class="btn" type="button" id="pCopy">표 복사</button> <button class="btn" type="button" id="pBan">반 바꾸기</button></span></div>
    <h2 class="h2" style="margin-top:10px">누적 기숙사 포인트 (수능 던전)</h2>
    <ol class="rank">${cumRank.map(x => `<li style="--hcolor:${x.h.color}">${x.h.icon} ${esc(x.h.name)} <b>${x.p}</b></li>`).join("")}</ol>
    ${roster.length ? "" : `<p class="warn-box">기숙사 명단이 아직 없어서 평균의 분모(출석자 전원)를 못 세.</p>`}</div>
    ${blocks.map(b => `<div class="card"><h3 class="h2">${esc(b.s.title)} ${b.res.slain ? "· 🏆 보스 처치" : `· 보스 ${Math.max(0, b.res.totalDmg - (b.res.totalHeal || 0))}/${b.res.hp}${b.res.totalHeal ? ` (피해 ${b.res.totalDmg} − 반격 ${b.res.totalHeal})` : ""}`}</h3>
      <label class="field"><span>결석 번호(쉼표로, 이 기기에 저장)</span><input class="absIn" data-key="${esc(b.key)}" type="text" value="${esc(b.absent)}"></label>
      <table class="tbl"><thead><tr><th>기숙사</th><th>출석</th><th>제출</th><th>평균</th><th>순위</th><th>보스</th><th>전원</th><th>성장</th><th>합</th></tr></thead><tbody>
      ${HOUSES.map(h => { const x = b.res.houses[h.name]; if (!x) return ""; return `<tr><td>${h.icon} ${esc(h.name)}</td><td class="num">${x.n}</td><td class="num">${x.submitted}</td><td class="num">${x.avg ?? "-"}</td><td class="num">${x.rankPts}</td><td class="num">${x.bonus.boss}</td><td class="num">${x.bonus.full}</td><td class="num">${x.bonus.growth}</td><td class="num"><b>${x.total}</b></td></tr>`; }).join("")}
      </tbody></table></div>`).join("") || `<div class="card"><p>이 반의 2판 제출이 아직 없어.</p></div>`}
    ${membersHTML(roster, blocks)}
    ${worstHTML(gb)}`;
  if ($("mPts")) $("mPts").addEventListener("click", () => { T.ptsOpen = !T.ptsOpen; renderPoints(); });
  v.querySelectorAll(".absIn").forEach(inp => inp.addEventListener("change", () => { const all = store.get("sd2_absent") || {}; all[inp.dataset.key] = inp.value; store.set("sd2_absent", all); renderPoints(); }));
  $("pReload").addEventListener("click", () => { T.rows = null; loadPoints(); });
  $("pBan").addEventListener("click", () => { const b = prompt("반 번호", T.ban); if (b) { T.ban = b.trim(); renderPoints(); } });
  $("pCopy").addEventListener("click", () => {
    const lines = ["누적\t" + cumRank.map(x => x.h.name + " " + x.p).join("\t")];
    blocks.forEach(b => { lines.push(b.s.title); HOUSES.forEach(h => { const x = b.res.houses[h.name]; if (x) lines.push([h.name, x.n, x.submitted, x.avg, x.rankPts, x.bonus.boss, x.bonus.full, x.bonus.growth, x.total].join("\t")); }); });
    navigator.clipboard.writeText(lines.join("\n")).then(() => toast("복사했어")).catch(() => toast("복사가 안 됐어"));
  });
}
/* 기숙사별 모둠원 현황(2026-12-02 효니 «성적 안 보여주고 모둠별 현황이나 모둠원 점수 볼 수 있는 방법»)
 * 학기말 성적·상중하는 쓰지 않는다 — 던전 제출 점수(choicesJson.pts)만. 기본은 제출 ✓ / 안 냄 / 결석만 보여서 칠판에 떠도 되고,
 * «개인 점수 보기»를 눌러야 차시별 점수·합이 나온다(탭을 옮기면 다시 닫힌다). 이름은 번호순(점수순으로 줄 세우지 않음). */
function membersHTML(roster, blocks) {
  if (!roster.length || !blocks.length) return "";
  const open = !!T.ptsOpen;
  const cell = (b, sid) => {
    if (b.absentIds.includes(sid)) return `<span class="m-st abs">결석</span>`;
    const x = b.subs[sid];
    if (!x) return `<span class="m-st none">안 냄</span>`;
    return open ? `<span class="m-st ok">${x.pts}</span>` : `<span class="m-st ok">✓</span>`;
  };
  const head = blocks.map(b => `<th>${esc(b.s.title.split(" ")[0])}</th>`).join("");
  return `<div class="card ${open ? "teacher-only" : ""}"><div class="q-meta"><h3 class="h2">기숙사별 모둠원 현황</h3>
      <button class="btn ${open ? "primary" : "ghost"}" type="button" id="mPts" aria-pressed="${open}">${open ? "🙈 개인 점수 숨기기" : "👁 개인 점수 보기"}</button></div>
    <p class="hint">${open ? "교사 전용 — 개인 점수(던전 제출 점수)가 보여. 칠판에 띄우지 말 것." : "제출했으면 ✓, 안 냈으면 «안 냄»."}</p>
    <div class="roster-grid">${HOUSES.map(h => {
      const ms = roster.filter(r => r.house === h.name).sort((a, b) => a.studentId < b.studentId ? -1 : 1);
      return `<div class="roster-col m-col" style="--hcolor:${h.color}"><b>${h.icon} ${esc(h.name)} · ${ms.length}명</b>
        <table class="m-tbl"><thead><tr><th>이름</th>${head}${open ? "<th>합</th>" : ""}</tr></thead><tbody>
        ${ms.map(r => { const sid = String(r.studentId); const sum = blocks.reduce((t, b) => t + (b.subs[sid] && !b.absentIds.includes(sid) ? b.subs[sid].pts : 0), 0);
          return `<tr><td>${Number(sid.slice(3))} ${esc(r.name)}</td>${blocks.map(b => `<td>${cell(b, sid)}</td>`).join("")}${open ? `<td><b>${sum}</b></td>` : ""}</tr>`; }).join("")}
        </tbody></table></div>`; }).join("")}</div></div>`;
}
function worstHTML(gb) {
  const byQ = {}, last = {};
  T.rows.forEach(r => { // 2026-11-25 자동 저장 행이 겹치므로 학생·차시마다 가장 늦은 행만
    if (!String(r.gameName || "").startsWith(CONFIG.GAME_PREFIX + "_") || String(r.studentId || "").slice(0, 3) !== gb) return;
    const k = r.studentId + "|" + r.gameName, t = Date.parse(r.timestamp) || 0;
    if (!last[k] || t >= last[k].t) last[k] = { t, r };
  });
  Object.values(last).forEach(({ r }) => {
    let j; try { j = JSON.parse(r.choicesJson || "{}"); } catch (e) { return; }
    (j.answers || []).forEach(a => { if (!a.pick) return; byQ[a.id] = byQ[a.id] || { n: 0, ok: 0, sureBad: 0 }; byQ[a.id].n++; if (a.ok) byQ[a.id].ok++; else if (a.conf === "sure") byQ[a.id].sureBad++; });
  });
  const worst = Object.entries(byQ).filter(([, x]) => x.n >= 2).map(([id, x]) => ({ id, ...x, rate: x.ok / x.n })).sort((a, b) => a.rate - b.rate).slice(0, 8);
  if (!worst.length) return "";
  return `<div class="card"><h3 class="h2">많이 틀린 문항 (다음 차시 도입에서 한 문제)</h3><table class="tbl"><thead><tr><th>문항</th><th>정답률</th><th>확신 오답</th></tr></thead><tbody>
    ${worst.map(w => { const q = qById(w.id); return q ? `<tr><td><b>${esc(q.q)}</b><br><span class="src">${esc(q.id)} · ${esc(q.src)}</span></td><td class="num">${Math.round(w.rate * 100)}% (${w.ok}/${w.n})</td><td class="num">${w.sureBad}</td></tr>` : ""; }).join("")}</tbody></table></div>`;
}
async function loadPoints() {
  readToken();
  if ($("banIn2")) T.ban = $("banIn2").value.trim() || T.ban || "5";
  if (!T.token) { $("pErr").textContent = "토큰을 넣어 줘."; return; }
  T.loading = true; renderPoints();
  try {
    const [rows, roster] = await Promise.all([tGet({ mode: "teacher", token: T.token }), tGet({ mode: "houseRoster", token: T.token, grade: "3" })]);
    if (!rows.rows) throw new Error(rows.message || "토큰이 틀렸거나 읽기 실패");
    T.rows = rows.rows.filter(r => String(r.gameName || "").startsWith(CONFIG.GAME_PREFIX + "_"));
    T.roster = roster.result === "success" ? roster.list : [];
  } catch (e) { T.rows = null; T.loading = false; renderPoints(); $("pErr").textContent = e.message; return; }
  T.loading = false; renderPoints();
}

/* ───────── 문제 은행 ───────── */
function renderBank() {
  const v = $("tBank");
  const used = new Set();
  BUNDLES.forEach(b => [b.demo, ...b.attacks].forEach(id => used.add(id)));
  Object.values(REVIEW).forEach(r => [r.demo, ...r.attacks].forEach(id => used.add(id)));
  const row = (q, role) => `<tr><td>${q.id}</td><td>${esc(role)}</td><td>${esc(q.type)}</td><td>${esc(q.q)}</td><td>${CIRCLE[q.ans - 1]} ${esc(q.ch[q.ans - 1])}</td><td>${esc(q.src)}</td></tr>`;
  v.innerHTML = `<p class="hint" style="color:var(--paper)">정답 포함 — 학생에게 보이지 말 것.</p>` + LAYERS.map(L => {
    const bs = BUNDLES.filter(b => b.layer === L.id);
    const rest = QUESTIONS.filter(q => q.layer === L.id && !q.mock && !used.has(q.id));
    return `<div class="card layer-${L.id}"><h2 class="h2">${esc(L.name)}</h2>
      ${bs.map(b => { const r = REVIEW[b.id]; return `<h3 class="bank-b">${esc(b.title)} ${b.core ? "<span class='tag'>통합 차시에도</span>" : ""}</h3><p class="src">단서: ${b.clues.map(esc).join(" · ")}</p>
        <table class="tbl"><tbody>${row(qById(b.demo), "시범")}${b.attacks.map((id, i) => row(qById(id), "공격" + (i + 1))).join("")}</tbody></table>` +
        (r ? `<p class="src">복습 차시 단서: ${r.clues.map(esc).join(" · ")}</p><table class="tbl"><tbody>${row(qById(r.demo), "복습 시범")}${r.attacks.map((id, i) => row(qById(id), "복습 공격" + (i + 1))).join("")}</tbody></table>` : ""); }).join("")}
      ${rest.length ? `<h3 class="bank-b">묶음 밖(예비)</h3><table class="tbl"><tbody>${rest.map(q => row(q, "예비")).join("")}</tbody></table>` : ""}</div>`;
  }).join("") + (() => {
    // 모의고사에 실제로 나오는 문항을 먼저(15문항·20문항 표시), 안 나오는 것은 «모의 예비»로 뒤에
    const in15 = new Set(mockQuestions(15)), in20 = mockQuestions(20), s20 = new Set(in20);
    const role = q => (in15.has(q.id) ? "모의 15·20" : s20.has(q.id) ? "모의 20" : "모의 예비") + (q.fresh ? " 🔥" : "");
    const used = in20.map(qById), spare = QUESTIONS.filter(q => q.mock && !s20.has(q.id));
    return `<div class="card layer-M"><h2 class="h2">통합 모의고사</h2><p class="hint">올해 수능(🔥)과 예전 기출 반반. 15문항 = 올해 8 + 예전 7, 20문항 = 올해 10 + 예전 10.</p><table class="tbl"><tbody>${used.concat(spare).map(q => row(q, role(q))).join("")}</tbody></table></div>`;
  })();
}

/* ───────── 시작 ───────── */
function init() {
  const u = new URLSearchParams(location.search);
  S.preview = u.get("preview") === "1";
  S.teacher = u.get("teacher") === "1";
  $("previewBar").hidden = !S.preview;
  if (S.teacher) { renderTeacher(); return; }
  const sid = u.get("sid") || (S.preview ? "30599" : ""), name = u.get("name") || (S.preview ? "미리보기" : "");
  if (sid) $("sid").value = sid;
  if (name) $("sname").value = name;
  if (parseSid(u.get("sid") || "") && (u.get("name") || "").trim()) {
    $("whoCard").hidden = true; $("whoLine").hidden = false;
    $("whoName").textContent = u.get("sid") + " " + u.get("name").trim();
    $("whoEdit").addEventListener("click", () => { $("whoCard").hidden = false; $("whoLine").hidden = true; $("sid").focus(); });
  }
  const s = u.get("s");
  if (s && sessionById(s)) { S.session = sessionById(s); $("sessionCard").hidden = true; }
  renderGate();
  $("startBtn").addEventListener("click", startApp);
  Glossary.start({ terms: GLOSSARY, unique: true, except: GLOSS_EXCEPT, skip: [".eyebrow", ".title", ".hud", ".pick", ".house", ".choice", ".conf", ".tabs", ".toast", ".tbl", ".src", ".q-meta", ".key-card", ".house-reveal"] }); // 어려운 낱말 풀이. 선택지 안은 누르기와 겹쳐 밑줄을 긋지 않는다
}
init();
