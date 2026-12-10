import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import {
  ReactFlow, Background, Controls, MiniMap,
  useNodesState, useEdgesState, MarkerType,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import ImportanceNode from "./ImportanceNode";
import { loadGraph, saveGraph, newNode, newRelation, normalize, makeId } from "./store";
import {
  NODE_ATTRS, REL_ATTRS, NODE_LENSES, REL_LENSES, attentionOf, levelRankOf, NODE_FILTER_DIM_STYLE,
} from "./attributes";
// 값은 store.js가 읽으므로 여기선 쓰지 않지만, 지우면 안 된다 —
// Vite HMR의 import.meta.hot.accept()는 "직접 import한 의존"만 받을 수 있어서,
// 이 import가 없으면 아래 accept("./graph.json")이 바인딩되지 않고 경로 ②가
// 화면 갱신 대신 전체 새로고침으로 퇴화한다(편집 중 상태·실행취소 이력 소실).
// oxlint-disable-next-line no-unused-vars
import seed from "./graph.json"; // eslint-disable-line no-unused-vars
import "./App.css";

const nodeTypes = { importance: ImportanceNode };

// 인스펙터 표시 방식. 지도(캔버스)를 넓게 쓰고 싶을 때 패널을 접을 수 있게 한다.
//  always — 오른쪽에 고정. 캔버스와 자리를 나눠 쓴다(기존 동작).
//  auto   — 노드/관계선을 고를 때만 캔버스 위에 떠서 나타난다. 캔버스 폭이 변하지 않아
//           선택할 때마다 지도가 흔들리지 않는다.
//  hidden — 표시하지 않는다. 선택은 되지만 편집칸은 뜨지 않는다.
const INSPECTOR_MODES = [
  { id: "always", label: "항상표시" },
  { id: "auto", label: "자동숨김" },
  { id: "hidden", label: "항상숨김" },
];
// 보는 방식일 뿐 데이터가 아니므로 렌즈와 마찬가지로 graph.json에는 저장하지 않는다.
// 다만 새로고침마다 되돌아오면 성가시므로 브라우저에만 남긴다.
const INSPECTOR_MODE_KEY = "investment-tool:inspectorMode";
function loadInspectorMode() {
  try {
    const v = localStorage.getItem(INSPECTOR_MODE_KEY);
    return INSPECTOR_MODES.some((m) => m.id === v) ? v : "always";
  } catch {
    return "always"; // 저장소가 막힌 환경(사생활 보호 모드 등)에서도 화면은 떠야 한다
  }
}

// 분류별로 세로 열, 그 안에서 노드를 아래로 쌓는 초기 배치.
// 태그(다대다)이므로 "첫 번째 태그"를 기준 열로 삼는다. position이 있으면 그 값을 존중.
//
// 색·굵기는 활성 노드 렌즈(lens)가 정한다 — 노드는 스스로 무엇을 강조할지 판단하지 않는다.
// 한 번에 렌즈 하나만 활성이므로 시각 채널이 충돌할 수 없다(glossary "Layer" 절).
//
// 2차 필터(filterValue)는 렌즈 위에 얹는 추가 선택이다 — 렌즈의 근거 속성값 하나를 고르면
// 그 값에 해당하는 노드만 렌즈 색을 그대로 받고, 나머지는 전부 공통 회색(NODE_FILTER_DIM_STYLE)으로
// 가라앉는다. 렌즈 자체를 바꾸는 게 아니라 "지금 이 렌즈에서 한 그룹만 도드라져 보이게" 하는 것뿐이다.
function toFlowNodes(graph, lens, filterValue) {
  const colX = {};
  graph.categories.forEach((c, i) => { colX[c.id] = 120 + i * 300; });
  const catLabel = Object.fromEntries(graph.categories.map((c) => [c.id, c.label]));
  // 분류 렌즈가 쓰는 색. graph.json의 categories[].color가 여기서 처음 실제로 쓰인다.
  const ctx = { categoryColor: Object.fromEntries(graph.categories.map((c) => [c.id, c.color])) };
  const countInCol = {};
  return graph.nodes.map((n) => {
    const ids = n.categoryIds ?? [];
    const primary = ids[0] ?? "_none";
    const idx = countInCol[primary] ?? 0;
    countInCol[primary] = idx + 1;
    const pos = n.position ?? { x: colX[primary] ?? 100, y: 120 + idx * 110 };
    const tags = lens.showTags === false ? [] : ids.map((id) => ({ id, label: catLabel[id] ?? id }));
    const dimmed = filterValue != null && lens.filter && !lens.filter.matches(n, filterValue);
    return {
      id: n.id,
      type: "importance",
      position: pos,
      data: {
        label: n.label,
        desc: n.desc,
        tags,
        visual: dimmed ? NODE_FILTER_DIM_STYLE : lens.style(n, ctx),
        badge: dimmed ? null : (lens.badge ? lens.badge(n) : null),
      },
    };
  });
}

// 핸들 id 규약: 같은 위치에 "<위치>-src"(source 타입)와 "<위치>-tgt"(target 타입)가 겹쳐 있다.
// 엣지의 sourceHandle에는 반드시 -src, targetHandle에는 반드시 -tgt가 들어가야 한다 —
// 타입이 어긋난 핸들을 가리키면 React Flow가 그 엣지를 아예 그리지 않고 화살표가 조용히 사라진다.
const asSourceHandle = (h) => (h ? h.replace(/-tgt$/, "-src") : null);
const asTargetHandle = (h) => (h ? h.replace(/-src$/, "-tgt") : null);

// 선의 색·굵기·형태는 활성 관계 렌즈가 정한다. 기본 렌즈("등급")에서
// 정의적=굵은 실선 / 구조적=실선 / 경험적=파선 / 내러티브적=점선으로 갈린다.
function toFlowEdges(graph, selectedEdgeId, lens) {
  // "무선택" 렌즈는 관계선 자체를 그리지 않는다 — 데이터는 그대로, 화면만 비운다.
  if (lens.hidden) return [];
  // "계층 교차" 렌즈가 양 끝 노드의 계층을 봐야 하므로 함께 넘긴다.
  const ctx = { levelRank: Object.fromEntries(graph.nodes.map((n) => [n.id, levelRankOf(n)])) };
  return graph.relations.map((r) => {
    const on = r.id === selectedEdgeId;
    const v = lens.style(r, ctx);
    const stroke = on ? "#d23f56" : v.stroke;
    const strokeWidth = on ? Math.max(2.5, v.strokeWidth) : v.strokeWidth;
    return {
      id: r.id, source: r.source, target: r.target,
      // 타입을 바로잡아 그린다 — 이미 잘못 저장된 관계도 보이게 하려고(그리지 않으면 원인을 찾을 수 없다).
      sourceHandle: asSourceHandle(r.sourceHandle), targetHandle: asTargetHandle(r.targetHandle),
      animated: false, type: "smoothstep", selected: on,
      style: { stroke, strokeWidth, strokeDasharray: v.dash ?? undefined },
      markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 18, height: 18 },
    };
  });
}

// 인스펙터 입력칸. attributes.js의 속성 정의 하나를 받아 종류에 맞는 편집기를 그린다.
// 속성을 표에 한 줄 추가하면 이 함수가 입력칸을 자동으로 만들어준다.
//
// 설명문은 화면에 넣지 않는다 — 이 툴은 혼자 쓰므로 매번 읽을 일이 없는 문장이
// 입력칸 사이를 늘려 훑는 속도만 떨어뜨린다. 각 속성이 무슨 뜻이고 어떤 값을
// 골라야 하는지는 Docs/glossary.md가 정본이다("인스펙터" 절에 화면과 1:1 대조표).
function AttrField({ attr, value, onChange }) {
  if (attr.kind === "ordinal") {
    const v = value ?? attr.default;
    return (
      <div className="field">
        <div className="field__labelrow">
          <span className="field__label">{attr.label}</span>
          <span className="field__num">{v.toFixed(2)}</span>
        </div>
        <input
          type="range" min="0" max="1" step="0.05"
          value={v}
          onChange={(e) => onChange(parseFloat(e.target.value))}
        />
      </div>
    );
  }
  if (attr.kind === "categorical") {
    return (
      <div className="field">
        <span className="field__label">{attr.label}</span>
        <select
          className="field__input"
          value={value ?? attr.default}
          onChange={(e) => onChange(e.target.value)}
        >
          {attr.options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>
    );
  }
  if (attr.kind === "text") {
    return (
      <div className="field">
        <span className="field__label">{attr.label}</span>
        <textarea
          className="field__input field__input--area"
          value={value ?? ""}
          placeholder="예) 실질금리가 오를 때만 / 연착륙 국면에서만"
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    );
  }
  return null; // kind: "log"은 전용 UI가 따로 있다
}

// active: 셸에서 이 화면이 보이는 중인지. 숨겨진 동안엔 전역 단축키(Ctrl+Z, Delete)를 꺼서
//         다른 화면에서 누른 키가 안 보이는 관계도를 고치지 않게 한다.
// focusRequest: { id, n } — 지표차트에서 "관계도에서보기"로 넘어올 때 이 노드를 선택하고 화면 중앙에 맞춘다.
export default function App({ active = true, focusRequest = null }) {
  const [graph, setGraph] = useState(() => loadGraph());
  const [selectedId, setSelectedId] = useState(null);       // 선택된 노드(단일 클릭)
  const [selectedEdgeId, setSelectedEdgeId] = useState(null); // 선택된 관계선
  const [saved, setSaved] = useState(true);
  const [selectMode, setSelectMode] = useState(false); // true: 드래그 = 박스 선택, false: 드래그 = 캔버스 이동
  const [multiSelectedIds, setMultiSelectedIds] = useState([]); // 박스/Shift로 다중 선택된 노드 id들

  // 활성 렌즈(Layer). 노드 렌즈 하나 + 관계 렌즈 하나만 켜진다.
  // 렌즈는 화면을 보는 방식일 뿐 데이터가 아니므로 graph.json에 저장하지 않는다.
  const [nodeLensId, setNodeLensId] = useState(NODE_LENSES[0].id);
  // REL_LENSES[0]은 "무선택"(선을 끔)이라 기본값으로 삼지 않는다 — 기본은 "등급".
  const [relLensId, setRelLensId] = useState("grade");
  const nodeLens = NODE_LENSES.find((l) => l.id === nodeLensId) ?? NODE_LENSES[0];
  const relLens = REL_LENSES.find((l) => l.id === relLensId) ?? REL_LENSES[0];

  // 2차 필터 — 노드 렌즈의 근거 속성값 하나를 골라, 그 값의 노드만 색으로 남기고 나머지는 회색으로 가라앉힌다.
  // 렌즈마다 값 종류가 다르므로 렌즈를 바꾸면 함께 비운다(다른 렌즈의 값이 남아있으면 뜻이 안 맞는다).
  const [nodeFilterValue, setNodeFilterValue] = useState(null);
  const changeNodeLens = (id) => { setNodeLensId(id); setNodeFilterValue(null); };
  const nodeFilterOptions = nodeLens.filter ? nodeLens.filter.optionsOf(graph) : null;

  const [inspectorMode, setInspectorMode] = useState(loadInspectorMode);
  useEffect(() => {
    try { localStorage.setItem(INSPECTOR_MODE_KEY, inspectorMode); } catch { /* 저장 못 해도 동작엔 지장 없음 */ }
  }, [inspectorMode]);

  // 이번 graph 변경이 "사용자 편집"인지 "파일에서 온 갱신"인지 구분하는 플래그.
  // 파일에서 온 갱신(HMR/초기)은 다시 저장하지 않는다(내 편집 덮어쓰기 방지).
  const dirty = useRef(false);

  // 실행취소/다시실행: 편집 직전의 graph 스냅샷을 쌓아둔다.
  // undo 시 현재 상태를 redo 스택으로 옮기고, redo 스택 맨 위를 undo 스택으로 옮기는 식으로 왕복한다.
  const undoStack = useRef([]);
  const redoStack = useRef([]);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const syncHistoryFlags = () => {
    setCanUndo(undoStack.current.length > 0);
    setCanRedo(redoStack.current.length > 0);
  };

  // 정본 → 뷰
  const flowNodes = useMemo(
    () => toFlowNodes(graph, nodeLens, nodeFilterValue),
    [graph, nodeLens, nodeFilterValue],
  );
  const flowEdges = useMemo(
    () => toFlowEdges(graph, selectedEdgeId, relLens),
    [graph, selectedEdgeId, relLens],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState(flowNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(flowEdges);
  useEffect(
    () => { setNodes(toFlowNodes(graph, nodeLens, nodeFilterValue)); },
    [graph, nodeLens, nodeFilterValue, setNodes],
  );
  useEffect(() => {
    setEdges(toFlowEdges(graph, selectedEdgeId, relLens));
  }, [graph, selectedEdgeId, relLens, setEdges]);

  // 내가 마지막으로 저장한 내용의 직렬화 값. saveGraph → 파일 변경 → HMR로 되돌아오는
  // 갱신을 "외부(Claude 등)에서 고친 갱신"과 구분해, 되돌아온 것이면 실행취소 이력을 지우지 않는다.
  const lastSavedJson = useRef(null);

  // 사용자 편집이면 파일에 자동 저장
  useEffect(() => {
    if (!dirty.current) return;
    dirty.current = false;
    setSaved(false);
    const json = JSON.stringify(graph);
    lastSavedJson.current = json;
    saveGraph(graph).then((ok) => setSaved(ok));
  }, [graph]);

  // 경로 ②: 내가 graph.json을 편집하면 Vite HMR로 seed가 갱신됨 → 화면에 반영.
  // (사용자가 편집 중이 아닐 때만 덮어써서 작업 중 데이터가 날아가지 않게)
  useEffect(() => {
    if (import.meta.hot) {
      import.meta.hot.accept("./graph.json", (mod) => {
        if (mod?.default) {
          dirty.current = false; // 파일에서 온 갱신은 되저장하지 않음
          const incoming = normalize(structuredClone(mod.default));
          // 방금 내가 저장한 내용이 그대로 되돌아온 것이면(자기 자신의 저장 반영) 이력을 보존.
          // 그 외(Claude 등 외부 편집)에는 별개 이력이므로 초기화.
          if (JSON.stringify(incoming) !== lastSavedJson.current) {
            undoStack.current = []; redoStack.current = []; syncHistoryFlags();
          }
          setGraph(incoming);
        }
      });
    }
  }, []);

  const selected = graph.nodes.find((n) => n.id === selectedId) || null;
  const selectedEdge = graph.relations.find((r) => r.id === selectedEdgeId) || null;
  const onNodeClick = useCallback((_, node) => {
    setSelectedId(node.id); setSelectedEdgeId(null); setMultiSelectedIds([]);
  }, []);
  const onEdgeClick = useCallback((_, edge) => { setSelectedEdgeId(edge.id); setSelectedId(null); }, []);

  // 박스/Shift 다중 선택: 2개 이상이면 인스펙터의 단일 선택은 비우고 정렬 도구를 노출
  const onSelectionChange = useCallback(({ nodes: sel }) => {
    console.log("[align] selectionChange", JSON.stringify(sel.map((n) => ({ id: n.id, position: n.position }))));
    if (sel.length >= 2) {
      setMultiSelectedIds(sel.map((n) => n.id));
      setSelectedId(null);
      setSelectedEdgeId(null);
    } else {
      setMultiSelectedIds([]);
    }
  }, []);

  // 노드 사이 간격 — 대략 "글자 3개" 폭(라벨 폰트 13px 기준)
  const ALIGN_GAP = 40;

  // ── 정렬: 선택 노드 중 가장 위(y가 가장 작은) 노드를 기준으로 나머지 노드의 정렬축 좌표를 맞추고,
  //         나열축은 기존 순서를 유지한 채 실측 크기+간격만큼 띄워 겹치지 않게 배치한다 ──
  const alignSelected = (axis) => {
    if (multiSelectedIds.length < 2) return;
    // 실측 크기(measured)가 있는 렌더 상태(nodes)에서 가져온다. 크기 미측정 시 대략값으로 대체.
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const selNodes = graph.nodes
      .filter((n) => multiSelectedIds.includes(n.id))
      .map((n) => ({
        id: n.id,
        position: n.position ?? { x: 0, y: 0 },
        width: byId[n.id]?.measured?.width ?? 140,
        height: byId[n.id]?.measured?.height ?? 44,
      }));
    console.log("[align] start", axis, "input:", JSON.stringify(selNodes.map((n) => ({ id: n.id, position: n.position }))));

    const key = axis === "horizontal" ? "y" : "x";      // 정렬축(전 노드 공통값으로 맞출 좌표)
    const spreadKey = axis === "horizontal" ? "x" : "y"; // 나열축(겹치지 않게 순서대로 배치할 좌표)
    const sizeKey = axis === "horizontal" ? "width" : "height";

    // 기준 노드 = 항상 화면상 "가장 위(y가 가장 작은)" 노드. 정렬축(axis)이 가로든 세로든
    // 이 노드는 절대 움직이지 않고, 나머지 노드가 이 노드의 정렬축 좌표에 맞춰 재배치된다.
    // y값이 동点이면 x가 가장 작은 노드를 우선한다 — "누가 기준인지"가 항상 결정적이도록.
    const refNode = selNodes.reduce((min, n) => {
      if (n.position.y < min.position.y) return n;
      if (n.position.y === min.position.y && n.position.x < min.position.x) return n;
      return min;
    }, selNodes[0]);
    const refValue = refNode.position[key];
    const ordered = [...selNodes].sort((a, b) => a.position[spreadKey] - b.position[spreadKey]);
    const refIdx = ordered.findIndex((n) => n.id === refNode.id);

    const nextPos = { [refNode.id]: { [key]: refValue, [spreadKey]: refNode.position[spreadKey] } };
    let cursor = refNode.position[spreadKey];
    for (let i = refIdx + 1; i < ordered.length; i++) {
      cursor += ordered[i - 1][sizeKey] + ALIGN_GAP;
      nextPos[ordered[i].id] = { [key]: refValue, [spreadKey]: cursor };
    }
    cursor = refNode.position[spreadKey];
    for (let i = refIdx - 1; i >= 0; i--) {
      // 좌표는 노드의 좌상단 기준 — 왼쪽/위로 놓을 때는 "지금 배치할 노드"의 크기만큼 더 물러나야
      // 그 노드의 오른쪽/아래 끝이 앞 노드와 정확히 ALIGN_GAP만큼 떨어진다.
      cursor -= ordered[i][sizeKey] + ALIGN_GAP;
      nextPos[ordered[i].id] = { [key]: refValue, [spreadKey]: cursor };
    }

    console.log("[align] result", axis, "ref:", refNode.id, "refValue:", refValue,
      "output:", JSON.stringify(nextPos));

    editGraph((g) => ({
      ...g,
      nodes: g.nodes.map((n) =>
        nextPos[n.id]
          ? { ...n, position: { ...(n.position ?? { x: 0, y: 0 }), ...nextPos[n.id] } }
          : n
      ),
    }));
  };

  // ── 사용자 편집: 정본 갱신 + dirty 표시 + 실행취소 이력 기록 ──
  const editGraph = (updater) => {
    dirty.current = true;
    setGraph((g) => {
      const next = updater(g);
      if (next !== g) {
        undoStack.current.push(g);
        redoStack.current = [];
        syncHistoryFlags();
      }
      return next;
    });
  };

  const undo = useCallback(() => {
    if (undoStack.current.length === 0) return;
    setGraph((g) => {
      const prev = undoStack.current.pop();
      redoStack.current.push(g);
      dirty.current = true;
      syncHistoryFlags();
      return prev;
    });
    setSelectedId(null); setSelectedEdgeId(null); setMultiSelectedIds([]);
  }, []);

  const redo = useCallback(() => {
    if (redoStack.current.length === 0) return;
    setGraph((g) => {
      const next = redoStack.current.pop();
      undoStack.current.push(g);
      dirty.current = true;
      syncHistoryFlags();
      return next;
    });
    setSelectedId(null); setSelectedEdgeId(null); setMultiSelectedIds([]);
  }, []);

  // Ctrl+Z / Ctrl+Shift+Z(또는 Ctrl+Y)로 실행취소/다시실행.
  // 입력창(텍스트 편집) 안에서는 브라우저 기본 되돌리기를 방해하지 않도록 건너뛴다.
  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [undo, redo, active]);

  // 지표차트에서 넘어온 노드 이동 요청. 숨겨졌다 막 보이는 순간엔 React Flow가 아직 크기를 0으로
  // 알고 있으므로, 크기를 다시 잰 뒤(다음 프레임 이후)에 맞춘다.
  const flow = useRef(null);
  useEffect(() => {
    if (!focusRequest) return undefined;
    setSelectedId(focusRequest.id); setSelectedEdgeId(null); setMultiSelectedIds([]);
    const t = setTimeout(() => {
      flow.current?.fitView({ nodes: [{ id: focusRequest.id }], maxZoom: 1.2, duration: 400 });
    }, 80);
    return () => clearTimeout(t);
  }, [focusRequest]);
  const patchNode = (id, patch) =>
    editGraph((g) => ({ ...g, nodes: g.nodes.map((n) => n.id === id ? { ...n, ...patch } : n) }));
  const patchRelation = (id, patch) =>
    editGraph((g) => ({
      ...g,
      relations: g.relations.map((r) => r.id === id ? { ...r, ...patch } : r),
    }));

  // 깨진 사례 로그 — 이 화살표가 실제로 어긋난 날짜와 이유를 쌓는다.
  // 이게 쌓이면서 경험적·내러티브적 화살표의 확신도가 조정되고, 지도가 교과서에서 나의 경험으로 바뀐다.
  const addBreak = (relId) => {
    const today = new Date().toISOString().slice(0, 10);
    editGraph((g) => ({
      ...g,
      relations: g.relations.map((r) =>
        r.id === relId
          ? { ...r, brokenLog: [...(r.brokenLog ?? []), { id: makeId("brk"), date: today, note: "" }] }
          : r
      ),
    }));
  };
  const patchBreak = (relId, breakId, note) =>
    editGraph((g) => ({
      ...g,
      relations: g.relations.map((r) =>
        r.id === relId
          ? { ...r, brokenLog: (r.brokenLog ?? []).map((b) => (b.id === breakId ? { ...b, note } : b)) }
          : r
      ),
    }));
  const removeBreak = (relId, breakId) =>
    editGraph((g) => ({
      ...g,
      relations: g.relations.map((r) =>
        r.id === relId ? { ...r, brokenLog: (r.brokenLog ?? []).filter((b) => b.id !== breakId) } : r
      ),
    }));
  // 태그(분류) 토글 — 있으면 빼고 없으면 더함 (다대다)
  const toggleCategory = (id, catId) =>
    editGraph((g) => ({
      ...g,
      nodes: g.nodes.map((n) => {
        if (n.id !== id) return n;
        const ids = n.categoryIds ?? [];
        const next = ids.includes(catId) ? ids.filter((x) => x !== catId) : [...ids, catId];
        return { ...n, categoryIds: next };
      }),
    }));
  const addNode = () =>
    editGraph((g) => ({ ...g, nodes: [...g.nodes, newNode(g)] }));
  const deleteNode = (id) => {
    editGraph((g) => ({
      ...g,
      nodes: g.nodes.filter((n) => n.id !== id),
      relations: g.relations.filter((r) => r.source !== id && r.target !== id),
    }));
    setSelectedId(null);
  };
  // 삭제(Delete 키): React Flow가 알려준 노드들을 정본에서 제거.
  // 이게 없으면 화면(nodes)에서만 지워지고 graph.json은 그대로여서 새로고침 시 되살아난다.
  // 딸린 관계선도 함께 지워야 없는 노드를 가리키는 유령 관계가 남지 않는다.
  const onNodesDelete = useCallback((deleted) => {
    const ids = new Set(deleted.map((n) => n.id));
    editGraph((g) => ({
      ...g,
      nodes: g.nodes.filter((n) => !ids.has(n.id)),
      relations: g.relations.filter((r) => !ids.has(r.source) && !ids.has(r.target)),
    }));
    setSelectedId(null); setMultiSelectedIds([]);
  }, []);
  const onNodeDragStop = (_, node, dragged) => {
    console.log("[align] nodeDragStop", JSON.stringify({ id: node.id, position: node.position, multiSelectedIds }));
    // 다중 선택 상태로 여러 노드를 함께 끌었으면, 끌린 노드 전체(dragged) 위치를 한 번에 반영.
    const moved = dragged && dragged.length > 1 ? dragged : [node];
    const posById = Object.fromEntries(moved.map((n) => [n.id, n.position]));
    editGraph((g) => ({
      ...g,
      nodes: g.nodes.map((n) => (posById[n.id] ? { ...n, position: posById[n.id] } : n)),
    }));
  };

  // ── 관계선(인과 화살표) 편집 ──
  // 드래그를 "시작"한 핸들을 기억해둔다 — 같은 지점에 source/target 핸들이 겹쳐 있어서
  // xyflow가 넘겨주는 onConnect의 source/target이 실제 드래그 시작 노드와 반대로 잡힐 수 있기 때문.
  // (화살표는 항상 "먼저 선택(드래그 시작)한 노드 → 나중에 선택(드롭)한 노드"로 향해야 한다.)
  const connectStartRef = useRef(null);
  const onConnectStart = useCallback((_, { nodeId, handleId }) => {
    connectStartRef.current = { nodeId, handleId };
  }, []);
  // 드래그가 어떻게 끝나든(빈 곳에 놓아 취소해도) 시작 정보를 비운다.
  // 남겨두면 다음 연결에서 옛 nodeId가 우연히 c.target과 맞아떨어져 방향이 뒤집힐 수 있다.
  // (성공 시엔 onConnect가 먼저 읽고 비우므로, 여기서 또 비워도 안전하다.)
  const onConnectEnd = useCallback(() => { connectStartRef.current = null; }, []);

  // 추가: 핸들을 이어 놓으면 새 관계 생성 (자기 자신·중복은 무시)
  const onConnect = useCallback((c) => {
    const start = connectStartRef.current;
    connectStartRef.current = null;

    // 드래그 시작 노드를 source로, 반대쪽을 target으로 — c.source/c.target의 순서가 아니라
    // 실제로 마우스를 누른 시작점(start.nodeId) 기준으로 방향을 정한다.
    let source = c.source, target = c.target, sourceHandle = c.sourceHandle, targetHandle = c.targetHandle;
    if (start && start.nodeId === c.target) {
      source = c.target; target = c.source;
      // 핸들도 함께 넘겨야 하는데, id를 그대로 맞바꾸면 타입이 어긋난다(source 자리에 -tgt 핸들이 들어감).
      // 그러면 관계는 저장되지만 화살표가 화면에 그려지지 않는다. 위치는 유지하고 타입만 뒤집는다.
      sourceHandle = asSourceHandle(c.targetHandle);
      targetHandle = asTargetHandle(c.sourceHandle);
    }

    if (!source || !target || source === target) return;
    editGraph((g) => {
      const dup = g.relations.some((r) => r.source === source && r.target === target);
      if (dup) return g;
      return {
        ...g,
        relations: [...g.relations, newRelation({ source, target, sourceHandle, targetHandle })],
      };
    });
  }, []);

  // 삭제(버튼): 특정 관계 하나 제거
  const deleteRelation = (id) => {
    editGraph((g) => ({ ...g, relations: g.relations.filter((r) => r.id !== id) }));
    setSelectedEdgeId(null);
  };
  // 삭제(Delete 키): React Flow가 알려준 것들을 정본에서 제거
  const onEdgesDelete = useCallback((deleted) => {
    const ids = new Set(deleted.map((e) => e.id));
    editGraph((g) => ({ ...g, relations: g.relations.filter((r) => !ids.has(r.id)) }));
    setSelectedEdgeId(null);
  }, []);

  // 연결 변경: 기존 선의 끝점을 다른 노드로 옮김
  const onReconnect = useCallback((oldEdge, conn) => {
    if (!conn.source || !conn.target || conn.source === conn.target) return;
    editGraph((g) => ({
      ...g,
      relations: g.relations.map((r) =>
        r.id === oldEdge.id
          ? { ...r, source: conn.source, target: conn.target,
              sourceHandle: conn.sourceHandle ?? null, targetHandle: conn.targetHandle ?? null }
          : r
      ),
    }));
  }, []);

  const nodeLabel = (id) => graph.nodes.find((n) => n.id === id)?.label ?? "(삭제됨)";

  // 자동 숨김일 때는 고를 것이 있을 때만 뜬다. 고정일 때는 아무것도 고르지 않아도 떠 있어야
  // "노드를 클릭하세요" 안내가 보인다.
  const inspectorDocked = inspectorMode === "always";
  const inspectorOpen =
    inspectorDocked || (inspectorMode === "auto" && Boolean(selected || selectedEdge));

  return (
    <div className={`layout ${inspectorDocked ? "" : "layout--full"}`}>
      <div
        className={
          `canvas ${selectMode ? "is-select-mode" : ""}` +
          (!inspectorDocked && inspectorOpen ? " is-panel-open" : "")
        }
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={onNodeClick}
          onEdgeClick={onEdgeClick}
          onNodeDragStop={onNodeDragStop}
          onConnectStart={onConnectStart}
          onConnect={onConnect}
          onConnectEnd={onConnectEnd}
          onNodesDelete={onNodesDelete}
          onEdgesDelete={onEdgesDelete}
          onReconnect={onReconnect}
          onSelectionChange={onSelectionChange}
          edgesReconnectable
          deleteKeyCode={active ? ["Delete", "Backspace"] : null}
          onInit={(inst) => { flow.current = inst; }}
          onPaneClick={() => { setSelectedId(null); setSelectedEdgeId(null); setMultiSelectedIds([]); }}
          panOnDrag={!selectMode}
          selectionOnDrag={selectMode}
          selectionKeyCode={null}
          multiSelectionKeyCode={selectMode ? ["Shift", "Meta", "Control"] : null}
          nodesDraggable
          fitView
          fitViewOptions={{ maxZoom: 1 }}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={20} color="#e2e8f0" />
          <MiniMap pannable zoomable />
          <Controls fitViewOptions={{ maxZoom: 1 }} />
        </ReactFlow>

        <div className="toolbar">
          <button className="btn btn--primary" onClick={addNode}>+파라미터추가</button>
          <button className="btn" disabled={!canUndo} onClick={undo} title="실행취소(Ctrl+Z)">
            ↶실행취소
          </button>
          <button className="btn" disabled={!canRedo} onClick={redo} title="다시실행(Ctrl+Shift+Z)">
            ↷다시실행
          </button>
          <button
            className={`btn ${selectMode ? "btn--active" : ""}`}
            onClick={() => { setSelectMode((v) => !v); setMultiSelectedIds([]); }}
          >
            {selectMode ? "선택모드끄기" : "선택모드"}
          </button>
          {selectMode && (
            <>
              <button
                className="btn"
                disabled={multiSelectedIds.length < 2}
                onClick={() => alignSelected("horizontal")}
              >
                가로정렬
              </button>
              <button
                className="btn"
                disabled={multiSelectedIds.length < 2}
                onClick={() => alignSelected("vertical")}
              >
                세로정렬
              </button>
              <span className="canvas-badge__count">{multiSelectedIds.length}개 선택됨</span>
            </>
          )}
          <span className={`save-state ${saved ? "is-saved" : "is-saving"}`}>
            {saved ? "저장됨" : "저장중…"}
          </span>

          {/* 렌즈(Layer) 전환. 같은 지도를 다른 관점으로 볼 뿐, 아무것도 지우지 않는다.
              한 번에 노드 렌즈 하나 + 관계 렌즈 하나만 활성이므로 시각 채널이 충돌하지 않는다.
              툴바와 같은 줄에 둔다 — 캔버스(노드 표시 공간)를 세로로 잠식하지 않기 위해. */}
          <div className="lensbar">
            <label className="lensbar__row">
              <span className="lensbar__label">노드렌즈</span>
              <select
                className="field__input lensbar__select"
                value={nodeLensId}
                onChange={(e) => changeNodeLens(e.target.value)}
              >
                {NODE_LENSES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
            </label>
            {/* 2차 필터 — 이 렌즈의 근거 속성값 중 하나를 고르면 그 값의 노드만 색으로 남고
                나머지는 회색이 된다. 값 종류가 없는 렌즈(중요도 등 순서형)에는 뜨지 않는다. */}
            {nodeFilterOptions && (
              <label className="lensbar__row">
                <span className="lensbar__label">2차필터</span>
                <select
                  className="field__input lensbar__select"
                  value={nodeFilterValue ?? ""}
                  onChange={(e) => setNodeFilterValue(e.target.value || null)}
                >
                  <option value="">전체</option>
                  {nodeFilterOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="lensbar__row">
              <span className="lensbar__label">관계렌즈</span>
              <select
                className="field__input lensbar__select"
                value={relLensId}
                onChange={(e) => setRelLensId(e.target.value)}
              >
                {REL_LENSES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
            </label>
            {/* 범례는 렌즈별로 나눠 보여준다 — 섞으면 어느 쪽 색인지 알 수 없다.
                순서형 렌즈(중요도·선반영도·확신도)는 연속 색이라 범례가 없다. */}
            {(nodeLens.legend || relLens.legend) && (
              <div className="lensbar__legend">
                {[["노드", nodeLens.legend], ["관계", relLens.legend]].map(([tag, legend]) =>
                  legend ? (
                    <div className="lensbar__legendrow" key={tag}>
                      <span className="lensbar__legendtag">{tag}</span>
                      {legend.map((g) => (
                        <span className="lensbar__key" key={`${g.label}-${g.color}`}>
                          <i className="lensbar__swatch" style={{ background: g.color }} />
                          {g.label}
                        </span>
                      ))}
                    </div>
                  ) : null
                )}
              </div>
            )}
          </div>

          {/* 인스펙터 표시 방식. 렌즈와 달리 "무엇을 보느냐"가 아니라 "패널이 자리를 차지하느냐"의
              문제라 렌즈 바와 나눠 둔다. */}
          <div className="viewbar">
            <label className="lensbar__row">
              <span className="lensbar__label">인스펙터</span>
              <select
                className="field__input lensbar__select"
                value={inspectorMode}
                onChange={(e) => setInspectorMode(e.target.value)}
              >
                {INSPECTOR_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
          </div>
        </div>

        <div className="canvas-badge">
          {selectMode
            ? "드래그해서 여러 파라미터 선택 · 위 정렬 버튼으로 정렬"
            : "노드 옆 점을 끌어 관계선 연결 · 선 클릭 → 오른쪽에서 삭제 · 선 끝을 끌어 연결 변경"}
        </div>
      </div>

      {/* 고정(always)일 때만 그리드의 한 열을 차지한다. 자동 숨김일 때는 캔버스 위에 떠서
          캔버스 폭을 건드리지 않는다 — 선택할 때마다 지도가 좌우로 밀리면 위치 감각을 잃는다. */}
      <aside
        className={
          `inspector ${inspectorDocked ? "inspector--docked" : "inspector--float"}` +
          (inspectorOpen ? "" : " inspector--hidden")
        }
      >
        <div className="inspector__titlerow">
          <h1 className="inspector__title">
            {selectedEdge ? "관계인스펙터" : "파라미터인스펙터"}
          </h1>
          {!inspectorDocked && (
            <button
              className="btn btn--mini"
              title="닫기(선택해제)"
              onClick={() => { setSelectedId(null); setSelectedEdgeId(null); }}
            >
              ×
            </button>
          )}
        </div>
        {!selected && !selectedEdge && (
          <p className="inspector__hint">선택없음</p>
        )}
        {selectedEdge && (
          <div className="inspector__body">
            <div className="field">
              <span className="field__label">관계(인과)</span>
              <div className="field__value">
                {nodeLabel(selectedEdge.source)}
                <span className="rel-arrow"> → </span>
                {nodeLabel(selectedEdge.target)}
              </div>
            </div>

            {/* 관계는 "법칙"이 아니라 "검증 대상 가설"로 다룬다 — 등급·조건·시차·입장을 달아 반증 가능하게 만든다. */}
            {REL_ATTRS.filter((a) => a.kind !== "log").map((attr) => (
              <AttrField
                key={attr.field}
                attr={attr}
                value={selectedEdge[attr.field]}
                onChange={(v) => patchRelation(selectedEdge.id, { [attr.field]: v })}
              />
            ))}

            <div className="field">
              <div className="field__labelrow">
                <span className="field__label">깨진사례</span>
                <button className="btn btn--mini" onClick={() => addBreak(selectedEdge.id)}>
                  +오늘날짜로추가
                </button>
              </div>
              {(selectedEdge.brokenLog ?? []).length === 0 ? (
                <div className="field__value field__value--empty">없음</div>
              ) : (
                <div className="breaklog">
                  {(selectedEdge.brokenLog ?? []).map((b) => (
                    <div className="breaklog__row" key={b.id}>
                      <span className="breaklog__date">{b.date}</span>
                      <input
                        className="field__input breaklog__note"
                        value={b.note}
                        placeholder="무엇이 어떻게 어긋났는지"
                        onChange={(e) => patchBreak(selectedEdge.id, b.id, e.target.value)}
                      />
                      <button
                        className="btn btn--mini"
                        title="사례삭제"
                        onClick={() => removeBreak(selectedEdge.id, b.id)}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button className="btn btn--danger" onClick={() => deleteRelation(selectedEdge.id)}>
              관계삭제
            </button>
          </div>
        )}
        {selected && (
          <div className="inspector__body">
            <div className="field">
              <span className="field__label">이름</span>
              <input
                className="field__input"
                value={selected.label}
                onChange={(e) => patchNode(selected.id, { label: e.target.value })}
              />
            </div>

            <div className="field">
              <span className="field__label">분류(여러개가능)</span>
              <div className="tag-picker">
                {graph.categories.map((c) => {
                  const on = (selected.categoryIds ?? []).includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`tag-toggle ${on ? "is-on" : ""}`}
                      onClick={() => toggleCategory(selected.id, c.id)}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="field">
              <span className="field__label">설명</span>
              <textarea
                className="field__input field__input--area"
                value={selected.desc ?? ""}
                placeholder="이 파라미터가 왜 중요한지 메모"
                onChange={(e) => patchNode(selected.id, { desc: e.target.value })}
              />
            </div>

            {/* 속성 입력칸은 attributes.js의 표를 훑어 자동 생성된다.
                속성을 한 줄 추가하면 입력칸과 렌즈가 함께 생긴다. */}
            {NODE_ATTRS.map((attr) => (
              <AttrField
                key={attr.field}
                attr={attr}
                value={selected[attr.field]}
                onChange={(v) => patchNode(selected.id, { [attr.field]: v })}
              />
            ))}

            {/* 중요도 × (1 − 선반영도). 저장하지 않는 파생 값이라 배경으로만 구분한다. */}
            <div className="field field--derived">
              <div className="field__labelrow">
                <span className="field__label">주목도(파생)</span>
                <span className="field__num">{attentionOf(selected).toFixed(2)}</span>
              </div>
            </div>

            <button className="btn btn--danger" onClick={() => deleteNode(selected.id)}>
              파라미터삭제
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
