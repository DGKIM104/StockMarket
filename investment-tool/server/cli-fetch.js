// npm run fetch            → 모든 지표 증분 갱신
// npm run fetch -- kr_10y us_10y → 지정한 지표만
import { fetchAll } from "./fetchAll.js";

const ids = process.argv.slice(2);
const mark = { ok: "✔", skip: "–", error: "✖" };

const summary = await fetchAll({
  ids: ids.length ? ids : undefined,
  onProgress: (e) => {
    if (e.status === "start") return;
    const tail = e.status === "ok" ? `${e.count}건` : e.message;
    console.log(`${mark[e.status]} ${e.label.padEnd(16)} ${tail}`);
  },
});
console.log(`\n완료: 성공 ${summary.ok} · 건너뜀 ${summary.skip} · 실패 ${summary.error}`);
process.exitCode = summary.error ? 1 : 0;
