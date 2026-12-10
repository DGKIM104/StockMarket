// 개별 종목 관리 — 등록 목록은 src/stocks.json(정본, 화면·파일 양쪽에서 고칠 수 있다), 가격은 지표와 같은 DB.
//
// 등록 항목: { id, symbol(Yahoo 기호), label, country, currency }
// 차트·수집기에는 지표와 같은 모양으로 넘긴다(toIndicator) → 지표와 한 차트에 섞어 그릴 수 있다.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { deleteSeries } from "./db.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STOCKS_PATH = join(ROOT, "src", "stocks.json");
const UA = { "User-Agent": "Mozilla/5.0 (investment-tool)" };
const CURRENCY_UNIT = { KRW: "원", JPY: "엔", USD: "달러" };

export function loadStocks() {
  if (!existsSync(STOCKS_PATH)) return [];
  return JSON.parse(readFileSync(STOCKS_PATH, "utf8")).stocks ?? [];
}
function saveStocks(stocks) {
  writeFileSync(STOCKS_PATH, JSON.stringify({ stocks }, null, 2) + "\n", "utf8");
}

export function toIndicator(s) {
  return {
    id: s.id,
    label: s.label,
    country: s.country,
    source: "yahoo",
    code: s.symbol,
    freq: "D",
    unit: CURRENCY_UNIT[s.currency] ?? s.currency ?? "",
    kind: "stock",
  };
}

/** 이름 규칙: 한글 사이 공백만 없앤다("삼성 전자"→"삼성전자"). 영문 구 안의 공백은 둔다. */
const tidyName = (s) => s.trim().replace(/(?<=[가-힣])\s+(?=[가-힣])/g, "");

/**
 * 입력한 코드를 Yahoo 기호 후보로 바꾼다.
 *   6자리 숫자 → 한국(코스피 .KS 먼저, 없으면 코스닥 .KQ)
 *   4자리 숫자(또는 285A 같은 숫자3+영문1) → 일본 도쿄 .T
 *   그 밖 → 입력 그대로(대문자). 미국 티커나 이미 접미사를 붙인 기호.
 */
function candidates(code) {
  const c = code.trim().toUpperCase();
  if (/^\d{6}$/.test(c)) return [`${c}.KS`, `${c}.KQ`];
  if (/^\d{4}$|^\d{3}[A-Z]$/.test(c)) return [`${c}.T`];
  return [c];
}

const countryOf = (symbol) =>
  /\.(KS|KQ)$/.test(symbol) ? "kr" : /\.T$/.test(symbol) ? "jp" : "us";

async function lookup(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`;
  const res = await fetch(url, { headers: UA });
  if (!res.ok) return null;
  const meta = (await res.json()).chart?.result?.[0]?.meta;
  if (!meta?.regularMarketPrice) return null;
  // Yahoo에는 같은 기호로 펀드 등 엉뚱한 항목이 걸리는 경우가 있다(예: 코스닥 종목에 .KS를 붙이면
  // MUTUALFUND가 나온다). 주식·ETF·지수만 진짜로 친다.
  if (!["EQUITY", "ETF", "INDEX"].includes(meta.instrumentType)) return null;
  return meta;
}

/** "Samsung Electronics Co., Ltd." → "Samsung Electronics". 회사 형태 꼬리만 뗀다. */
function shortCompanyName(name) {
  let n = name.trim(), prev;
  do {
    prev = n;
    n = n.replace(/,?\s*(Co\.,?\s*Ltd\.?|Ltd\.?|Inc\.?|Corporation|Corp\.?|Co\.?|PLC|N\.V\.|S\.A\.)$/i, "").trim();
  } while (n !== prev);
  return n || name;
}

/** 종목 등록. 이미 있거나 찾을 수 없으면 Error. */
export async function addStock({ code, name }) {
  if (!code?.trim()) throw new Error("종목코드를 입력하세요");
  let symbol = null, meta = null;
  for (const c of candidates(code)) {
    meta = await lookup(c);
    if (meta) { symbol = c; break; }
  }
  if (!symbol) throw new Error(`${code.trim()} 종목을 찾을 수 없음`);

  const stocks = loadStocks();
  const id = `stk_${symbol.toLowerCase().replace(/[^a-z0-9]/g, "_")}`;
  if (stocks.some((s) => s.id === id)) throw new Error(`${symbol} 이미 등록됨`);

  const stock = {
    id,
    symbol,
    label: tidyName(name?.trim() || shortCompanyName(meta.longName || meta.shortName || symbol)),
    country: countryOf(symbol),
    currency: meta.currency,
  };
  saveStocks([...stocks, stock]);
  return stock;
}

export function removeStock(id) {
  const stocks = loadStocks();
  if (!stocks.some((s) => s.id === id)) return false;
  saveStocks(stocks.filter((s) => s.id !== id));
  deleteSeries(id);
  return true;
}
