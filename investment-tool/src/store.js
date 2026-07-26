// ─────────────────────────────────────────────────────────────
// 그래프 상태의 정본(source of truth) = 프로젝트 폴더의 src/graph.json
//
// 두 경로가 "같은 파일 하나"를 실시간 공유한다:
//   ① 사용자 직접(UI 편집) → saveGraph()가 파일에 되씀(dev 저장 엔드포인트)
//   ② Claude가 파일 직접 편집 → Vite HMR로 화면 자동 갱신
// localStorage/다운로드 우회로는 없앴다. Claude와 사용자가 같은 폴더를 공유하므로 파일이 곧 다리다.
// ─────────────────────────────────────────────────────────────
import seed from "./graph.json";
import { nodeDefaults, relDefaults } from "./attributes";

// 빠진 속성만 뒤에 덧붙인다. 원래 키 순서를 보존해야 하는 이유:
//   ① graph.json을 사람이 읽으므로 id·label이 맨 앞에 남아야 한다
//   ② App.jsx가 "내가 저장한 것이 HMR로 되돌아온 것"인지를 JSON 문자열 비교로 판정하므로
//      normalize가 멱등(같은 입력 → 같은 문자열)이어야 실행취소 이력이 보존된다
function withDefaults(obj, defaults) {
  const out = { ...obj };
  for (const [k, v] of Object.entries(defaults)) {
    if (out[k] === undefined) out[k] = v;
  }
  return out;
}

// import된 JSON이 최소 형태를 갖추도록 보정.
// 속성(중요도·선반영도·등급 등)이 빠진 옛 데이터도 여기서 기본값을 받아 채워진다 —
// 속성을 새로 늘려도 graph.json을 손으로 일괄 수정할 필요가 없다. 정의는 attributes.js.
export function normalize(g) {
  const graph = g && typeof g === "object" ? g : {};
  // 기본값 객체는 항목마다 새로 만든다 — 배열 기본값을 여러 노드가 공유하면 안 되므로.
  return {
    categories: Array.isArray(graph.categories) ? graph.categories : [],
    nodes: Array.isArray(graph.nodes) ? graph.nodes.map((n) => withDefaults(n, nodeDefaults())) : [],
    relations: Array.isArray(graph.relations)
      ? graph.relations.map((r) => withDefaults(r, relDefaults()))
      : [],
  };
}

// 초기 로드: graph.json (Vite가 import로 서빙, Claude가 고치면 HMR로 갱신됨)
export function loadGraph() {
  return normalize(structuredClone(seed));
}

// 화면 편집을 파일에 되쓰기 (경로 ①). dev 서버의 저장 엔드포인트로 POST.
export async function saveGraph(graph) {
  try {
    const res = await fetch("/__save-graph", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(graph),
    });
    if (!res.ok) throw new Error(await res.text());
    return true;
  } catch (e) {
    console.warn("graph.json 저장 실패(개발 서버에서만 저장됩니다).", e);
    return false;
  }
}

export function makeId(prefix = "node") {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}

// 새 노드 기본값. 분류는 태그(다대다) — 처음엔 첫 분류 하나만 붙임.
// 속성 기본값은 attributes.js가 정한다(검토상태는 "미검토"로 시작 — 아직 판단하지 않았으므로).
export function newNode(graph) {
  const firstCat = graph.categories[0]?.id;
  return {
    id: makeId("key"),
    label: "새파라미터", // 노드명에는 띄어쓰기를 넣지 않는다
    desc: "",
    categoryIds: firstCat ? [firstCat] : [],
    ...nodeDefaults(),
  };
}

// 새 관계 기본값. 등급은 "경험적"으로 시작한다 —
// 근거를 달지 않고 방금 그은 화살표는 통계적 직감에 불과하다는 뜻이고, 그게 가장 정직한 기본값이다.
export function newRelation({ source, target, sourceHandle = null, targetHandle = null }) {
  return {
    id: makeId("rel"),
    source,
    target,
    sourceHandle,
    targetHandle,
    kind: "causal",
    ...relDefaults(),
  };
}
