// 개발용 Vite 플러그인: 지표 시계열 DB(server/db.js)를 화면에 연다.
//
//   GET  /__series/status          → { keys: {fred, ecos}, series: [{id, first_date, last_date, count, error}] }
//   GET  /__series/data?ids=a,b    → { a: [[날짜, 값], ...], b: [...] }
//   POST /__series/fetch?ids=a,b   → 출처에서 받아 DB에 저장. 진행상황을 줄 단위 JSON(NDJSON)으로 흘려보낸다.
// save-graph 플러그인과 같이 dev 서버에서만 동작한다.
import { getStatus, getPoints } from "./server/db.js";
import { fetchAll, loadEnv } from "./server/fetchAll.js";

let running = false; // 동시에 두 번 받지 않게

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

export default function seriesPlugin() {
  return {
    name: "series",
    configureServer(server) {
      server.middlewares.use("/__series", async (req, res) => {
        const url = new URL(req.url, "http://x");
        const ids = url.searchParams.get("ids")?.split(",").filter(Boolean);
        try {
          if (req.method === "GET" && url.pathname === "/status") {
            const env = loadEnv();
            return sendJson(res, 200, {
              keys: { fred: Boolean(env.FRED_API_KEY), ecos: Boolean(env.ECOS_API_KEY) },
              running,
              series: getStatus(),
            });
          }
          if (req.method === "GET" && url.pathname === "/data") {
            const out = {};
            for (const id of ids ?? []) out[id] = getPoints(id);
            return sendJson(res, 200, out);
          }
          if (req.method === "POST" && url.pathname === "/fetch") {
            if (running) return sendJson(res, 409, { error: "이미 갱신 중" });
            running = true;
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
            res.setHeader("Cache-Control", "no-cache");
            const write = (o) => res.write(JSON.stringify(o) + "\n");
            try {
              const summary = await fetchAll({ ids, onProgress: write });
              write({ status: "done", summary });
            } finally {
              running = false;
              res.end();
            }
            return;
          }
          sendJson(res, 404, { error: "not found" });
        } catch (err) {
          if (!res.headersSent) sendJson(res, 500, { error: String(err.message ?? err) });
          else res.end();
        }
      });
    },
  };
}
