// ─────────────────────────────────────────────────────────────
// 그래프 상태의 정본(source of truth) = 프로젝트 폴더의 src/graph.json
//
// 두 경로가 "같은 파일 하나"를 실시간 공유한다:
//   ① 사용자 직접(UI 편집) → saveGraph()가 파일에 되씀(dev 저장 엔드포인트)
//   ② Claude가 파일 직접 편집 → Vite HMR로 화면 자동 갱신
// localStorage/다운로드 우회로는 없앴다. Claude와 사용자가 같은 폴더를 공유하므로 파일이 곧 다리다.
// ─────────────────────────────────────────────────────────────
import seed from "./graph.json";

// import된 JSON이 최소 형태를 갖추도록 보정.
export function normalize(g) {
  const graph = g && typeof g === "object" ? g : {};
  return {
    categories: Array.isArray(graph.categories) ? graph.categories : [],
    nodes: Array.isArray(graph.nodes) ? graph.nodes : [],
    relations: Array.isArray(graph.relations) ? graph.relations : [],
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
export function newNode(graph) {
  const firstCat = graph.categories[0]?.id;
  return {
    id: makeId("key"),
    label: "새 파라미터",
    desc: "",
    categoryIds: firstCat ? [firstCat] : [],
    importance: 0.5,
  };
}
