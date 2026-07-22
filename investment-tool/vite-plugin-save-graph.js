// 개발용 Vite 플러그인: 화면 편집을 src/graph.json 파일에 되쓴다.
//
// 브라우저는 로컬 파일을 직접 못 쓰므로, 개발 서버에 작은 저장 엔드포인트를 연다.
//   POST /__save-graph  { body: graph JSON }  → src/graph.json 덮어씀
// 이 플러그인은 dev 서버에서만 동작한다(프로덕션 빌드에는 없음).
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const GRAPH_PATH = join(__dirname, "src", "graph.json");

export default function saveGraphPlugin() {
  return {
    name: "save-graph",
    configureServer(server) {
      server.middlewares.use("/__save-graph", (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        let body = "";
        req.on("data", (chunk) => { body += chunk; });
        req.on("end", async () => {
          try {
            // 유효한 JSON인지 확인 후 예쁘게 저장
            const parsed = JSON.parse(body);
            await writeFile(GRAPH_PATH, JSON.stringify(parsed, null, 2) + "\n", "utf8");
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: String(err) }));
          }
        });
      });
    },
  };
}
