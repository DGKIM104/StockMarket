// ─────────────────────────────────────────────────────────────
// 속성(Attribute)과 렌즈(Layer)의 코드 정본.
// Docs/glossary.md의 "속성" · "관계 속성" · "Layer" 절과 1:1로 대응한다.
// 값이나 용어를 고칠 때는 반드시 양쪽을 함께 고친다.
//
// 이름 규칙: 여기의 label(속성명·선택항명·범례명)에는 띄어쓰기를 넣지 않는다 —
//   "대상 계층"이 아니라 "대상계층". 화면에 나오는 이름은 한 덩어리로 붙여 쓴다.
//
// 설명문(note)은 두지 않는다 (2026-07-26). 인스펙터가 화면에 뿌리던 한 줄 설명을 없앴고,
//   읽는 곳이 사라진 필드를 남겨두면 glossary와 갈라져 어느 쪽이 진짜인지 알 수 없게 된다
//   (죽은 parentId 필드를 지운 것과 같은 이유). 각 속성의 뜻·선택 기준·기본값 근거는
//   Docs/glossary.md가 정본이며, 화면과의 1:1 대조표는 그 문서의 "인스펙터" 절에 있다.
//
// 설계 원칙 (glossary "Layer" 절):
//   · 레이어는 속성 주도다 — 아래 표에 속성을 한 줄 추가하면 인스펙터 입력칸과 렌즈가 함께 생긴다.
//     특정 뷰를 하드코딩하지 않는 이유: 속성 체계가 아직 확정 도중이라, 속성을 늘릴 때
//     UI를 새로 만들어야 하면 속성을 늘릴 동기가 사라진다.
//   · 한 번에 노드 렌즈 하나 + 관계 렌즈 하나만 활성화된다 → 시각 채널이 충돌할 수 없다.
//   · 노드 렌즈는 테두리 색·굵기만 지배한다. 노드 크기와 폰트 크기는 렌즈와 무관하게 항상 고정 —
//     덜 중요한 노드도 똑같이 읽혀야 하므로(ImportanceNode.jsx의 기존 설계 결정).
//   · 관계 렌즈는 선의 색·굵기·형태(실선/파선/점선)를 지배한다.
// ─────────────────────────────────────────────────────────────

// App.css의 팔레트와 맞춘 색. 범주형 속성에만 쓴다(순서형은 아래 램프 함수로 만든다).
const C = {
  ink: "#1c2536",
  faint: "#8896ab",
  pale: "#c9d2df",
  red: "#d23f56",
  gold: "#c79a1a",
  orange: "#c77d1a",
  green: "#2f8c6b",
  blue: "#3a6ea5",
  violet: "#8b5cf6",
};

function lerp(a, b, t) {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

// 순서형 속성용 연속 색 램프. t=0(낮음) 청회색 → t=1(높음) 붉은색.
// 중요도가 원래 쓰던 값과 동일하게 유지한다 — 기본 렌즈에서 화면이 바뀌지 않아야 하므로.
function ramp(t) {
  return `hsl(${lerp(215, 353, t)}, ${lerp(15, 72, t)}%, ${lerp(60, 55, t)}%)`;
}

// 낮은 쪽을 더 강하게 지워버리는 램프. "값이 높을수록 흐려져야" 하는 렌즈(선반영도·확신도)에 쓴다.
function rampFade(t) {
  return `hsl(${lerp(215, 353, t)}, ${lerp(6, 72, t)}%, ${lerp(78, 55, t)}%)`;
}

// ── 노드 속성 ────────────────────────────────────────────────
// kind: "ordinal" = 0~1 슬라이더, "categorical" = 선택 목록.
// 인스펙터는 이 표를 그대로 훑어 입력칸을 만든다.
export const NODE_ATTRS = [
  {
    field: "importance",
    label: "중요도",
    kind: "ordinal",
    default: 0.5,
  },
  {
    field: "pricedIn",
    label: "선반영도",
    kind: "ordinal",
    default: 0.5,
  },
  {
    field: "level",
    label: "대상계층",
    kind: "categorical",
    default: "stock",
    options: [
      { value: "market", label: "시장", color: C.blue, rank: 0 },
      { value: "sector", label: "섹터", color: C.green, rank: 1 },
      { value: "stock", label: "종목", color: C.gold, rank: 2 },
    ],
  },
  {
    field: "scope",
    label: "적용범위",
    kind: "categorical",
    default: "always",
    options: [
      { value: "always", label: "상시", color: C.blue },
      { value: "conditional", label: "조건부", color: C.gold },
      { value: "event", label: "이벤트성", color: C.violet },
    ],
  },
  {
    field: "observability",
    label: "관측가능성",
    kind: "categorical",
    default: "direct",
    options: [
      { value: "direct", label: "즉시조회", color: C.green },
      { value: "derived", label: "가공필요", color: C.gold },
      { value: "estimated", label: "추정", color: C.red },
    ],
  },
  {
    field: "status",
    label: "검토상태",
    kind: "categorical",
    default: "todo",
    options: [
      { value: "todo", label: "미검토", color: C.red },
      { value: "wip", label: "검토중", color: C.gold },
      { value: "done", label: "확정", color: C.green },
      { value: "hold", label: "보류", color: C.faint },
    ],
  },
];

// ── 관계 속성 ────────────────────────────────────────────────
export const REL_ATTRS = [
  {
    field: "grade",
    label: "등급",
    kind: "categorical",
    default: "empirical", // 근거 없이 방금 그은 화살표는 통계적 직감에 불과하다 — 가장 정직한 기본값.
    options: [
      { value: "definitional", label: "정의적", color: C.ink, width: 3, dash: null },
      { value: "structural", label: "구조적", color: C.blue, width: 2, dash: null },
      { value: "empirical", label: "경험적", color: C.orange, width: 1.5, dash: "6 4" },
      { value: "narrative", label: "내러티브적", color: C.violet, width: 1.5, dash: "2 4" },
    ],
  },
  {
    field: "stance",
    label: "입장",
    kind: "categorical",
    default: "consensus",
    options: [
      { value: "consensus", label: "컨센서스", color: C.faint },
      { value: "mine", label: "나의가설", color: C.red },
      { value: "both", label: "양쪽일치", color: C.green },
    ],
  },
  {
    field: "lag",
    label: "시차",
    kind: "categorical",
    default: "unknown",
    options: [
      { value: "instant", label: "즉시", color: C.red },
      { value: "weeks", label: "수주", color: C.orange },
      { value: "months", label: "수개월", color: C.blue },
      { value: "years", label: "수년", color: C.faint },
      { value: "unknown", label: "미정", color: C.pale },
    ],
  },
  {
    field: "confidence",
    label: "확신도",
    kind: "ordinal",
    default: 0.5,
  },
  {
    field: "condition",
    label: "조건·국면",
    kind: "text",
    default: "",
  },
  {
    field: "brokenLog",
    label: "깨진사례",
    kind: "log",
    default: [],
  },
];

// 값 → 옵션 정의를 찾는 헬퍼. 없는 값(옛 데이터·오타)이면 기본값의 옵션으로 되돌린다.
function optionOf(attr, value) {
  const opts = attr.options ?? [];
  return opts.find((o) => o.value === value) ?? opts.find((o) => o.value === attr.default) ?? opts[0];
}
const nodeAttr = (field) => NODE_ATTRS.find((a) => a.field === field);
const relAttr = (field) => REL_ATTRS.find((a) => a.field === field);

// 범주형 노드 속성을 그대로 렌즈로 바꿔주는 공통 구현.
function categoricalNodeLens(field) {
  const attr = nodeAttr(field);
  return {
    id: field,
    label: attr.label,
    style: (n) => {
      const o = optionOf(attr, n[field]);
      return { borderColor: o.color, borderWidth: 2, textColor: "var(--ink)" };
    },
    badge: (n) => optionOf(attr, n[field]).label,
    legend: attr.options.map((o) => ({ label: o.label, color: o.color })),
    // 2차 필터 — 이 속성값 하나를 고르면 그 값의 노드만 색으로 남고 나머지는 회색이 된다.
    filter: {
      optionsOf: () => attr.options.map((o) => ({ value: o.value, label: o.label, color: o.color })),
      matches: (n, value) => n[field] === value,
    },
  };
}

// 2차 필터에서 걸러진(선택 안 된) 노드에 쓰는 공통 회색. 렌즈가 뭐든 동일하게 눈에 띄지 않아야 한다.
export const NODE_FILTER_DIM_STYLE = { borderColor: C.pale, borderWidth: 1, textColor: "var(--ink-faint)" };

// 주목도 = 중요도 × (1 − 선반영도).
// glossary "주목도" 절: 저장하지 않고 사람이 입력하지도 않는 파생 표시다. graph.json에 필드가 없다.
// 이것은 점수 합산 모델이 아니다 — 입력 두 개가 각각 그대로 보존·편집되고, 그 둘을 겹쳐 보는 뷰일 뿐이다.
export function attentionOf(n) {
  return (n.importance ?? 0.5) * (1 - (n.pricedIn ?? 0.5));
}

// 계층의 위아래 순서(시장 0 → 섹터 1 → 종목 2). 인과는 대체로 이 방향으로 흐른다.
const LEVEL_RANK = Object.fromEntries(nodeAttr("level").options.map((o) => [o.value, o.rank]));
export function levelRankOf(n) {
  return LEVEL_RANK[n.level] ?? LEVEL_RANK[nodeAttr("level").default];
}

// ── 노드 렌즈 ────────────────────────────────────────────────
// style(node) → { borderColor, borderWidth, textColor }
export const NODE_LENSES = [
  {
    id: "none",
    label: "무선택",
    // var(--line)은 배경(#fff)과 대비가 거의 없어 박스 테두리가 안 보인다 — 강조는 없애되
    // 외곽선 자체는 눈에 띄도록 var(--ink-faint)를 쓴다.
    style: () => ({ borderColor: "var(--ink-faint)", borderWidth: 1, textColor: "var(--ink)" }),
    badge: () => null,
    showTags: false,
  },
  {
    id: "importance",
    label: "중요도",
    style: (n) => {
      const t = n.importance ?? 0.5;
      return {
        borderColor: ramp(t),
        borderWidth: lerp(1, 3, t),
        textColor: t > 0.66 ? C.red : "var(--ink)",
      };
    },
    badge: (n) => (n.importance ?? 0.5).toFixed(2),
  },
  {
    id: "pricedIn",
    label: "선반영도",
    // 선반영된 노드는 흐려진다 — 이미 가격에 들어 있으면 지금 볼 가치가 낮으므로.
    style: (n) => {
      const u = 1 - (n.pricedIn ?? 0.5);
      return {
        borderColor: rampFade(u),
        borderWidth: lerp(1, 3, u),
        textColor: u < 0.25 ? "var(--ink-faint)" : "var(--ink)",
      };
    },
    badge: (n) => (n.pricedIn ?? 0.5).toFixed(2),
  },
  {
    id: "attention",
    label: "주목도(파생)",
    // 중요도 × (1 − 선반영도). 저장하지 않는 파생 표시일 뿐이며, 어떤 판단도 대체하지 않는다.
    style: (n) => {
      const t = attentionOf(n);
      return {
        borderColor: ramp(t),
        borderWidth: lerp(1, 3, t),
        textColor: t > 0.5 ? C.red : "var(--ink)",
      };
    },
    badge: (n) => attentionOf(n).toFixed(2),
  },
  categoricalNodeLens("level"),
  categoricalNodeLens("scope"),
  categoricalNodeLens("observability"),
  categoricalNodeLens("status"),
  {
    id: "category",
    label: "분류",
    // 첫 태그의 색. graph.json의 categories[].color를 쓴다(그동안 쓰이지 않던 필드).
    style: (n, ctx) => {
      const first = (n.categoryIds ?? [])[0];
      const color = ctx?.categoryColor?.[first] ?? C.pale;
      return { borderColor: color, borderWidth: 2, textColor: "var(--ink)" };
    },
    // 분류는 노드 아래 태그 칩으로 이미 읽히므로 배지를 따로 붙이지 않는다.
    badge: () => null,
    // 2차 필터 — 분류 하나를 고르면 그 분류에 속한 노드만 색으로 남고 나머지는 회색이 된다.
    // 분류는 다대다 태그라 옵션 목록이 고정된 attr.options가 아니라 graph.categories에서 나온다.
    filter: {
      optionsOf: (graph) => graph.categories.map((c) => ({ value: c.id, label: c.label, color: c.color })),
      matches: (n, value) => (n.categoryIds ?? []).includes(value),
    },
  },
];

// ── 관계 렌즈 ────────────────────────────────────────────────
// style(relation) → { stroke, strokeWidth, dash }
export const REL_LENSES = [
  {
    id: "none",
    label: "무선택",
    // 관계선 자체를 그리지 않는다 — 노드와 배치만 남기고 지도를 비운 채로 본다.
    // style은 hidden 렌즈에서 쓰이지 않지만, 다른 렌즈와 형태를 맞추려고 남겨둔다.
    hidden: true,
    style: () => ({ stroke: "transparent", strokeWidth: 0, dash: null }),
  },
  {
    id: "grade",
    label: "등급",
    style: (r) => {
      const o = optionOf(relAttr("grade"), r.grade);
      return { stroke: o.color, strokeWidth: o.width, dash: o.dash };
    },
    legend: relAttr("grade").options.map((o) => ({ label: o.label, color: o.color })),
  },
  {
    id: "stance",
    label: "입장",
    style: (r) => {
      const o = optionOf(relAttr("stance"), r.stance);
      return { stroke: o.color, strokeWidth: o.value === "mine" ? 2.5 : 1.5, dash: null };
    },
    legend: relAttr("stance").options.map((o) => ({ label: o.label, color: o.color })),
  },
  {
    id: "lag",
    label: "시차",
    style: (r) => {
      const o = optionOf(relAttr("lag"), r.lag);
      return { stroke: o.color, strokeWidth: 1.8, dash: o.value === "unknown" ? "2 4" : null };
    },
    legend: relAttr("lag").options.map((o) => ({ label: o.label, color: o.color })),
  },
  {
    id: "confidence",
    label: "확신도",
    // 확신 없는 관계는 흐리고 가늘게.
    style: (r) => {
      const t = r.confidence ?? 0.5;
      return { stroke: rampFade(t), strokeWidth: lerp(1, 2.6, t), dash: t < 0.35 ? "3 4" : null };
    },
  },
  {
    // 파생 렌즈 — 양 끝 노드의 계층과 조건 유무로 판정한다. 저장되는 속성이 아니다.
    // 극성의 "조건부" 문제는 계층을 넘는 화살표에서만 발생하므로, 조건이 비어 있는
    // 하향 교차 화살표를 경고색으로 띄워 "여기에 조건을 달아라"를 눈에 보이게 한다.
    id: "levelCross",
    label: "계층교차",
    style: (r, ctx) => {
      const a = ctx?.levelRank?.[r.source];
      const b = ctx?.levelRank?.[r.target];
      if (a == null || b == null) return { stroke: C.pale, strokeWidth: 1.2, dash: "2 4" };
      if (a === b) return { stroke: C.pale, strokeWidth: 1.2, dash: null };
      // 상향(종목 → 시장)은 극히 드물다. 금지하지 않되 눈에 띄게 해서 되묻게 한다.
      if (a > b) return { stroke: C.violet, strokeWidth: 2, dash: "2 4" };
      return (r.condition ?? "").trim()
        ? { stroke: C.blue, strokeWidth: 2, dash: null }
        : { stroke: C.red, strokeWidth: 2.5, dash: null };
    },
    legend: [
      { label: "동일계층", color: C.pale },
      { label: "교차·조건있음", color: C.blue },
      { label: "교차·조건없음", color: C.red },
      { label: "역방향", color: C.violet },
    ],
  },
];

// ── 기본값 ───────────────────────────────────────────────────
// normalize()가 옛 데이터에 빠진 속성을 채우고, 새 노드/관계를 만들 때도 쓴다.
// 배열 기본값(brokenLog)은 반드시 복사해서 내보낸다 — 그러지 않으면 모든 관계가 같은 배열
// 인스턴스를 공유해서, 한 관계에 사례를 추가하면 전부에 추가되어 버린다.
const cloneDefault = (v) => (Array.isArray(v) ? [...v] : v);
const defaultsOf = (attrs) =>
  Object.fromEntries(attrs.map((a) => [a.field, cloneDefault(a.default)]));

export function nodeDefaults() {
  return defaultsOf(NODE_ATTRS);
}
export function relDefaults() {
  return defaultsOf(REL_ATTRS);
}
