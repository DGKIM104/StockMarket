// 출처별 어댑터. 모두 같은 모양:  fetchX(indicator, fromDate "YYYY-MM-DD", env) → [{ date, value }]
// 출처를 바꾸고 싶으면(예: Yahoo → 유료 EODHD) 어댑터 하나만 추가하고 indicators.json의 source만 바꾸면 된다.

const UA = { "User-Agent": "Mozilla/5.0 (investment-tool)" };
const today = () => new Date().toISOString().slice(0, 10);
const ymd = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`; // 20240105 → 2024-01-05

async function getJson(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url.replace(/api_key=[^&]+/, "api_key=***")}`);
  return res.json();
}

// ── FRED (St. Louis Fed) — API 키 필요 ──
export async function fetchFred(ind, from, env) {
  if (!env.FRED_API_KEY) throw new MissingKey("FRED_API_KEY");
  const url =
    "https://api.stlouisfed.org/fred/series/observations" +
    `?series_id=${encodeURIComponent(ind.code)}&api_key=${env.FRED_API_KEY}` +
    `&file_type=json&observation_start=${from}`;
  const j = await getJson(url);
  return j.observations
    .filter((o) => o.value !== "." && o.value !== "")
    .map((o) => ({ date: o.date, value: Number(o.value) }));
}

// ── 한국은행 ECOS — 인증키 필요. code = "통계표/주기/항목1[/항목2...]" ──
export async function fetchEcos(ind, from, env) {
  if (!env.ECOS_API_KEY) throw new MissingKey("ECOS_API_KEY");
  const [stat, cycle, ...items] = ind.code.split("/");
  const fmt = (d) => (cycle === "D" ? d.replaceAll("-", "") : d.slice(0, 7).replace("-", ""));
  const start = fmt(from), end = fmt(today());
  const PAGE = env.ECOS_API_KEY === "sample" ? 10 : 10000; // sample 키는 호출당 10건 제한(시험용)
  const out = [];
  for (let i = 1; ; i += PAGE) {
    const url =
      `https://ecos.bok.or.kr/api/StatisticSearch/${env.ECOS_API_KEY}/json/kr/${i}/${i + PAGE - 1}` +
      `/${stat}/${cycle}/${start}/${end}/${items.join("/")}`;
    const j = await getJson(url);
    if (j.RESULT) {
      if (j.RESULT.CODE === "INFO-200") break; // 해당 데이터 없음 = 새 자료 없음
      throw new Error(`ECOS ${j.RESULT.CODE} ${j.RESULT.MESSAGE}`);
    }
    const body = j.StatisticSearch;
    for (const r of body.row) {
      if (r.DATA_VALUE === null || r.DATA_VALUE === "") continue;
      const t = r.TIME;
      const date = t.length === 8 ? ymd(t) : `${t.slice(0, 4)}-${t.slice(4, 6)}-01`;
      out.push({ date, value: Number(r.DATA_VALUE) });
    }
    if (i + PAGE - 1 >= body.list_total_count) break;
  }
  return out;
}

// ── 일본은행 BOJ 시계열 API (2026-02 개시) — 키 불필요. code = "DB/시리즈코드" ──
export async function fetchBoj(ind, from) {
  const [db, code] = ind.code.split("/");
  const start = from.slice(0, 7).replace("-", "");
  const end = today().slice(0, 7).replace("-", "");
  const out = [];
  let pos = "";
  for (;;) {
    const url =
      "https://www.stat-search.boj.or.jp/api/v1/getDataCode?format=json&lang=en" +
      `&db=${db}&code=${encodeURIComponent(code)}&startDate=${start}&endDate=${end}` +
      (pos ? `&startPosition=${pos}` : "");
    const j = await getJson(url);
    if (j.STATUS !== 200) throw new Error(`BOJ ${j.MESSAGEID} ${j.MESSAGE}`);
    for (const s of j.RESULTSET ?? []) {
      const { SURVEY_DATES: ds, VALUES: vs } = s.VALUES;
      ds.forEach((d, k) => {
        if (vs[k] === null) return; // 휴일 등
        const t = String(d);
        out.push({ date: t.length === 8 ? ymd(t) : `${t.slice(0, 4)}-${t.slice(4, 6)}-01`, value: vs[k] });
      });
    }
    if (!j.NEXTPOSITION) break;
    pos = j.NEXTPOSITION;
  }
  return out;
}

// ── 일본 재무성 국채금리 CSV — 키 불필요. code = 열 이름("10年") ──
// 날짜가 일본 연호(S49.9.24 / H8.1.4 / R8.11.30)로 적혀 있어 서기로 바꾼다.
const ERA = { S: 1925, H: 1988, R: 2018 };
function eraToIso(s) {
  const m = /^([SHR])(\d+)\.(\d+)\.(\d+)$/.exec(s.trim());
  if (!m) return null;
  const y = ERA[m[1]] + Number(m[2]);
  return `${y}-${m[3].padStart(2, "0")}-${m[4].padStart(2, "0")}`;
}
async function mofCsv(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return new TextDecoder("shift_jis").decode(await res.arrayBuffer());
}
export async function fetchMof(ind, from) {
  // jgbcm_all.csv = 지난달까지 전체, jgbcm.csv = 이번 달
  const base = "https://www.mof.go.jp/jgbs/reference/interest_rate";
  const texts = [await mofCsv(`${base}/data/jgbcm_all.csv`), await mofCsv(`${base}/jgbcm.csv`)];
  const byDate = new Map();
  for (const text of texts) {
    const lines = text.split(/\r?\n/);
    const header = lines.find((l) => l.startsWith("基準日"));
    if (!header) continue;
    const col = header.split(",").indexOf(ind.code);
    if (col < 0) throw new Error(`MOF CSV에 열 ${ind.code} 없음`);
    for (const l of lines) {
      const cells = l.split(",");
      const date = eraToIso(cells[0] ?? "");
      const v = cells[col];
      if (!date || date < from || !v || v === "-") continue;
      byDate.set(date, Number(v));
    }
  }
  return [...byDate].map(([date, value]) => ({ date, value }));
}

// ── Yahoo Finance 차트 API — 비공식·무료. 막히면 유료 EODHD 어댑터로 교체 ──
export async function fetchYahoo(ind, from) {
  const p1 = Math.floor(Date.parse(from) / 1000);
  const p2 = Math.floor(Date.now() / 1000);
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ind.code)}` +
    `?period1=${p1}&period2=${p2}&interval=1d`;
  const j = await getJson(url);
  if (j.chart?.error) throw new Error(`Yahoo ${j.chart.error.code} ${j.chart.error.description}`);
  const r = j.chart.result[0];
  const off = r.meta.gmtoffset ?? 0; // 거래소 현지 날짜로 맞춘다
  const close = r.indicators.quote[0].close;
  return (r.timestamp ?? [])
    .map((t, k) => ({ date: new Date((t + off) * 1000).toISOString().slice(0, 10), value: close[k] }))
    .filter((p) => p.value !== null && p.value !== undefined);
}

export class MissingKey extends Error {
  constructor(key) {
    super(`${key} 없음 — .env.local에 키를 넣으면 받아온다`);
    this.key = key;
  }
}

export const ADAPTERS = {
  fred: fetchFred,
  ecos: fetchEcos,
  boj: fetchBoj,
  mof: fetchMof,
  yahoo: fetchYahoo,
};
