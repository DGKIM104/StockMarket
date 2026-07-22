import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import {
  ReactFlow, Background, Controls, MiniMap,
  useNodesState, useEdgesState, MarkerType,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import ImportanceNode from "./ImportanceNode";
import { loadGraph, saveGraph, newNode, normalize, makeId } from "./store";
import seed from "./graph.json";
import "./App.css";

const nodeTypes = { importance: ImportanceNode };

// 분류별로 세로 열, 그 안에서 노드를 아래로 쌓는 초기 배치.
// 태그(다대다)이므로 "첫 번째 태그"를 기준 열로 삼는다. position이 있으면 그 값을 존중.
function toFlowNodes(graph) {
  const colX = {};
  graph.categories.forEach((c, i) => { colX[c.id] = 120 + i * 300; });
  const catLabel = Object.fromEntries(graph.categories.map((c) => [c.id, c.label]));
  const countInCol = {};
  return graph.nodes.map((n) => {
    const ids = n.categoryIds ?? [];
    const primary = ids[0] ?? "_none";
    const idx = countInCol[primary] ?? 0;
    countInCol[primary] = idx + 1;
    const pos = n.position ?? { x: colX[primary] ?? 100, y: 120 + idx * 110 };
    const tags = ids.map((id) => ({ id, label: catLabel[id] ?? id }));
    return {
      id: n.id,
      type: "importance",
      position: pos,
      data: { label: n.label, desc: n.desc, importance: n.importance, tags },
    };
  });
}

function toFlowEdges(graph, selectedEdgeId) {
  return graph.relations.map((r) => {
    const on = r.id === selectedEdgeId;
    return {
      id: r.id, source: r.source, target: r.target,
      sourceHandle: r.sourceHandle ?? null, targetHandle: r.targetHandle ?? null,
      animated: false, type: "smoothstep", selected: on,
      style: { stroke: on ? "#d23f56" : "#c77d1a", strokeWidth: on ? 2.5 : 1.5 },
      markerEnd: { type: MarkerType.ArrowClosed, color: on ? "#d23f56" : "#c77d1a", width: 18, height: 18 },
    };
  });
}

export default function App() {
  const [graph, setGraph] = useState(() => loadGraph());
  const [selectedId, setSelectedId] = useState(null);       // 선택된 노드(단일 클릭)
  const [selectedEdgeId, setSelectedEdgeId] = useState(null); // 선택된 관계선
  const [saved, setSaved] = useState(true);
  const [selectMode, setSelectMode] = useState(false); // true: 드래그 = 박스 선택, false: 드래그 = 캔버스 이동
  const [multiSelectedIds, setMultiSelectedIds] = useState([]); // 박스/Shift로 다중 선택된 노드 id들

  // 이번 graph 변경이 "사용자 편집"인지 "파일에서 온 갱신"인지 구분하는 플래그.
  // 파일에서 온 갱신(HMR/초기)은 다시 저장하지 않는다(내 편집 덮어쓰기 방지).
  const dirty = useRef(false);

  // 정본 → 뷰
  const flowNodes = useMemo(() => toFlowNodes(graph), [graph]);
  const flowEdges = useMemo(() => toFlowEdges(graph, selectedEdgeId), [graph, selectedEdgeId]);
  const [nodes, setNodes, onNodesChange] = useNodesState(flowNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(flowEdges);
  useEffect(() => { setNodes(toFlowNodes(graph)); }, [graph, setNodes]);
  useEffect(() => { setEdges(toFlowEdges(graph, selectedEdgeId)); }, [graph, selectedEdgeId, setEdges]);

  // 사용자 편집이면 파일에 자동 저장
  useEffect(() => {
    if (!dirty.current) return;
    dirty.current = false;
    setSaved(false);
    saveGraph(graph).then((ok) => setSaved(ok));
  }, [graph]);

  // 경로 ②: 내가 graph.json을 편집하면 Vite HMR로 seed가 갱신됨 → 화면에 반영.
  // (사용자가 편집 중이 아닐 때만 덮어써서 작업 중 데이터가 날아가지 않게)
  useEffect(() => {
    if (import.meta.hot) {
      import.meta.hot.accept("./graph.json", (mod) => {
        if (mod?.default) {
          dirty.current = false; // 파일에서 온 갱신은 되저장하지 않음
          setGraph(normalize(structuredClone(mod.default)));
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

  // ── 정렬: 선택 노드 중 가장 위(가로)/가장 왼쪽(세로) 노드에 정렬축을 맞추고,
  //         나머지 축은 기존 순서를 유지한 채 실측 크기+간격만큼 띄워 겹치지 않게 나열한다 ──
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

    const key = axis === "horizontal" ? "y" : "x";      // 정렬축(전 노드 공통값으로 맞출 좌표)
    const spreadKey = axis === "horizontal" ? "x" : "y"; // 나열축(겹치지 않게 순서대로 배치할 좌표)
    const sizeKey = axis === "horizontal" ? "width" : "height";

    const refValue = Math.min(...selNodes.map((n) => n.position[key]));
    const ordered = [...selNodes].sort((a, b) => a.position[spreadKey] - b.position[spreadKey]);

    const nextPos = {};
    let cursor = ordered[0].position[spreadKey];
    for (const n of ordered) {
      nextPos[n.id] = { [key]: refValue, [spreadKey]: cursor };
      cursor += n[sizeKey] + ALIGN_GAP;
    }

    editGraph((g) => ({
      ...g,
      nodes: g.nodes.map((n) =>
        nextPos[n.id]
          ? { ...n, position: { ...(n.position ?? { x: 0, y: 0 }), ...nextPos[n.id] } }
          : n
      ),
    }));
  };

  // ── 사용자 편집: 정본 갱신 + dirty 표시 ──
  const editGraph = (updater) => {
    dirty.current = true;
    setGraph((g) => updater(g));
  };
  const patchNode = (id, patch) =>
    editGraph((g) => ({ ...g, nodes: g.nodes.map((n) => n.id === id ? { ...n, ...patch } : n) }));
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
  const onNodeDragStop = (_, node) => patchNode(node.id, { position: node.position });

  // ── 관계선(인과 화살표) 편집 ──
  // 추가: 핸들을 이어 놓으면 새 관계 생성 (자기 자신·중복은 무시)
  const onConnect = useCallback((c) => {
    if (!c.source || !c.target || c.source === c.target) return;
    editGraph((g) => {
      const dup = g.relations.some((r) => r.source === c.source && r.target === c.target);
      if (dup) return g;
      return {
        ...g,
        relations: [...g.relations, {
          id: makeId("rel"), source: c.source, target: c.target,
          sourceHandle: c.sourceHandle ?? null, targetHandle: c.targetHandle ?? null,
          kind: "causal",
        }],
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

  const catName = (id) => graph.categories.find((c) => c.id === id)?.label ?? "—";
  const nodeLabel = (id) => graph.nodes.find((n) => n.id === id)?.label ?? "(삭제됨)";

  return (
    <div className="layout">
      <div className={`canvas ${selectMode ? "is-select-mode" : ""}`}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={onNodeClick}
          onEdgeClick={onEdgeClick}
          onNodeDragStop={onNodeDragStop}
          onConnect={onConnect}
          onEdgesDelete={onEdgesDelete}
          onReconnect={onReconnect}
          onSelectionChange={onSelectionChange}
          edgesReconnectable
          deleteKeyCode={["Delete", "Backspace"]}
          onPaneClick={() => { setSelectedId(null); setSelectedEdgeId(null); setMultiSelectedIds([]); }}
          panOnDrag={!selectMode}
          selectionOnDrag={selectMode}
          selectionKeyCode={null}
          fitView
          fitViewOptions={{ maxZoom: 1 }}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={20} color="#e2e8f0" />
          <MiniMap pannable zoomable />
          <Controls fitViewOptions={{ maxZoom: 1 }} />
        </ReactFlow>

        <div className="toolbar">
          <button className="btn btn--primary" onClick={addNode}>+ 파라미터 추가</button>
          <button
            className={`btn ${selectMode ? "btn--active" : ""}`}
            onClick={() => { setSelectMode((v) => !v); setMultiSelectedIds([]); }}
          >
            {selectMode ? "선택 모드 끄기" : "선택 모드"}
          </button>
          {selectMode && (
            <>
              <button
                className="btn"
                disabled={multiSelectedIds.length < 2}
                onClick={() => alignSelected("horizontal")}
              >
                가로 정렬
              </button>
              <button
                className="btn"
                disabled={multiSelectedIds.length < 2}
                onClick={() => alignSelected("vertical")}
              >
                세로 정렬
              </button>
              <span className="canvas-badge__count">{multiSelectedIds.length}개 선택됨</span>
            </>
          )}
          <span className={`save-state ${saved ? "is-saved" : "is-saving"}`}>
            {saved ? "graph.json 저장됨" : "저장 중…"}
          </span>
        </div>

        <div className="canvas-badge">
          {selectMode
            ? "드래그해서 여러 파라미터 선택 · 위 정렬 버튼으로 정렬"
            : "노드 옆 점을 끌어 관계선 연결 · 선 클릭 → 오른쪽에서 삭제 · 선 끝을 끌어 연결 변경"}
        </div>
      </div>

      <aside className="inspector">
        <h1 className="inspector__title">
          {selectedEdge ? "관계 인스펙터" : "파라미터 인스펙터"}
        </h1>
        {!selected && !selectedEdge && (
          <p className="inspector__hint">
            노드를 클릭하면 편집할 수 있어요. 왼쪽 위 <b>+ 파라미터 추가</b>로 새로 만듭니다.
            관계선을 클릭하면 이 패널에서 삭제할 수 있어요.
            모든 편집은 <code>src/graph.json</code>에 자동 저장됩니다.
          </p>
        )}
        {selectedEdge && (
          <div className="inspector__body">
            <div className="field">
              <span className="field__label">관계 (인과)</span>
              <div className="field__value">
                {nodeLabel(selectedEdge.source)}
                <span className="rel-arrow"> → </span>
                {nodeLabel(selectedEdge.target)}
              </div>
              <p className="field__note">
                왼쪽 파라미터가 오른쪽 파라미터에 영향을 줍니다. 방향을 바꾸려면 캔버스에서 선 끝점을 다른 노드로 끌어 놓으세요.
              </p>
            </div>
            <button className="btn btn--danger" onClick={() => deleteRelation(selectedEdge.id)}>
              이 관계 삭제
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
              <span className="field__label">분류 (여러 개 가능)</span>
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

            <div className="field">
              <div className="field__labelrow">
                <span className="field__label">중요도</span>
                <span className="field__num">{(selected.importance ?? 0.5).toFixed(2)}</span>
              </div>
              <input
                type="range" min="0" max="1" step="0.05"
                value={selected.importance ?? 0.5}
                onChange={(e) => patchNode(selected.id, { importance: parseFloat(e.target.value) })}
              />
              <p className="field__note">
                사람이 매기는 주관적 점수. 높이면 노드가 커지고 붉어집니다.
              </p>
            </div>

            <button className="btn btn--danger" onClick={() => deleteNode(selected.id)}>
              이 파라미터 삭제
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
