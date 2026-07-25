# investment-tool 코드 점검 및 버그 분석 리포트

- **점검 일시**: 2026-07-25
- **대상 프로젝트**: `c:\Works\StockMarket\investment-tool`
- **점검 항목**: React Flow 그래프 노드/엣지 편집 상태 관리, 이벤트 핸들러, 정렬 알고리즘, Linter 경고

---

## 1. 종합 점검 결과 요약

| 번호 | 구분 | 영향도 | 관련 파일 | 주요 내용 |
| :--- | :--- | :--- | :--- | :--- |
| **BUG-01** | 기능 버그 | 🚨 **Critical** | `src/App.jsx` | `Delete`/`Backspace` 키로 노드 삭제 시 `graph.json` 정본 미반영 및 유령 관계선 발생 |
| **BUG-02** | 계산 버그 | ⚠️ **High** | `src/App.jsx` | 다중 선택 정렬(`alignSelected`) 시 역방향 좌표 계산 오류로 노드 겹침 현상 |
| **BUG-03** | 상태 버그 | ⚠️ **Medium** | `src/App.jsx` | 관계선 드래그 취소 시 `connectStartRef` 미초기화로 연결 방향 꼬임 현상 |
| **BUG-04** | 컴포넌트 버그 | ⚠️ **Medium** | `src/ImportanceNode.jsx` | 동일 노드 내 Handle ID 중복으로 관계선 바인딩 오류 가능성 |
| **LINT-01** | 코드 품질 | 💡 **Low** | `src/App.jsx` | 미사용 Import (`seed`) 및 미사용 변수 (`catName`) 존재 |

---

## 2. 세부 버그 점검 내역

### BUG-01. 🚨 [Critical] 키보드(`Delete`/`Backspace`) 노드 삭제 시 정본 미반영

* **위치**: [`src/App.jsx:L362`](file:///c:/Works/StockMarket/investment-tool/src/App.jsx#L362)
* **원인**:
  `<ReactFlow>` 컴포넌트에 `deleteKeyCode={["Delete", "Backspace"]}` 및 `onEdgesDelete`만 전달되어 있으며, **`onNodesDelete` 이벤트 핸들러가 누락**되어 있습니다.
* **증상**:
  1. 노드를 선택하고 `Delete` 또는 `Backspace` 키를 누르면 React Flow의 로컬 `nodes` 상태에서만 삭제되어 화면에서 잠시 사라집니다.
  2. 그러나 정본 상태(`graph`)를 변경하는 `editGraph`가 호출되지 않으므로 `src/graph.json` 파일에 삭제가 반영되지 않습니다.
  3. 페이지를 새로고침하거나 다른 노드를 편집하여 `graph` 상태 변경이 트리거되면 삭제되었던 노드가 다시 복구됩니다.
  4. 삭제했던 노드와 연결되어 있던 관계선(Relations) 데이터가 삭제되지 않고 잔재하여 유령 엣지(Orphan Edge)가 발생합니다.

---

### BUG-02. ⚠️ [High] 다중 노드 선택 후 가로/세로 정렬 시 좌표 계산 오류 (노드 겹침)

* **위치**: [`src/App.jsx:L174-L178`](file:///c:/Works/StockMarket/investment-tool/src/App.jsx#L174-L178)
* **원인**:
  `alignSelected` 함수에서 가장 위에 있는 기준 노드(`refNode`)보다 왼쪽에 위치한 노드들의 위치 좌표를 계산하는 역방향 루프(Backward Loop) 계산식이 잘못되었습니다.
  ```javascript
  // [현재 구현된 코드 - 오류]
  for (let i = refIdx - 1; i >= 0; i--) {
    cursor -= ordered[i + 1][sizeKey] + ALIGN_GAP; // ❌ 배치 대상(ordered[i])이 아닌 우측 노드(ordered[i+1])의 크기를 차감함
    nextPos[ordered[i].id] = { [key]: refValue, [spreadKey]: cursor };
  }
  ```
* **증상**:
  노드별 텍스트 길이가 달라 너비(`width`)가 서로 다른 노드 여러 개를 선택하고 **가로 정렬** 또는 **세로 정렬**을 실행할 경우, 기준 노드 좌측(또는 상단) 노드들의 위치 좌표가 자신의 실제 크기를 반영하지 못하여 **노드가 서로 겹치거나 간격이 불일치하는 현상**이 발생합니다.

---

### BUG-03. ⚠️ [Medium] 관계선 드래그 취소 후 `connectStartRef` 상태 오염

* **위치**: [`src/App.jsx:L282-L313`](file:///c:/Works/StockMarket/investment-tool/src/App.jsx#L282-L313)
* **원인**:
  노드 핸들에서 선을 끌 때 `onConnectStart`가 실행되어 `connectStartRef.current`에 시작 노드 정보가 기록됩니다. 그러나 사용자가 캔버스 빈 공간에 드롭하여 드래그를 취소했을 때 이를 리셋하는 `onConnectEnd` 핸들러가 없습니다.
* **증상**:
  연결 드래그를 취소한 후, 다음 번에 새로운 노드 연결을 시도할 때 `connectStartRef`에 과거 취소했던 노드의 정보가 남아 있어 source/target 노드가 의도치 않게 반대로 교체되거나 연결 방향이 꼬이는 현상이 발생할 수 있습니다.

---

### BUG-04. ⚠️ [Medium] `ImportanceNode.jsx` 내 Handle ID 중복 문제

* **위치**: [`src/ImportanceNode.jsx:L25-L42`](file:///c:/Works/StockMarket/investment-tool/src/ImportanceNode.jsx#L25-L42)
* **원인**:
  상/하/좌/우 위치에 `source` 및 `target` 핸들이 배치되어 있으나, 동일 위치의 두 핸들이 같은 `id`(`"t"`, `"l"`, `"r"`, `"b"`)를 공유하고 있습니다.
  ```jsx
  <Handle type="source" position={Position.Top} id="t" />
  <Handle type="target" position={Position.Top} id="t" />
  ```
* **증상**:
  React Flow 규격상 단일 노드 내부의 Handle ID는 고유(Unique)해야 합니다. ID가 동일할 경우 React Flow 내부에서 DOM 또는 핸들 조회 시 `source` 핸들 대신 `target` 핸들이 선택되는 등 엣지 바인딩 및 재연결(Reconnect) 동작 시 오작동을 유발할 수 있습니다.

---

### LINT-01. 💡 [Low] Linter 경고 (미사용 import 및 변수)

* **위치**: [`src/App.jsx:L9`](file:///c:/Works/StockMarket/investment-tool/src/App.jsx#L9), [`src/App.jsx:L341`](file:///c:/Works/StockMarket/investment-tool/src/App.jsx#L341)
* **원인**:
  - Line 9: `import seed from "./graph.json";` (불필요한 임포트)
  - Line 341: `const catName = ...` (선언 후 참조되지 않는 헬퍼 함수)

---

## 3. 권장 수정 가이드

### 1) `src/App.jsx` 수정안

```javascript
// 1. onNodesDelete 추가
const onNodesDelete = useCallback((deleted) => {
  const ids = new Set(deleted.map((n) => n.id));
  editGraph((g) => ({
    ...g,
    nodes: g.nodes.filter((n) => !ids.has(n.id)),
    relations: g.relations.filter((r) => !ids.has(r.source) && !ids.has(r.target)),
  }));
  setSelectedId(null);
}, []);

// 2. alignSelected 역방향 루프 좌표 계산 수정
for (let i = refIdx - 1; i >= 0; i--) {
  cursor -= ordered[i][sizeKey] + ALIGN_GAP; // ✅ ordered[i][sizeKey] 차감
  nextPos[ordered[i].id] = { [key]: refValue, [spreadKey]: cursor };
}

// 3. onConnectEnd 초기화 핸들러 추가
const onConnectEnd = useCallback(() => {
  connectStartRef.current = null;
}, []);

// 4. ReactFlow 속성 추가
<ReactFlow
  ...
  onNodesDelete={onNodesDelete}
  onConnectEnd={onConnectEnd}
/>
```

### 2) `src/ImportanceNode.jsx` 수정안

```jsx
// Handle ID 고유화
<Handle type="source" position={Position.Top} id="t-src" />
<Handle type="target" position={Position.Top} id="t-tgt" />
<Handle type="source" position={Position.Left} id="l-src" />
<Handle type="target" position={Position.Left} id="l-tgt" />
<Handle type="source" position={Position.Right} id="r-src" />
<Handle type="target" position={Position.Right} id="r-tgt" />
<Handle type="source" position={Position.Bottom} id="b-src" />
<Handle type="target" position={Position.Bottom} id="b-tgt" />
```

---

## 4. 결론

현재 앱의 빌드(`npm run build`)는 정상 통과하지만, 실사용 시 **키보드 삭제 기능 비정상 동작**, **정렬 시 노드 겹침**, **관계선 연결 방향 오류** 등 핵심 인터랙션 및 상태 보존에 직결된 이슈가 존재합니다. 

상기 리포트에 명시된 수정 가이드를 적용하면 안정적으로 작동하는 툴을 구축할 수 있습니다.
