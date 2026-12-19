---
name: verify
description: 수능 던전(suneung-dungeon)을 바꾼 뒤 커밋·PR 전에 «실제로 돌려 보는» 검증. 시험 → 학생 입구·입장 화면 여섯 크기 → 교사 화면 → PR 본문에 검증 도장. "검증해줘", "verify", "확인하고 PR", 앱 코드나 문항(questions.js·plan.js·data.js)을 고친 뒤 커밋 전에 쓴다.
---

# 수능 던전 verify (2026-12-19)

본보기는 책장 레포의 verify. 학생이 수업에서 쓰는 앱이다. 고치는 곳은 늘 worktree. `<wt>`는 그 경로, `<out>`은 스크래치 폴더.

## 1. 시험 (늘, 1초)
```
node --test tests/logic.test.mjs
```
열쇠 글자 겹침, 차시 순서, 채점, `gameId` 모양을 본다. 시험을 건너뛰거나 지워서 통과시키지 않는다.

## 2. 학생 화면 여섯 크기 (늘)
효니 PC에만 있는 도구라 다른 곳에서는 못 돌린다. 못 돌렸으면 도장에 그렇게 적는다.
```
node "%USERPROFILE%\.claude\skills\webapp-connect-check\tools\six.mjs" <wt> <out> "--q=?preview=1"
```
- 끝 코드 0 = 가로 넘침·null 글자·JS 오류 없음. 바꾼 화면이 찍힌 그림은 직접 연다.
- `?preview=1`은 저장하지 않는다. **`?preview=1` 없이 학생 화면을 끝까지 풀지 않는다**(진짜 기록이 남는다).
- 입장한 뒤까지 보려면 학번 칸 `#sid`에 시험용 번호, 이름 칸 `#sname`에 «시험»을 넣고 `#sessionPick button` → `#startBtn`을 누른다(six에서는 `js=`와 `click=` 단계). 첫 던전은 «기숙사 배정» 질문이 뜨면 들어간 것이다.

## 3. 교사 화면 (교사 쪽을 바꿨으면)
```
node "%USERPROFILE%\.claude\skills\webapp-connect-check\tools\six.mjs" <wt> <out> "--q=?teacher=1" --name=은행 "click=[data-tab=bank]" wait=800
```
- «문제 은행» 표는 폰 폭에서 문항마다 세로로 쌓인다(`style.css`의 `#tBank .tbl`). 칸을 더하거나 빼면 폰 그림도 본다.
- 칠판 전투 장면은 교사 토큰 없이 `tests/battle-demo.html`을 로컬 서버로 열어 본다.

## 4. 눌러 볼 흐름 (그 화면과 닿으면)
내장 브라우저에서 `?preview=1`로 연다. 던전 한 층을 끝까지, 모의고사는 «다음 ▶»으로 끝 문항까지 간다. 2026-12-06에 시험은 모두 통과하는데 모의고사 1번에서 못 넘어가던 고장이 있었다.

## 5. 배포 앞
js·css를 바꿨으면 `index.html`의 그 파일 `?v=`를 올렸는지 본다.

## 6. 검증 도장 (PR 본문 맨 아래, 늘)
```
검증: 시험 N/N · 화면 six 6크기(입구·입장) 넘침 0·오류 0 · 흐름 … · 못 한 것: 교사 토큰 화면, 실제 제출
```
아무것도 안 했으면 `검증: 없음(이유)`.

## 돌려 본 메모
- 2026-12-19 (CHAN, 앱 코드 안 바뀜): 시험 15/15 · 입구·입장 여섯 크기 끝 코드 0 · 교사 «문제 은행»은 태블릿·PC 넘침 0, 폰 375에서 77px 넘침(같은 날 고침). 4절 흐름은 바뀐 곳이 없어 건너뜀.
