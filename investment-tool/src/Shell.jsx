// 화면 전환 셸: 왼쪽 사이드바 메뉴 + 오른쪽 본문.
//
// - 현재 화면은 주소의 해시(#/graph, #/chart)와 맞춰 둔다 → 새로고침·뒤로가기에도 같은 화면.
// - 사이드바는 접을 수 있다(« 버튼 / Ctrl+B). 접힌 상태는 localStorage에 남겨 다음에도 유지.
// - 화면을 바꿔도 이전 화면은 언마운트하지 않고 숨기기만 한다 → 관계도의 줌·선택·실행취소 이력이 살아 있다.
//   단, 처음 방문하기 전에는 만들지 않는다(숨겨진 채 생기면 React Flow가 크기 0으로 fitView 해버린다).
import { useEffect, useState, useCallback } from "react";
import App from "./App.jsx";
import ChartPage from "./ChartPage.jsx";
import "./shell.css";

const PAGES = [
  { id: "graph", label: "관계도", icon: "◇" },
  { id: "chart", label: "지표차트", icon: "∿" },
];
const COLLAPSE_KEY = "shell.sidebarCollapsed";

const pageFromHash = () => {
  const id = window.location.hash.replace(/^#\/?/, "");
  return PAGES.some((p) => p.id === id) ? id : PAGES[0].id;
};

export default function Shell() {
  const [page, setPage] = useState(pageFromHash);
  const [visited, setVisited] = useState(() => new Set([pageFromHash()]));
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; }
  });
  // 지표차트에서 "관계도에서보기"를 누르면 관계도가 이 노드로 이동한다. n은 같은 노드를 다시 눌러도 반응하게.
  const [focusRequest, setFocusRequest] = useState(null);

  const go = useCallback((id) => {
    setPage(id);
    setVisited((v) => (v.has(id) ? v : new Set(v).add(id)));
    if (window.location.hash !== `#/${id}`) window.location.hash = `/${id}`;
  }, []);

  useEffect(() => {
    const onHash = () => go(pageFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [go]);

  useEffect(() => {
    try { localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0"); } catch { /* 저장 못 해도 동작엔 지장 없음 */ }
  }, [collapsed]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setCollapsed((c) => !c);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openNode = useCallback((nodeId) => {
    go("graph");
    setFocusRequest({ id: nodeId, n: Date.now() });
  }, [go]);

  return (
    <div className={`shell ${collapsed ? "shell--collapsed" : ""}`}>
      <nav className="sidebar" aria-label="화면">
        <button
          className="sidebar__toggle"
          onClick={() => setCollapsed((c) => !c)}
          title={collapsed ? "메뉴펼치기(Ctrl+B)" : "메뉴접기(Ctrl+B)"}
          aria-expanded={!collapsed}
        >
          {collapsed ? "☰" : "«"}
        </button>
        {!collapsed && PAGES.map((p) => (
          <button
            key={p.id}
            className={`sidebar__item ${page === p.id ? "is-active" : ""}`}
            onClick={() => go(p.id)}
            aria-current={page === p.id ? "page" : undefined}
          >
            <span className="sidebar__icon" aria-hidden>{p.icon}</span>
            {p.label}
          </button>
        ))}
      </nav>
      <main className="shell__main">
        {visited.has("graph") && (
          <div className="shell__page" hidden={page !== "graph"}>
            <App active={page === "graph"} focusRequest={focusRequest} />
          </div>
        )}
        {visited.has("chart") && (
          <div className="shell__page" hidden={page !== "chart"}>
            <ChartPage active={page === "chart"} onOpenNode={openNode} />
          </div>
        )}
      </main>
    </div>
  );
}
