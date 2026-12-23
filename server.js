import express from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import * as ai from "./lib/ai.js";
import { UserError } from "./lib/errors.js";
import { extractFile, extractYoutube } from "./lib/extract.js";
import { synthesize, VOICES } from "./lib/tts.js";

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const OCR_TYPES = ["application/pdf", "image/jpeg"];

export function createApp({ password = process.env.APP_PASSWORD, user = process.env.APP_USER } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({
      "Content-Security-Policy":
        "default-src 'self'; media-src 'self' blob: data:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    next();
  });

  if (password) {
    const hash = (s) => createHash("sha256").update(s).digest();
    const same = (a, b) => timingSafeEqual(hash(a), hash(b));
    const name = (s) => s.normalize("NFC").trim().toLowerCase(); // bàn phím điện thoại hay tự viết hoa
    app.use((req, res, next) => {
      const [scheme, value = ""] = (req.headers.authorization ?? "").split(" ");
      const given = Buffer.from(value, "base64").toString();
      const colon = given.indexOf(":");
      const userOk = !user || same(name(given.slice(0, colon)), name(user));
      if (scheme.toLowerCase() === "basic" && same(given.slice(colon + 1), password) && userOk) return next();
      res.set("WWW-Authenticate", 'Basic realm="Vo Noi", charset="UTF-8"').status(401).send("Cần mật khẩu.");
    });
  }

  app.use(express.static(at("./public")));
  app.use("/vendor/font", express.static(at("./node_modules/@fontsource/be-vietnam-pro")));
  app.get("/vendor/marked.js", (req, res) => res.sendFile(at("./node_modules/marked/lib/marked.esm.js")));
  app.get("/vendor/purify.js", (req, res) => res.sendFile(at("./node_modules/dompurify/dist/purify.es.mjs")));

  app.get("/api/status", (req, res) => res.json({ ai: ai.aiReady(), voices: VOICES }));

  // Chỉ nhận octet-stream / JSON: trang web khác không gửi được các kiểu này nếu chưa được CORS cho phép.
  const file = express.raw({ type: "application/octet-stream", limit: "20mb" });
  const json = express.json({ limit: "8mb" });
  const needFile = (req) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new UserError("File trống.");
    return req.body;
  };
  const needJson = (req) => {
    if (!req.body || typeof req.body !== "object") throw new UserError("Yêu cầu không hợp lệ.");
    return req.body;
  };

  app.post("/api/extract", file, async (req, res) =>
    res.json(await extractFile(String(req.query.name ?? ""), needFile(req))));
  app.post("/api/youtube", json, async (req, res) => res.json(await extractYoutube(needJson(req).url)));
  app.post("/api/tts", json, async (req, res) => res.type("audio/mpeg").send(await synthesize(needJson(req))));

  // Kết quả AI gửi về dạng NDJSON: {text} từng phần, rồi {done, data} hoặc {error}.
  const aiRoute = (work) => async (req, res) => {
    if (!ai.aiReady()) throw new UserError("Máy chủ chưa có ANTHROPIC_API_KEY nên chưa dùng được phần AI.", 503);
    const input = work.ocr ? needFile(req) : needJson(req);
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    res.type("application/x-ndjson").set({ "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
    const send = (o) => res.write(JSON.stringify(o) + "\n");
    res.flushHeaders();
    const beat = setInterval(() => res.write("\n"), 10_000); // giữ kết nối khi AI đang suy nghĩ
    try {
      const data = await work.run(input, { signal: abort.signal, onText: (text) => work.text && send({ text }) }, req);
      send({ done: true, data });
    } catch (e) {
      if (!abort.signal.aborted) send({ error: ai.explainError(e) });
    } finally {
      clearInterval(beat);
      res.end();
    }
  };
  app.post("/api/summarize", json, aiRoute({ run: ai.summarize, text: true }));
  app.post("/api/chat", json, aiRoute({ run: ai.chat, text: true }));
  app.post("/api/skill", json, aiRoute({ run: ai.learnSkill }));
  app.post("/api/exam", json, aiRoute({ run: ai.makeExam }));
  app.post("/api/grade", json, aiRoute({ run: ai.grade }));
  app.post("/api/ocr", file, aiRoute({
    ocr: true, text: true,
    run: (buffer, ctx, req) => {
      if (!OCR_TYPES.includes(req.query.type)) throw new UserError("Loại file không hợp lệ.");
      return ai.ocr(req.query.type, buffer, ctx);
    },
  }));

  app.use("/api", (req, res) => res.status(404).json({ error: "Không có chức năng này." }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof UserError) return res.status(err.status).json({ error: err.message });
    if (err.type === "entity.too.large") return res.status(413).json({ error: "File quá lớn (tối đa 20 MB)." });
    if (err.status && err.status < 500) return res.status(err.status).json({ error: "Yêu cầu không hợp lệ." });
    console.error(err);
    res.status(500).json({ error: "Máy chủ gặp lỗi." });
  });
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  // Không có mật khẩu thì chỉ máy này mở được, để người lạ không dùng khóa API của bạn.
  const host = process.env.APP_PASSWORD ? "0.0.0.0" : "127.0.0.1";
  createApp().listen(port, host, (err) => {
    if (err) throw err;
    console.log(`Vở Nói đang chạy: http://localhost:${port}`);
    if (!process.env.APP_PASSWORD) console.log("Chỉ mở được trên máy này. Đặt APP_PASSWORD để dùng từ điện thoại.");
    if (!ai.aiReady()) console.log("Chưa có ANTHROPIC_API_KEY: phần AI đang tắt.");
  });
}
