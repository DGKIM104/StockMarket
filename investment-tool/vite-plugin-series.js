// 개발용 Vite 플러그인: 지표 시계열 DB(server/db.js)를 화면에 연다.
//
//   GET  /__series/status          → { keys: {fred, ecos}, series: [{id, first_date, last_date, count, error}] }
//   GET  /__series/data?ids=a,b    → { a: [[날짜, 값], ...], b: [...] }
//   POST /__series/fetch?ids=a,b   → 출처에서 받아 DB에 저장. 진행상황을 줄 단위 JSON(NDJSON)으로 흘려보낸다.
//   GET  /__series/stocks          → 등록 종목(지표 모양)
//   POST /__series/stocks {code, name} → 종목 등록 + 가격 받기 → { stock }
//   DELETE /__series/stocks?id=x   → 종목 삭제(목록·DB 모두)
// save-graph 플러그인과 같이 dev 서버에서만 동작한다.
import { getStatus, getPoints } from "./server/db.js";
import { fetchAll, loadEnv } from "./server/fetchAll.js";
import { loadStocks, toIndicator, addStock, removeStock } from "./server/stocks.js";

let running = false; // 동시에 두 번 받지 않게

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { try { resolve(body ? JSON.parse(body) : {}); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}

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
          if (url.pathname === "/stocks") {
            if (req.method === "GET") return sendJson(res, 200, loadStocks().map(toIndicator));
            if (req.method === "POST") {
              let stock;
              try {
                stock = await addStock(await readBody(req));
              } catch (err) {
                return sendJson(res, 400, { error: String(err.message ?? err) });
              }
              // 등록 즉시 가격을 받아 둔다 → 바로 차트에 올릴 수 있게
              await fetchAll({ ids: [stock.id] });
              return sendJson(res, 200, { stock: toIndicator(stock) });
            }
            if (req.method === "DELETE") {
              const id = url.searchParams.get("id");
              return sendJson(res, removeStock(id) ? 200 : 404, { ok: true });
            }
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
