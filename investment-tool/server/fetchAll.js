// 지표 전체(또는 일부)를 출처에서 받아 DB에 넣는다. 화면 버튼과 npm run fetch가 같이 쓴다.
//
// 증분 갱신: DB에 마지막 날짜가 있으면 그 날짜에서 조금 앞(OVERLAP_DAYS)부터 다시 받는다.
// 월간 통계는 발표 후 수정되는 일이 잦아, 겹쳐 받아 덮어쓰면 수정치가 자동 반영된다.
import { readFileSync, existsSync } from "node:fs";
import { parseEnv } from "node:util";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { savePoints, saveError, getLastDate, getOrigin, resetSeries } from "./db.js";
import { ADAPTERS, MissingKey } from "./fetch/sources.js";
import { loadStocks, toIndicator } from "./stocks.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const START_DATE = "1996-01-01"; // 30년
const OVERLAP_DAYS = 120;

/** .env.local을 매번 다시 읽는다 — 키를 넣고 개발서버를 재시작하지 않아도 된다. */
export function loadEnv() {
  const p = join(ROOT, ".env.local");
  const fileEnv = existsSync(p) ? parseEnv(readFileSync(p, "utf8")) : {};
  return { ...fileEnv, ...pick(process.env, ["FRED_API_KEY", "ECOS_API_KEY"]) };
}
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k]).map((k) => [k, o[k]]));

/** 지표 + 등록 종목(지표와 같은 모양으로) */
export function loadIndicators() {
  const indicators = JSON.parse(readFileSync(join(ROOT, "src", "indicators.json"), "utf8")).indicators;
  return [...indicators, ...loadStocks().map(toIndicator)];
}

// 전년비(yoy) 지표는 첫해를 계산하려면 1년 앞 값이 필요하다.
const startFor = (ind) =>
  ind.transform === "yoy" ? `${Number(START_DATE.slice(0, 4)) - 1}${START_DATE.slice(4)}` : START_DATE;

function fromDateFor(ind) {
  const start = startFor(ind);
  const origin = `${ind.source}|${ind.code}|${start}`;
  if (getOrigin(ind.id) !== origin) resetSeries(ind.id, origin); // 출처·코드·시작일이 바뀌면 처음부터
  const last = getLastDate(ind.id);
  if (!last) return start;
  const d = new Date(last);
  d.setDate(d.getDate() - OVERLAP_DAYS);
  const iso = d.toISOString().slice(0, 10);
  return iso < start ? start : iso;
}

/**
 * @param {{ ids?: string[], onProgress?: (e) => void }} opts
 * onProgress 이벤트: { id, label, status: "start"|"ok"|"skip"|"error", count?, message? }
 */
export async function fetchAll({ ids, onProgress = () => {} } = {}) {
  const env = loadEnv();
  const list = loadIndicators().filter((i) => !ids || ids.includes(i.id));
  const summary = { ok: 0, skip: 0, error: 0 };
  for (const ind of list) {
    const base = { id: ind.id, label: ind.label };
    const adapter = ADAPTERS[ind.source];
    if (!adapter) {
      summary.skip++;
      onProgress({ ...base, status: "skip", message: ind.note ?? `수동 출처(${ind.source})` });
      continue;
    }
    onProgress({ ...base, status: "start" });
    try {
      const pts = await adapter(ind, fromDateFor(ind), env);
      savePoints(ind.id, pts);
      summary.ok++;
      onProgress({ ...base, status: "ok", count: pts.length });
    } catch (err) {
      if (err instanceof MissingKey) {
        summary.skip++;
        onProgress({ ...base, status: "skip", message: err.message });
      } else {
        summary.error++;
        saveError(ind.id, String(err.message ?? err));
        onProgress({ ...base, status: "error", message: String(err.message ?? err) });
      }
    }
  }
  return summary;
}
