/* 수능 던전 2판 — 점수·기숙사 포인트 계산 (DOM 없음, node 테스트: node --test tests/logic.test.mjs)
 * 규칙은 클로드작업\산출물\수업평가\수능던전_작업중\재설계안_2026-11-03.md 2절과 같다. 바꾸면 그 문서와 docs/교사용-안내.md도 같이. */
const Logic = (() => {
  // 자신감 베팅: 확신 +3/−1, 아마도 +2/0, 모르겠다 +1/0. 시범 문제는 고르기만 하면 +1(맞고 틀림 상관없음)
  const BET = { sure: { ok: 3, bad: -1 }, maybe: { ok: 2, bad: 0 }, guess: { ok: 1, bad: 0 } };
  const DEMO_PTS = 1, NOTE_PTS = 1, NOTE_MIN = 10;
  const RANK_PTS = [40, 30, 20, 10];
  const BONUS = { boss: 5, full: 5, growth: 5 };

  // 차시 → 단계 목록 [{kind:'demo'|'attack', qid, bundle, layer}]
  function steps(bundles) {
    const out = [];
    bundles.forEach(b => {
      out.push({ kind: "demo", qid: b.demo, bundle: b.id, layer: b.layer });
      b.attacks.forEach(q => out.push({ kind: "attack", qid: q, bundle: b.id, layer: b.layer }));
    });
    return out;
  }

  // 답 하나의 점수. a = {kind, pick, conf, ok}. 안 푼 문제(pick 없음)는 0
  function answerPts(a) {
    if (!a || !a.pick) return 0;
    if (a.kind === "demo") return DEMO_PTS;
    const bet = BET[a.conf] || BET.guess;
    return a.ok ? bet.ok : bet.bad;
  }
  // 보스에게 준 피해: 공격 문제 정답 1, 확신 정답 2
  function damage(a) {
    if (!a || a.kind !== "attack" || !a.ok) return 0;
    return a.conf === "sure" ? 2 : 1;
  }
  // 보스 반격(2026-12-02 효니 «보스가 너무 약해»): 공격 문제를 «확신»으로 틀리면 보스 HP가 1 회복된다. 개인 점수(−1)와 따로
  function heal(a) {
    return a && a.kind === "attack" && a.pick && !a.ok && a.conf === "sure" ? 1 : 0;
  }
  // 개인 점수 = 답 점수 합 + «왜 틀렸나» 한 줄(10자 이상) 하나에 +1(틀린 공격 문제 수까지). 0 아래로는 안 내려간다
  function personal(answers, notes) {
    const list = answers || [];
    const wrongIds = list.filter(a => a.kind === "attack" && a.pick && !a.ok).map(a => a.id);
    const noteN = (notes || []).filter(n => wrongIds.indexOf(n.id) >= 0 && String(n.text || "").trim().length >= NOTE_MIN).length;
    const raw = list.reduce((s, a) => s + answerPts(a), 0) + noteN * NOTE_PTS;
    const attacks = list.filter(a => a.kind === "attack");
    return {
      pts: Math.max(0, raw), noteN,
      dmg: list.reduce((s, a) => s + damage(a), 0), heal: list.reduce((s, a) => s + heal(a), 0),
      attackN: attacks.length, attackOk: attacks.filter(a => a.ok).length
    };
  }
  // 보스 HP = 공격 문항 수 × 참여 인원 × BOSS_RATE(올림, 최소 1). 수업 중엔 첫 공격 문제 공개 때 낸 인원, 결산은 결과를 낸 인원.
  // 2026-12-02 0.7 → 0.9 + 확신 오답 반격(0.7일 땐 절반만 맞혀도 쓰러졌다). 같은 날 5반 수업 뒤 0.8(효니 «HP 배수는 고치는 건 좋아»):
  // 확신 반쯤이면 반이 공격 문제를 65%쯤 맞혀야 쓰러진다(0.9는 70%, 7반은 답을 주고받아 넘겼고 5반은 못 넘었다).
  const BOSS_RATE = 0.8;
  function bossHp(attackCount, present) {
    return Math.max(1, Math.ceil(attackCount * Math.max(1, present) * BOSS_RATE));
  }
  /* 문제를 차례로 공개할 때 남은 HP. hits [{total, heal}] 공개 순서. 공격 → (안 쓰러졌으면) 반격 회복, 최대 HP 위로는 안 오른다.
   * 한 번 쓰러지면 0에 머문다. 돌려주는 값: 각 문제 뒤 [{before, mid, after}] (mid = 공격 직후, after = 반격 뒤) */
  function hpTrack(hp, hits) {
    let left = hp;
    return hits.map(h => {
      const before = left;
      const mid = Math.max(0, left - (h.total || 0));
      left = mid === 0 ? 0 : Math.min(hp, mid + (h.heal || 0));
      return { before, mid, after: left };
    });
  }

  /* 순위 포인트: values {house: 평균}. 같은 값이면 같은 순위·같은 포인트, 다음 순위는 건너뛴다(40·40·20·10).
   * 값이 null인 기숙사(그 반에 없음)는 순위에서 뺀다. */
  function rankPoints(values) {
    const hs = Object.keys(values).filter(h => values[h] != null);
    const out = {};
    hs.forEach(h => {
      const better = hs.filter(x => values[x] > values[h] + 1e-9).length;
      out[h] = RANK_PTS[better] != null ? RANK_PTS[better] : 0;
    });
    return out;
  }

  /* 한 반·한 차시의 기숙사 결산.
   * roster [{studentId, house}] (확정 명단), subs {studentId: {pts, dmg, attackN, attackOk}} (그 차시 제출, 같은 학생 여러 번이면 마지막),
   * absent [studentId] (결석), prevRate {house: 지난 ⓑ 차시 정답률 0~1 | undefined}, attackCount(그 차시 공격 문항 수).
   * 분모는 명단 − 결석(출석자 전원). 미제출은 0점으로 들어간다. */
  function sessionHouses(roster, subs, absent, prevRate, attackCount) {
    const ab = new Set(absent || []);
    const by = {};
    roster.forEach(r => {
      const h = r.house; if (!h) return;
      by[h] = by[h] || { house: h, n: 0, submitted: 0, sum: 0, ok: 0, tried: 0, dmg: 0, heal: 0 };
      if (ab.has(r.studentId)) return;
      const s = subs[r.studentId];
      by[h].n++;
      if (s) { by[h].submitted++; by[h].sum += s.pts || 0; by[h].ok += s.attackOk || 0; by[h].tried += s.attackN || 0; by[h].dmg += s.dmg || 0; by[h].heal += s.heal || 0; }
    });
    const avg = {};
    Object.values(by).forEach(x => { x.avg = x.n ? Math.round(x.sum / x.n * 10) / 10 : null; x.rate = x.tried ? x.ok / x.tried : 0; avg[x.house] = x.n ? x.sum / x.n : null; }); // 순위는 반올림 전 값으로
    const rank = rankPoints(avg);
    // 보스 HP의 인원 = 그 차시에 결과를 낸 학생(교사 수업 화면이 «분포를 낸 학생»으로 어림하는 것과 같은 기준)
    const present = Object.values(by).reduce((s, x) => s + x.submitted, 0);
    // 결산은 문제 순서를 모르니 «피해 합 − 반격 회복 합»으로 본다(수업 중 칠판은 순서대로 hpTrack). 12-02 전 행은 heal이 없어 0
    const totalDmg = Object.values(by).reduce((s, x) => s + x.dmg, 0);
    const totalHeal = Object.values(by).reduce((s, x) => s + x.heal, 0);
    const slain = present > 0 && attackCount > 0 && totalDmg - totalHeal >= bossHp(attackCount, present);
    Object.values(by).forEach(x => {
      x.rankPts = rank[x.house] || 0;
      x.bonus = { boss: slain ? BONUS.boss : 0, full: x.n > 0 && x.submitted === x.n ? BONUS.full : 0,
        growth: prevRate && prevRate[x.house] != null && x.tried && x.rate - prevRate[x.house] >= 0.1 ? BONUS.growth : 0 };
      x.total = x.rankPts + x.bonus.boss + x.bonus.full + x.bonus.growth;
    });
    return { houses: by, slain, totalDmg, totalHeal, hp: bossHp(attackCount, present), present };
  }

  /* 보기 순서 섞기(2026-12-02, 출처: 효니 말 «7반 애들은 서로 컨닝(답 주고받기)해서 금방 죽이던데», «보기 섞기는 안 그래도 필요»).
   * 학생이 풀 때만 섞는다(공격 문제·모의고사). 저장·분포·채점은 원래 번호 그대로, 정답 공개 뒤 결과 화면은 원래 순서(칠판과 같음).
   * seed(학번:문항)로 정해져 새로고침해도 같다. 보기가 전부 «(가)» 같은 구간 이름이면 순서 자체가 뜻이라 섞지 않는다.
   * 돌려주는 값: 화면 i번째 칸에 둘 원래 보기 번호(0부터) 배열 */
  function choiceOrder(seed, ch) {
    const n = (ch || []).length, order = Array.from({ length: n }, (_, i) => i);
    if (n < 2 || ch.every(c => /^\([가-하]\)$/.test(String(c).trim()))) return order;
    let h = 2166136261; // FNV-1a → mulberry32
    for (const c of String(seed)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); }
    const rnd = () => { h = (h + 0x6D2B79F5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    return order;
  }
  return { BET, DEMO_PTS, NOTE_MIN, RANK_PTS, BONUS, BOSS_RATE, choiceOrder, steps, answerPts, damage, heal, personal, bossHp, hpTrack, rankPoints, sessionHouses };
})();
if (typeof module !== "undefined") module.exports = Logic;
