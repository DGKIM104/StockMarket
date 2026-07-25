import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import {
  ReactFlow, Background, Controls, MiniMap,
  useNodesState, useEdgesState, MarkerType,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import ImportanceNode from "./ImportanceNode";
import { loadGraph, saveGraph, newNode, normalize, makeId } from "./store";
// 값은 store.js가 읽으므로 여기선 쓰지 않지만, 지우면 안 된다 —
// Vite HMR의 import.meta.hot.accept()는 "직접 import한 의존"만 받을 수 있어서,
// 이 import가 없으면 아래 accept("./graph.json")이 바인딩되지 않고 경로 ②가
// 화면 갱신 대신 전체 새로고침으로 퇴화한다(편집 중 상태·실행취소 이력 소실).
// oxlint-disable-next-line no-unused-vars
import seed from "./graph.json"; // eslint-disable-line no-unused-vars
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
  const flowNodes = useMemo(() => toFlowNodes(graph), [graph]);
  const flowEdges = useMemo(() => toFlowEdges(graph, selectedEdgeId), [graph, selectedEdgeId]);
  const [nodes, setNodes, onNodesChange] = useNodesState(flowNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(flowEdges);
  useEffect(() => { setNodes(toFlowNodes(graph)); }, [graph, setNodes]);
  useEffect(() => { setEdges(toFlowEdges(graph, selectedEdgeId)); }, [graph, selectedEdgeId, setEdges]);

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
    const onKeyDown = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [undo, redo]);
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
      sourceHandle = c.targetHandle; targetHandle = c.sourceHandle;
    }

    if (!source || !target || source === target) return;
    editGraph((g) => {
      const dup = g.relations.some((r) => r.source === source && r.target === target);
      if (dup) return g;
      return {
        ...g,
        relations: [...g.relations, {
          id: makeId("rel"), source, target,
          sourceHandle: sourceHandle ?? null, targetHandle: targetHandle ?? null,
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
          onConnectStart={onConnectStart}
          onConnect={onConnect}
          onConnectEnd={onConnectEnd}
          onNodesDelete={onNodesDelete}
          onEdgesDelete={onEdgesDelete}
          onReconnect={onReconnect}
          onSelectionChange={onSelectionChange}
          edgesReconnectable
          deleteKeyCode={["Delete", "Backspace"]}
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
          <button className="btn btn--primary" onClick={addNode}>+ 파라미터 추가</button>
          <button className="btn" disabled={!canUndo} onClick={undo} title="실행취소 (Ctrl+Z)">
            ↶ 실행취소
          </button>
          <button className="btn" disabled={!canRedo} onClick={redo} title="다시실행 (Ctrl+Shift+Z)">
            ↷ 다시실행
          </button>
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
