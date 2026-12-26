# 점심 식당 투표 (Lunch Voting)

팀 점심 식당을 투표로 정하는 웹앱. Node.js(ESM) + Express + **libSQL/Turso**.
로컬에서는 파일 기반 SQLite(`file:local.db`)로, 배포는 **Vercel 서버리스 + Turso**로 동작한다.

## 스택

- Node.js (ESM), Express
- 영속성: `@libsql/client` (로컬 `file:` / 원격 Turso 동일 API)
- 테스트: `node:test` (`node --test`)
- 배포: Vercel (`api/index.js` 서버리스 함수 + Vercel Cron)

## 로컬 개발

```bash
npm install
npm start          # http://localhost:3000, DB는 file:local.db 자동 생성/시드
npm test           # node --test
```

환경변수 없이 실행하면 `src/db.js`가 `file:local.db`로 폴백한다. `.env.example` 참고.

## 환경변수

| 변수 | 필수 | 설명 |
|------|------|------|
| `TURSO_DATABASE_URL` | 배포시 | Turso DB URL (`libsql://...`). 없으면 로컬 `file:local.db` |
| `TURSO_AUTH_TOKEN` | 배포시 | Turso 인증 토큰. `file:`/`:memory:`에는 불필요 |
| `CLOSE_TIME` | 아니오 | 자동 마감 시각 `HH:MM` (기본 `11:30`) |
| `CRON_SECRET` | 배포시 | `GET /api/cron/close` 보호용 시크릿 |

## 운영 시간

배포 환경에서는 **평일 10:30~12:30(KST)**에만 API가 열린다. 그 외에는 503과 안내 문구를 반환한다(`/api/cron/close` 제외, 공휴일도 닫힘: `src/server.js`의 `HOLIDAYS`는 2027년까지만 있으므로 해가 바뀌면 추가). 로컬(`npm start`)은 제한 없음.

## 자동 마감 (auto-close)

- **로컬**: `src/index.js`가 시작 시 1회 + 1분마다 `runAutoClose`를 돈다.
- **서버리스**: 상시 프로세스가 없으므로 **Vercel Cron**이 매일 `GET /api/cron/close`를 호출한다.
  - `vercel.json`: `"schedule": "30 2 * * *"` = **02:30 UTC = 11:30 KST**.
  - 이 엔드포인트는 `CRON_SECRET`으로 보호된다(헤더 `Authorization: Bearer <secret>` 또는 `?secret=<secret>`). Vercel Cron은 자동으로 Bearer 헤더를 붙여 호출한다.

## 배포 (Turso + Vercel)

### 1. Turso DB 생성

```bash
# Turso CLI 설치 후 로그인: https://docs.turso.tech
turso db create lunch-voting
turso db show lunch-voting --url          # → TURSO_DATABASE_URL
turso db tokens create lunch-voting       # → TURSO_AUTH_TOKEN
```

스키마/시드는 앱이 부팅 시(`initDb`) 멱등하게 생성하므로 수동 마이그레이션은 없다.

### 2. Vercel 환경변수 등록

Vercel 대시보드 → Project → Settings → Environment Variables 에 다음을 추가:

- `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `CLOSE_TIME`(선택), `CRON_SECRET`

또는 CLI로:

```bash
vercel env add TURSO_DATABASE_URL
vercel env add TURSO_AUTH_TOKEN
vercel env add CRON_SECRET
```

### 3. 배포

```bash
vercel            # preview 배포
vercel --prod     # production 배포 (Cron은 production에서 동작)
```

- `vercel.json`의 `rewrites`가 정적 파일(`public/`)을 제외한 모든 경로를 `api/index.js`로 보낸다.
- `crons`는 production 배포에서 활성화된다.

## API

| 메서드 | 경로 | 설명 |
|--------|------|------|
| GET | `/api/members` | 멤버 목록 |
| GET | `/api/restaurants` | 활성 식당 목록 |
| POST | `/api/restaurants` | 식당 추가 |
| PATCH | `/api/restaurants/:id` | 식당 숨김/표시 (`{active}`) |
| GET | `/api/rounds/current` | 진행 중 라운드 + 집계/불참/1위 |
| POST | `/api/rounds` | 새 라운드 시작 (열린 라운드 있으면 409) |
| POST | `/api/rounds/:id/vote` | 투표(재투표 시 대체), 불참은 `{attending:false}` |
| GET | `/api/rounds` | 마감된 라운드 히스토리 + 평점 |
| GET | `/api/restaurants/:id/history` | 식당별 방문/평점/코멘트 |
| POST | `/api/rounds/:id/ratings` | 마감된 라운드 평가(1~5) |
| GET | `/api/cron/close` | 자동 마감 트리거 (Cron/시크릿 보호) |
```
