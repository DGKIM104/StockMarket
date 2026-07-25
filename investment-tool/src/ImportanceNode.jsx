import { Handle, Position } from "@xyflow/react";

// 파라미터(노드) 커스텀 렌더.
// 중요도(importance)는 "테두리 색·굵기"로만 강조한다.
//   크기·폰트 크기는 일정하게 유지 — 덜 중요한 노드도 똑같이 읽혀야 하므로.
export default function ImportanceNode({ data, selected }) {
  const hot = data.importance ?? 0.5;         // 0~1

  const borderColor = `hsl(${lerp(215, 353, hot)}, ${lerp(15, 72, hot)}%, ${lerp(60, 55, hot)}%)`;
  const textColor   = hot > 0.66 ? "#d23f56" : "var(--ink)";
  const borderWidth = lerp(1, 3, hot);        // 중요할수록 테두리 굵게 (유일한 강조 수단)

  return (
    <div
      className="imp-node"
      style={{
        borderColor,
        borderWidth,
        boxShadow: selected ? `0 0 0 2px ${borderColor}44` : undefined,
      }}
      title={data.desc}
    >
      {/* 사방에 연결점을 두어 어느 방향으로든 관계선을 그을 수 있게 한다.
          핸들에서 끌어다 다른 노드에 놓으면 관계(인과)가 생긴다.
          같은 자리에 source/target이 겹치지만 id는 서로 달라야 한다 —
          React Flow는 노드 안에서 핸들을 id로 찾으므로, 겹치면 재연결 시 엉뚱한 핸들이 잡힌다. */}
      <Handle type="source" position={Position.Top} id="t-src" />
      <Handle type="target" position={Position.Top} id="t-tgt" />
      <Handle type="source" position={Position.Left} id="l-src" />
      <Handle type="target" position={Position.Left} id="l-tgt" />
      <div className="imp-node__label" style={{ color: textColor }}>
        {data.label}
      </div>
      {data.tags?.length > 0 && (
        <div className="imp-node__tags">
          {data.tags.map((t) => (
            <span className="imp-node__tag" key={t.id}>{t.label}</span>
          ))}
        </div>
      )}
      <Handle type="source" position={Position.Right} id="r-src" />
      <Handle type="target" position={Position.Right} id="r-tgt" />
      <Handle type="source" position={Position.Bottom} id="b-src" />
      <Handle type="target" position={Position.Bottom} id="b-tgt" />
    </div>
  );
}

function lerp(a, b, t) {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}
