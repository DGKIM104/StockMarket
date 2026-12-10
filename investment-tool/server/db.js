// 지표 시계열 저장소 — Node 내장 SQLite(node:sqlite). 네이티브 빌드가 필요 없다.
//
// data/market.db 는 언제든 다시 받아 만들 수 있으므로 git에 넣지 않는다.
//   series : 지표별 수집 상태(마지막 날짜·개수·오류)
//   points : (지표, 날짜) → 값. 같은 날짜를 다시 받으면 덮어쓴다(출처의 사후 수정 반영).
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DB_PATH = join(ROOT, "data", "market.db");

let db = null;

export function openDb() {
  if (db) return db;
  mkdirSync(dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  // WAL: 개발서버가 읽는 동안 npm run fetch가 써도 서로 막지 않는다.
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS series (
      id           TEXT PRIMARY KEY,
      first_date   TEXT,
      last_date    TEXT,
      count        INTEGER NOT NULL DEFAULT 0,
      last_fetched TEXT,
      error        TEXT,
      origin       TEXT  -- "출처|코드|시작일". 바뀌면 옛 값을 지우고 처음부터 다시 받는다
    );
    CREATE TABLE IF NOT EXISTS points (
      series_id TEXT NOT NULL,
      date      TEXT NOT NULL,
      value     REAL NOT NULL,
      PRIMARY KEY (series_id, date)
    ) WITHOUT ROWID;
  `);
  // 이 열이 생기기 전에 만든 DB 보정
  const cols = db.prepare("PRAGMA table_info(series)").all().map((c) => c.name);
  if (!cols.includes("origin")) db.exec("ALTER TABLE series ADD COLUMN origin TEXT");
  return db;
}

export function getOrigin(seriesId) {
  return openDb().prepare("SELECT origin FROM series WHERE id = ?").get(seriesId)?.origin ?? null;
}

/** 출처가 바뀐 지표: 점을 모두 지우고 새 출처 표시만 남긴다. */
export function resetSeries(seriesId, origin) {
  const d = openDb();
  d.prepare("DELETE FROM points WHERE series_id = ?").run(seriesId);
  d.prepare(
    "INSERT INTO series(id, count, origin) VALUES (?, 0, ?) " +
    "ON CONFLICT(id) DO UPDATE SET first_date = NULL, last_date = NULL, count = 0, error = NULL, origin = excluded.origin",
  ).run(seriesId, origin);
}

/** 받은 점들을 덮어쓰기 저장하고 series 요약을 다시 계산한다. */
export function savePoints(seriesId, points) {
  const d = openDb();
  const upsert = d.prepare(
    "INSERT INTO points(series_id, date, value) VALUES (?, ?, ?) " +
    "ON CONFLICT(series_id, date) DO UPDATE SET value = excluded.value",
  );
  d.exec("BEGIN");
  try {
    for (const p of points) upsert.run(seriesId, p.date, p.value);
    d.exec("COMMIT");
  } catch (err) {
    d.exec("ROLLBACK");
    throw err;
  }
  const s = d.prepare(
    "SELECT MIN(date) AS first, MAX(date) AS last, COUNT(*) AS n FROM points WHERE series_id = ?",
  ).get(seriesId);
  d.prepare(
    "INSERT INTO series(id, first_date, last_date, count, last_fetched, error) VALUES (?, ?, ?, ?, ?, NULL) " +
    "ON CONFLICT(id) DO UPDATE SET first_date = excluded.first_date, last_date = excluded.last_date, " +
    "count = excluded.count, last_fetched = excluded.last_fetched, error = NULL",
  ).run(seriesId, s.first, s.last, s.n, new Date().toISOString());
}

export function saveError(seriesId, message) {
  openDb().prepare(
    "INSERT INTO series(id, last_fetched, error) VALUES (?, ?, ?) " +
    "ON CONFLICT(id) DO UPDATE SET last_fetched = excluded.last_fetched, error = excluded.error",
  ).run(seriesId, new Date().toISOString(), message);
}

export function getStatus() {
  return openDb().prepare("SELECT * FROM series").all();
}

export function getLastDate(seriesId) {
  return openDb().prepare("SELECT last_date FROM series WHERE id = ?").get(seriesId)?.last_date ?? null;
}

/** 지표별 [[날짜, 값], ...] — 화면으로 보낼 때 객체보다 가볍다. */
export function getPoints(seriesId) {
  return openDb()
    .prepare("SELECT date, value FROM points WHERE series_id = ? ORDER BY date")
    .all(seriesId)
    .map((r) => [r.date, r.value]);
}

/** 종목 삭제 등으로 지표 하나를 DB에서 완전히 지운다. */
export function deleteSeries(seriesId) {
  const d = openDb();
  d.prepare("DELETE FROM points WHERE series_id = ?").run(seriesId);
  d.prepare("DELETE FROM series WHERE id = ?").run(seriesId);
}
