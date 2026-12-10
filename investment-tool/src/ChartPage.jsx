// 지표차트 — 나라별 지표·등록 종목 목록에서 골라 1996년~현재 추세를 본다. 나라·지표·종목 상관없이 함께 그릴 수 있다.
//
// 데이터: 개발서버의 /__series (vite-plugin-series.js) → SQLite(data/market.db).
// 목록:   [지표] 탭 = src/indicators.json (나라·출처·단위·관계도 노드 연결)
//         [종목] 탭 = src/stocks.json (화면에서 등록·삭제, 서버가 저장). 종목도 지표와 같은 모양으로 다룬다.
//
// 표시모드 — 이중축(왼쪽·오른쪽에 서로 다른 눈금)은 쓰지 않는다. 두 눈금이 겹치면
// 교차점·기울기가 축 범위를 어떻게 잡느냐에 따라 마음대로 바뀌어 잘못 읽히기 때문이다.
//   같은축   : 한 눈금에 원값 그대로 (단위가 같은 지표끼리, 예: 미국10년물 vs 한국국고채10년)
//   기준=100 : 화면 맨 왼쪽 값을 100으로 맞춘 상대 변화 (단위가 달라도 추세 비교 가능)
//   패널분리 : 지표마다 자기 눈금을 가진 패널, 시간축만 공유
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { createChart, LineSeries, PriceScaleMode, CrosshairMode } from "lightweight-charts";
import catalog from "./indicators.json";
import "./chart.css";

// 범주형 8색(dataviz 기준 팔레트, 색각이상 대비 검증됨). 순서대로 배정하고 돌려쓰지 않는다 →
// 동시 선택은 최대 8개. 색은 선택할 때 정해져서 다른 지표를 빼도 바뀌지 않는다.
const PALETTE = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const MAX_SELECTED = PALETTE.length;

const MODES = [
  { id: "same", label: "같은축" },
  { id: "index", label: "기준=100" },
  { id: "panes", label: "패널분리" },
];
const RANGES = [
  { id: "1y", label: "1년", years: 1 },
  { id: "5y", label: "5년", years: 5 },
  { id: "10y", label: "10년", years: 10 },
  { id: "30y", label: "30년", years: 30 },
  { id: "all", label: "전체", years: null },
];
const FREQS = [
  { id: "D", label: "일" },
  { id: "W", label: "주" },
  { id: "M", label: "월" },
];
const FREQ_RANK = { D: 0, W: 1, M: 2 };
// 같은축 모드의 Y값 정규화 — 단위·크기가 다른 지표를 한 눈금에서 모양(오르내림)끼리 비교하게 한다.
// 기준은 "지금 화면에 보이는 구간"이라 확대·이동하면 다시 계산된다(기준=100과 같은 방식).
const NORMS = [
  { id: "none", label: "원값" },
  { id: "minmax", label: "0~100", hint: "0~100은 화면 구간에서 지표별 최저=0, 최고=100" },
  { id: "z", label: "표준점수", hint: "표준점수는 화면 구간에서 지표별 평균=0, 표준편차=1 (±2를 넘으면 이례적)" },
];

/** points 중 [from, to] 구간의 통계로 정규화 함수를 만든다. */
function normalizer(norm, points, from, to) {
  const vs = [];
  for (const p of points) if (p.time >= from && p.time <= to) vs.push(p.value);
  if (vs.length < 2) return null;
  if (norm === "minmax") {
    let lo = Infinity, hi = -Infinity;
    for (const v of vs) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const span = hi - lo || 1;
    return (v) => ((v - lo) / span) * 100;
  }
  const mean = vs.reduce((a, b) => a + b, 0) / vs.length;
  const sd = Math.sqrt(vs.reduce((a, v) => a + (v - mean) ** 2, 0) / vs.length) || 1;
  return (v) => (v - mean) / sd;
}

/** 차트가 돌려주는 시간(문자열·{year,month,day}·초)을 "YYYY-MM-DD"로 */
function timeToIso(t) {
  if (typeof t === "string") return t;
  if (typeof t === "number") return new Date(t * 1000).toISOString().slice(0, 10);
  const pad = (n) => String(n).padStart(2, "0");
  return `${t.year}-${pad(t.month)}-${pad(t.day)}`;
}
const SOURCE_LABEL = { fred: "FRED", ecos: "한국은행", boj: "일본은행", mof: "일본재무성", yahoo: "Yahoo", manual: "수동" };

const STORE_KEY = "chart.view";
const TABS = [
  { id: "ind", label: "지표" },
  { id: "stock", label: "종목" },
];
// 종목 탭의 나라 묶음 — 지표의 세 나라에 해당하지 않는 기호(예: 유럽 상장)는 '기타'
const STOCK_GROUPS = [...catalog.countries, { id: "etc", label: "기타" }];

function loadView() {
  // 선택 목록은 여기서 거르지 않는다 — 종목 목록은 서버에서 늦게 오므로, 받은 뒤에 없는 것만 뺀다.
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY));
    if (v && Array.isArray(v.selected)) return v;
  } catch { /* 없거나 깨졌으면 기본값 */ }
  return { selected: [], mode: "panes", range: "10y", freq: "D", norm: "none", tab: "ind" };
}

// ── 데이터 가공 ──
const monthKey = (d) => d.slice(0, 7);

/** 월간 지수 → 전년동월비(%) */
function toYoy(points) {
  const m = new Map(points.map(([d, v]) => [monthKey(d), v]));
  const out = [];
  for (const [d, v] of points) {
    const prev = m.get(`${Number(d.slice(0, 4)) - 1}${d.slice(4, 7)}`);
    if (prev) out.push([d, (v / prev - 1) * 100]);
  }
  return out;
}

/** 주·월 보기: 구간의 마지막 값만 남긴다(종가 방식). 원래 더 성긴 지표는 그대로 둔다. */
function resample(points, from, to) {
  if (FREQ_RANK[from] >= FREQ_RANK[to]) return points;
  const keyOf = to === "M"
    ? (d) => `${d.slice(0, 7)}-01`
    : (d) => { // 그 주 월요일
      const t = new Date(`${d}T00:00:00Z`);
      t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
      return t.toISOString().slice(0, 10);
    };
  const m = new Map();
  for (const [d, v] of points) m.set(keyOf(d), v);
  return [...m];
}

function prepare(ind, raw, freq) {
  let pts = raw ?? [];
  if (ind.transform === "yoy") pts = toYoy(pts);
  pts = resample(pts, ind.freq, freq);
  return pts.map(([time, value]) => ({ time, value }));
}

const isRate = (ind) => ind.unit === "%" || ind.unit === "%p";

const fmt = (v) => {
  if (v === null || v === undefined || Number.isNaN(v)) return "–";
  const a = Math.abs(v);
  return v.toLocaleString("ko-KR", { maximumFractionDigits: a >= 1000 ? 0 : a >= 10 ? 2 : 3 });
};
const yearsAgo = (n) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - n);
  return d.toISOString().slice(0, 10);
};

export default function ChartPage({ active = true, onOpenNode }) {
  const initial = useMemo(loadView, []);
  const [selected, setSelected] = useState(initial.selected); // [{ id, color }]
  const [mode, setMode] = useState(initial.mode);
  const [range, setRange] = useState(initial.range);
  const [freq, setFreq] = useState(initial.freq);
  const [norm, setNorm] = useState(initial.norm ?? "none");
  const [tab, setTab] = useState(initial.tab ?? "ind");
  const [stocks, setStocks] = useState(null); // 등록 종목(지표 모양). null = 아직 못 받음
  const [stockForm, setStockForm] = useState({ code: "", name: "" });
  const [stockMsg, setStockMsg] = useState(null); // { error?: bool, text }
  const [adding, setAdding] = useState(false);
  const byId = useMemo(
    () => new Map([...catalog.indicators, ...(stocks ?? [])].map((i) => [i.id, i])),
    [stocks],
  );
  const [query, setQuery] = useState("");
  const [folded, setFolded] = useState(() => new Set()); // 접은 나라
  const [status, setStatus] = useState({ keys: {}, series: [] });
  const [dataVersion, setDataVersion] = useState(0);
  const [fetching, setFetching] = useState(null); // { done, total, label } | null
  const [fetchLog, setFetchLog] = useState([]); // 실패·건너뜀만 모아 보여준다
  const [hover, setHover] = useState(null); // 크로스헤어 위치의 { time, values: {id: v} }
  // 정규화 모드의 선 끝 꼬리표: { width(가격축 폭), items: [{ id, y, raw, color }] } | null
  const [tags, setTags] = useState(null);

  const cache = useRef(new Map()); // id → [[date, value]]
  const chartBox = useRef(null);
  const chartRef = useRef(null);

  useEffect(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ selected, mode, range, freq, norm, tab })); } catch { /* 무시 */ }
  }, [selected, mode, range, freq, norm, tab]);

  const statusById = useMemo(
    () => new Map(status.series.map((s) => [s.id, s])),
    [status],
  );

  const loadStatus = useCallback(async () => {
    try {
      const r = await fetch("/__series/status");
      if (r.ok) setStatus(await r.json());
    } catch { /* 개발서버가 아니면(빌드 미리보기) 조용히 빈 상태 */ }
  }, []);
  useEffect(() => { if (active) loadStatus(); }, [active, loadStatus]);

  const loadStocks = useCallback(async () => {
    try {
      const r = await fetch("/__series/stocks");
      if (r.ok) setStocks(await r.json());
    } catch { setStocks([]); }
  }, []);
  useEffect(() => { if (active) loadStocks(); }, [active, loadStocks]);

  // 종목 목록을 받은 뒤, 지워졌거나 이름이 바뀐(파일에서 직접 고친) 항목을 선택에서 뺀다.
  useEffect(() => {
    if (stocks === null) return;
    setSelected((cur) => (cur.every((s) => byId.has(s.id)) ? cur : cur.filter((s) => byId.has(s.id))));
  }, [stocks, byId]);

  // 선택된 지표 중 아직 안 받은 것만 서버에서 가져온다.
  useEffect(() => {
    const missing = selected.map((s) => s.id).filter((id) => !cache.current.has(id));
    if (!missing.length) return;
    let cancelled = false;
    fetch(`/__series/data?ids=${missing.join(",")}`)
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return;
        for (const id of missing) cache.current.set(id, j[id] ?? []);
        setDataVersion((v) => v + 1);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selected, dataVersion]);

  const toggle = (id) => {
    setSelected((cur) => {
      if (cur.some((s) => s.id === id)) return cur.filter((s) => s.id !== id);
      if (cur.length >= MAX_SELECTED) return cur;
      const used = new Set(cur.map((s) => s.color));
      return [...cur, { id, color: PALETTE.find((c) => !used.has(c)) }];
    });
  };

  // ── 차트 그리기: 선택·모드·주기·데이터가 바뀌면 통째로 다시 만든다(보던 기간은 유지). ──
  const seriesRef = useRef([]); // [{ id, api, data(원값), raw: Map(시간→원값) }]
  useEffect(() => {
    const box = chartBox.current;
    if (!box) return undefined;
    const prev = chartRef.current;
    let keepRange = null;
    if (prev) {
      try { keepRange = prev.timeScale().getVisibleRange(); } catch { /* 빈 차트 */ }
      prev.remove();
      chartRef.current = null;
    }
    const normalized = mode === "same" && norm !== "none";
    const css = getComputedStyle(document.documentElement);
    const ink = css.getPropertyValue("--ink-soft").trim() || "#4a5568";
    const line = css.getPropertyValue("--line").trim() || "#dde3ec";
    const chart = createChart(box, {
      autoSize: true, // 사이드바 접기·창 크기 변화에 따라 스스로 맞춘다
      layout: {
        background: { color: "#ffffff" },
        textColor: ink,
        fontSize: 13,
        fontFamily: css.getPropertyValue("--sans"),
        panes: { separatorColor: line },
      },
      grid: { vertLines: { color: "#f1f4f8" }, horzLines: { color: "#f1f4f8" } },
      rightPriceScale: { borderColor: line },
      // 기본 최소 봉간격(0.5px)이면 30년치 일간(약 7,800개)이 한 화면에 안 들어간다.
      timeScale: { borderColor: line, minBarSpacing: 0.02 },
      crosshair: {
        mode: CrosshairMode.Normal,
        // 정규화 중엔 커서 높이의 축 값(예: 53.88)이 어느 지표의 실제 값도 아니라 숨긴다.
        // 대신 커서 옆 툴팁에 지표별 원값을 보여 준다.
        horzLine: { labelVisible: !normalized },
      },
      localization: { locale: "ko-KR", priceFormatter: fmt, dateFormat: "yyyy-MM-dd" },
    });
    chartRef.current = chart;

    const ready = selected.filter((s) => cache.current.has(s.id) && byId.has(s.id));
    // 기준=100은 금리·비율(%)에는 맞지 않는다(0% 근처 값을 100으로 놓으면 수만 배로 튄다).
    // 그래서 기준=100 모드에선 %지표를 아래 패널에 원값 그대로 따로 그린다.
    const hasLevel = ready.some((s) => !isRate(byId.get(s.id)));
    const paneOf = (ind, i) => {
      if (mode === "panes") return i;
      if (mode === "index") return isRate(ind) && hasLevel ? 1 : 0;
      return 0;
    };
    seriesRef.current = ready.map((s, i) => {
      const ind = byId.get(s.id);
      const api = chart.addSeries(
        LineSeries,
        {
          color: s.color,
          lineWidth: 2,
          // 가격축 꼬리표에 이름을 붙여 색만으로 구분하지 않게. 정규화 중엔 직접 그린 원값 꼬리표가 이름도 단다.
          title: normalized ? "" : ind.label,
          priceLineVisible: false,
          // 정규화 중엔 기본 꼬리표가 정규화 값을 찍으므로 끄고, 원값 꼬리표를 직접 그린다(아래 updateTags).
          lastValueVisible: !normalized,
        },
        paneOf(ind, i),
      );
      const data = prepare(ind, cache.current.get(s.id), freq);
      api.setData(data);
      return { id: s.id, color: s.color, api, data, f: null, raw: new Map(data.map((p) => [p.time, p.value])) };
    });
    if (mode === "index" && hasLevel) {
      chart.priceScale("right", 0).applyOptions({ mode: PriceScaleMode.IndexedTo100 });
    }

    const onMove = (param) => {
      if (!param.time) { setHover(null); return; }
      const values = {};
      // 범례에는 정규화 전 원값을 보여 준다(선은 정규화돼 있어도 실제 수치를 읽을 수 있게).
      const t = timeToIso(param.time);
      for (const { id, api, raw } of seriesRef.current) {
        if (!param.seriesData.get(api)) continue;
        const v = raw.get(t);
        if (v !== undefined) values[id] = v;
      }
      setHover({ time: param.time, values, point: param.point });
    };
    chart.subscribeCrosshairMove(onMove);

    if (keepRange) {
      try { chart.timeScale().setVisibleRange(keepRange); } catch { /* 새 데이터에 그 기간이 없을 수 있음 */ }
    } else {
      applyRange(chart, range);
    }

    // 정규화: 보이는 구간이 바뀔 때마다(확대·이동·기간버튼) 그 구간 통계로 선을 다시 그린다.
    // 연속 스크롤 중엔 계산을 미뤘다가(150ms) 멈추면 한 번만 한다.
    let timer = null;
    let lastKey = "";
    const renormalize = () => {
      const vr = chart.timeScale().getVisibleRange();
      if (!vr) return;
      const from = timeToIso(vr.from), to = timeToIso(vr.to);
      const key = `${from}|${to}`;
      if (key === lastKey) return; // setData가 다시 범위 이벤트를 부르는 되먹임 방지
      lastKey = key;
      for (const s of seriesRef.current) {
        const f = normalizer(norm, s.data, from, to);
        s.f = f;
        s.api.setData(f ? s.data.map((p) => ({ time: p.time, value: f(p.value) })) : s.data);
      }
      scheduleTags();
    };

    // 원값 꼬리표: 각 선의 마지막 점 높이에 "이름 원값"을 붙인다. 겹치면 아래로 밀어 낸다.
    // 축 눈금 다시 맞추기(자동 스케일)가 끝난 뒤 좌표를 읽어야 해서 다음 프레임에 계산한다.
    let frame = 0;
    const TAG_GAP = 20;
    const updateTags = () => {
      const h = chart.paneSize(0).height;
      const items = [];
      for (const s of seriesRef.current) {
        const last = s.data.at(-1);
        if (!last) continue;
        const y = s.api.priceToCoordinate(s.f ? s.f(last.value) : last.value);
        if (y === null || y < 0 || y > h) continue;
        items.push({ id: s.id, y, raw: last.value, color: s.color });
      }
      items.sort((a, b) => a.y - b.y);
      for (let i = 1; i < items.length; i++) {
        if (items[i].y < items[i - 1].y + TAG_GAP) items[i].y = items[i - 1].y + TAG_GAP;
      }
      setTags({ width: chart.priceScale("right").width(), items });
    };
    function scheduleTags() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(updateTags); });
    }

    const onRange = () => { clearTimeout(timer); timer = setTimeout(renormalize, 150); };
    let resizeObs = null;
    if (normalized && seriesRef.current.length) {
      renormalize();
      chart.timeScale().subscribeVisibleTimeRangeChange(onRange);
      chart.timeScale().subscribeVisibleLogicalRangeChange(scheduleTags);
      resizeObs = new ResizeObserver(scheduleTags);
      resizeObs.observe(box);
    } else {
      setTags(null);
    }
    return () => { clearTimeout(timer); cancelAnimationFrame(frame); resizeObs?.disconnect(); };
    // range는 아래 별도 효과에서 처리한다(바꿀 때마다 다시 그리지 않게).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, mode, freq, norm, dataVersion, byId]);

  useEffect(() => () => { chartRef.current?.remove(); chartRef.current = null; }, []);

  useEffect(() => {
    if (chartRef.current) applyRange(chartRef.current, range);
  }, [range]);

  // ── 데이터 갱신 (출처 → DB). 진행상황은 줄 단위 JSON으로 흘러온다. ──
  const runFetch = async () => {
    const total = catalog.indicators.length + (stocks?.length ?? 0);
    setFetching({ done: 0, total, label: "" });
    setFetchLog([]);
    try {
      const res = await fetch("/__series/fetch", { method: "POST" });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "", done = 0;
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += value;
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const l of lines) {
          if (!l.trim()) continue;
          const e = JSON.parse(l);
          if (e.status === "start") {
            setFetching({ done, total, label: e.label });
          } else if (e.status !== "done") {
            done++;
            setFetching({ done, total, label: e.label });
            if (e.status === "error") setFetchLog((log) => [...log, e]);
          }
        }
      }
    } catch (err) {
      setFetchLog((log) => [...log, { label: "갱신", status: "error", message: String(err.message ?? err) }]);
    } finally {
      setFetching(null);
      cache.current.clear(); // 새로 받은 값으로 다시 읽는다
      await loadStatus();
      setDataVersion((v) => v + 1);
    }
  };

  // ── 종목 등록·삭제 ──
  const addStock = async (e) => {
    e.preventDefault();
    if (!stockForm.code.trim() || adding) return;
    setAdding(true);
    setStockMsg({ text: "찾는중…" });
    try {
      const r = await fetch("/__series/stocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(stockForm),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setStocks((cur) => [...(cur ?? []), j.stock]);
      setStockForm({ code: "", name: "" });
      setStockMsg({ text: `${j.stock.label}(${j.stock.code}) 등록됨` });
      await loadStatus();
      // 등록한 종목은 바로 차트에 올린다(자리가 남아 있으면)
      setSelected((cur) => {
        if (cur.length >= MAX_SELECTED || cur.some((x) => x.id === j.stock.id)) return cur;
        const used = new Set(cur.map((x) => x.color));
        return [...cur, { id: j.stock.id, color: PALETTE.find((c) => !used.has(c)) }];
      });
    } catch (err) {
      setStockMsg({ error: true, text: String(err.message ?? err) });
    } finally {
      setAdding(false);
    }
  };

  const removeStock = async (stock) => {
    await fetch(`/__series/stocks?id=${encodeURIComponent(stock.id)}`, { method: "DELETE" });
    setStocks((cur) => (cur ?? []).filter((x) => x.id !== stock.id));
    setSelected((cur) => cur.filter((x) => x.id !== stock.id));
    cache.current.delete(stock.id);
    setStockMsg({ text: `${stock.label} 삭제됨` });
    loadStatus();
  };

  // ── 목록 ──
  const q = query.trim().toLowerCase();
  const matches = (i) => !q || i.label.toLowerCase().includes(q) || i.code.toLowerCase().includes(q);
  const groups = tab === "ind"
    ? catalog.countries.map((c) => ({
      ...c,
      items: catalog.indicators.filter((i) => i.country === c.id && matches(i)),
    }))
    : STOCK_GROUPS.map((c) => ({
      ...c,
      items: (stocks ?? []).filter(
        (i) => (c.id === "etc" ? !catalog.countries.some((k) => k.id === i.country) : i.country === c.id) && matches(i),
      ),
    })).filter((g) => g.items.length || g.id !== "etc");

  const availability = (ind) => {
    const s = statusById.get(ind.id);
    if (ind.source === "manual") return { ok: false, tag: "수동" };
    if (s?.count) return { ok: true, tag: s.last_date };
    if (s?.error) return { ok: false, tag: "오류" };
    if (ind.source === "fred" && !status.keys.fred) return { ok: false, tag: "키필요" };
    if (ind.source === "ecos" && !status.keys.ecos) return { ok: false, tag: "키필요" };
    return { ok: false, tag: "미수집" };
  };

  const missingKeys = [
    !status.keys.fred && "FRED",
    !status.keys.ecos && "ECOS",
  ].filter(Boolean);


  return (
    <div className="cp">
      <aside className="cp-list">
        <div className="cp-seg cp-tabs" role="tablist" aria-label="목록">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              className={`btn ${tab === t.id ? "btn--active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              <span className="cp-tabs__count">
                {selected.filter((s) => (byId.get(s.id)?.kind === "stock") === (t.id === "stock")).length || ""}
              </span>
            </button>
          ))}
        </div>
        {tab === "stock" && (
          <form className="cp-addstock" onSubmit={addStock}>
            <input
              className="field__input"
              placeholder="코드 (005930, 7203, AAPL)"
              value={stockForm.code}
              onChange={(e) => setStockForm((f) => ({ ...f, code: e.target.value }))}
            />
            <input
              className="field__input"
              placeholder="이름 (비우면 자동)"
              value={stockForm.name}
              onChange={(e) => setStockForm((f) => ({ ...f, name: e.target.value }))}
            />
            <button className="btn btn--primary" type="submit" disabled={adding || !stockForm.code.trim()}>
              +종목추가
            </button>
            {stockMsg && <div className={stockMsg.error ? "cp-error" : "cp-faint"}>{stockMsg.text}</div>}
          </form>
        )}
        <input
          className="field__input"
          placeholder={tab === "ind" ? "지표검색" : "종목검색"}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="cp-list__scroll">
          {groups.map((g) => (
            <section key={g.id} className="cp-group">
              <button
                className="cp-group__head"
                onClick={() => setFolded((f) => {
                  const n = new Set(f);
                  if (n.has(g.id)) n.delete(g.id); else n.add(g.id);
                  return n;
                })}
              >
                <span className="cp-group__caret">{folded.has(g.id) ? "▸" : "▾"}</span>
                {g.label}
                <span className="cp-faint">{g.items.length}</span>
              </button>
              {!folded.has(g.id) && tab === "stock" && g.items.length === 0 && (
                <div className="cp-faint cp-group__empty">등록한 종목 없음</div>
              )}
              {!folded.has(g.id) && g.items.map((ind) => {
                const sel = selected.find((s) => s.id === ind.id);
                const av = availability(ind);
                const full = !sel && selected.length >= MAX_SELECTED;
                return (
                  <label
                    key={ind.id}
                    className={`cp-item ${sel ? "is-on" : ""} ${av.ok ? "" : "is-off"}`}
                    title={[
                      `${SOURCE_LABEL[ind.source]} ${ind.code}`.trim(),
                      ind.kind === "stock" && "종가(분할 반영)",
                      `단위 ${ind.unit}`,
                      ind.note,
                      statusById.get(ind.id)?.error,
                      full && `최대 ${MAX_SELECTED}개까지 함께 볼 수 있다`,
                    ].filter(Boolean).join("\n")}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(sel)}
                      disabled={!av.ok || full}
                      onChange={() => toggle(ind.id)}
                    />
                    <span className="cp-swatch" style={{ background: sel?.color ?? "transparent" }} />
                    <span className="cp-item__label">{ind.label}</span>
                    <span className="cp-faint cp-item__tag">{av.tag}</span>
                    {ind.kind === "stock" && (
                      <button
                        className="btn btn--mini cp-item__del"
                        title="종목삭제"
                        onClick={(e) => { e.preventDefault(); removeStock(ind); }}
                      >
                        ×
                      </button>
                    )}
                  </label>
                );
              })}
            </section>
          ))}
        </div>
        <div className="cp-fetch">
          <button className="btn" onClick={runFetch} disabled={Boolean(fetching)}>
            {fetching ? `갱신중 ${fetching.done}/${fetching.total}` : "데이터갱신"}
          </button>
          {fetching?.label && <div className="cp-faint">{fetching.label}</div>}
          {missingKeys.length > 0 && (
            <div className="cp-faint">
              {missingKeys.join("·")}키없음 — .env.local에 넣으면 받아온다
            </div>
          )}
          {fetchLog.map((e) => (
            <div key={e.label} className="cp-error" title={e.message}>✖ {e.label}</div>
          ))}
        </div>
      </aside>

      <section className="cp-main">
        <div className="cp-bar">
          <div className="cp-seg" role="group" aria-label="표시모드">
            {MODES.map((m) => (
              <button key={m.id} className={`btn ${mode === m.id ? "btn--active" : ""}`} onClick={() => setMode(m.id)}>
                {m.label}
              </button>
            ))}
          </div>
          {mode === "same" && (
            <div className="cp-seg" role="group" aria-label="정규화">
              {NORMS.map((n) => (
                <button key={n.id} className={`btn ${norm === n.id ? "btn--active" : ""}`} onClick={() => setNorm(n.id)} title={n.hint}>
                  {n.label}
                </button>
              ))}
            </div>
          )}
          <div className="cp-seg" role="group" aria-label="기간">
            {RANGES.map((r) => (
              <button key={r.id} className={`btn ${range === r.id ? "btn--active" : ""}`} onClick={() => setRange(r.id)}>
                {r.label}
              </button>
            ))}
          </div>
          <div className="cp-seg" role="group" aria-label="주기">
            {FREQS.map((f) => (
              <button key={f.id} className={`btn ${freq === f.id ? "btn--active" : ""}`} onClick={() => setFreq(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
          {selected.length > 0 && (
            <button className="btn btn--ghost" onClick={() => setSelected([])}>모두해제</button>
          )}
        </div>

        {selected.length > 0 && (
          <div className="cp-legend">
            {selected.map((s) => {
              const ind = byId.get(s.id);
              if (!ind) return null;
              return (
                <span key={s.id} className="cp-chip">
                  <span className="cp-chip__line" style={{ background: s.color }} />
                  <span>{ind.label}</span>
                  {ind.nodeId && onOpenNode && (
                    <button className="btn btn--mini" title="관계도에서보기" onClick={() => onOpenNode(ind.nodeId)}>◇</button>
                  )}
                  <button className="btn btn--mini" title="빼기" onClick={() => toggle(s.id)}>×</button>
                </span>
              );
            })}
          </div>
        )}

        <div className="cp-chart">
          <div ref={chartBox} className="cp-chart__canvas" />
          {mode === "same" && norm !== "none" && tags?.items.map((t) => {
            const ind = byId.get(t.id);
            if (!ind) return null;
            return (
              <div key={t.id} className="cp-tag" style={{ top: t.y, right: 0 }}>
                <span className="cp-tag__name" style={{ background: t.color }}>{ind.label}</span>
                <span className="cp-tag__value" style={{ background: t.color, minWidth: tags.width }}>{fmt(t.raw)}</span>
              </div>
            );
          })}
          {mode === "same" && norm !== "none" && hover?.point && (
            <div
              className="cp-tip"
              style={{
                top: Math.max(8, hover.point.y - 12),
                // 오른쪽 절반에 커서가 있으면 툴팁을 커서 왼쪽으로 넘긴다
                ...(hover.point.x > (chartBox.current?.clientWidth ?? 0) / 2
                  ? { right: (chartBox.current?.clientWidth ?? 0) - hover.point.x + 14 }
                  : { left: hover.point.x + 14 }),
              }}
            >
              <div className="cp-faint">{timeToIso(hover.time)}</div>
              {selected.map((sel) => {
                const ind = byId.get(sel.id);
                const v = hover.values[sel.id];
                if (v === undefined || !ind) return null;
                return (
                  <div key={sel.id} className="cp-tip__row">
                    <span className="cp-chip__line" style={{ background: sel.color }} />
                    <span className="cp-tip__label">{ind.label}</span>
                    <span className="cp-chip__value">{fmt(v)}</span>
                    <span className="cp-faint">{ind.unit}</span>
                  </div>
                );
              })}
            </div>
          )}
          {selected.length === 0 && (
            <div className="cp-empty">왼쪽 목록에서 지표나 종목을 고르면 추세가 그려진다. 나라·지표·종목 상관없이 여러 개를 함께 볼 수 있다.</div>
          )}
        </div>
        <div className="cp-foot cp-faint">
          출처: FRED · 한국은행ECOS · 일본은행 · 일본재무성 · Yahoo Finance
          {mode === "same" && norm !== "none" && ` — ${NORMS.find((n) => n.id === norm).hint}. 툴팁·꼬리표 값은 원값`}
          {mode === "index" && " — 기준=100은 화면 왼쪽 끝 값을 100으로 놓은 상대 변화. 금리·비율(%)지표는 아래 패널에 원값으로 표시"}
        </div>
      </section>
    </div>
  );
}

function applyRange(chart, range) {
  const r = RANGES.find((x) => x.id === range);
  try {
    if (!r?.years) chart.timeScale().fitContent();
    else chart.timeScale().setVisibleRange({ from: yearsAgo(r.years), to: new Date().toISOString().slice(0, 10) });
  } catch { /* 그릴 데이터가 없으면 기간도 못 맞춘다 */ }
}
