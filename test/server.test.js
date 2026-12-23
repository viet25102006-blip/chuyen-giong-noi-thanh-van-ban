import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { startMock } from "./mock-anthropic.js";
import { createApp } from "../server.js";
import { unxml, youtubeId } from "../lib/extract.js";
import { escapeXml } from "../lib/tts.js";

let mock, server, base, reply;
const listen = (app) => new Promise((ok) => { const s = app.listen(0, "127.0.0.1", () => ok(s)); });

before(async () => {
  mock = await startMock((body) => reply(body));
  process.env.ANTHROPIC_API_KEY = "test";
  process.env.ANTHROPIC_BASE_URL = mock.url;
  server = await listen(createApp({ password: "" }));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); mock.close(); });

const upload = async (path, body) =>
  fetch(base + path, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body });
const post = (path, body) =>
  fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const lines = async (res) => (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const fixture = (n) => readFile(new URL(`./fixtures/${n}`, import.meta.url));

for (const ext of ["docx", "doc", "pdf"])
  test(`đọc file .${ext} tiếng Việt`, async () => {
    const { text } = await (await upload(`/api/extract?name=mau.${ext.toUpperCase()}`, await fixture(`mau.${ext}`))).json();
    for (const s of ["Quang hợp diễn ra ở lục lạp", "Đường glucôzơ & ôxi <1>"]) assert.ok(text.includes(s), text);
  });

test("đọc file .pptx đúng thứ tự trang", async () => {
  const { text } = await (await upload("/api/extract?name=a.pptx", await fixture("mau.pptx"))).json();
  assert.equal(text, "Trang một: Quang hợp & hô hấp\n\nTrang hai: Lục lạp");
});

test("PDF scan được báo cần nhận dạng chữ; file hỏng và file lạ báo lỗi rõ", async () => {
  assert.deepEqual(await (await upload("/api/extract?name=s.pdf", await fixture("scan.pdf"))).json(), { needsOcr: true });
  for (const [name, msg] of [["a.pdf", /Không đọc được/], ["a.docx", /Không đọc được/], ["a.exe", /Chưa hỗ trợ/]]) {
    const res = await upload(`/api/extract?name=${name}`, "rác");
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, msg);
  }
});

test("link YouTube", () => {
  assert.equal(unxml("We&#39;re &amp; &quot;b&quot;"), "We're & \"b\"");
  for (const u of ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3", "https://youtu.be/dQw4w9WgXcQ?si=x", "m.youtube.com/shorts/dQw4w9WgXcQ", "https://www.youtube.com/watch?list=a&v=dQw4w9WgXcQ"])
    assert.equal(youtubeId(u), "dQw4w9WgXcQ");
  for (const u of ["https://evil.com/watch?v=dQw4w9WgXcQ", "abc", undefined, "https://youtu.be/short"]) assert.throws(() => youtubeId(u));
});

test("giọng đọc: kiểm tra đầu vào và thoát ký tự XML", async () => {
  assert.equal(escapeXml("a < b & c > d\u0001"), "a &lt; b &amp; c &gt; d ");
  const ok = { text: "a", voice: "vi-VN-HoaiMyNeural" };
  for (const bad of [{ text: "" }, { voice: "x'/>" }, { rate: 9 }, { rate: "1' x='" }, { text: "a".repeat(3001) }])
    assert.equal((await post("/api/tts", { ...ok, ...bad })).status, 400);
});

test("tóm tắt trả chữ dần rồi báo xong", async () => {
  reply = () => ({ text: "Ý chính: quang hợp diễn ra ở lục lạp của tế bào thực vật." });
  const out = await lines(await post("/api/summarize", { title: 'A"<x>', text: "nội dung", mode: "key", length: "short" }));
  assert.ok(out.length > 2 && out.at(-1).done);
  assert.equal(out.slice(0, -1).map((o) => o.text).join(""), reply().text);
  const { body, headers } = mock.requests.at(-1);
  assert.equal(body.model, "claude-opus-5-6");
  assert.equal(body.fallbacks, "default");
  assert.match(headers["anthropic-beta"], /server-side-fallback-2026-07-01/);
  assert.match(body.messages[0].content, /<tai_lieu ten="Ax">/);
});

test("lỗi từ AI: từ chối, bị cắt, sai khóa", async () => {
  const ask = async () => (await lines(await post("/api/chat", { messages: [{ role: "user", content: "hi" }] }))).at(-1);
  reply = () => ({ text: "", stop: "refusal" });
  assert.match((await ask()).error, /từ chối/);
  reply = () => ({ text: "abc", stop: "max_tokens" });
  assert.match((await ask()).error, /quá dài/);
  reply = () => ({ status: 401 });
  assert.match((await ask()).error, /Khóa API/);
});

const q = (o) => ({ section: "", type: "choice", prompt: "Hỏi?", options: ["a", "b"], correct: [0], answer: "", explanation: "", points: 1, answer_source: "file", needs_figure: false, ...o });

test("tạo đề: gửi cả hai file, loại câu hỏng", async () => {
  reply = () => ({ text: JSON.stringify({ title: "Đề 1", duration_minutes: 45, questions: [q(), q({ correct: [5] }), q({ correct: [] }), q({ type: "short", options: [], correct: [], answer: "4" })] }) });
  const { data } = (await lines(await post("/api/exam", { mode: "original", exam: "ĐỀ-GỐC", answers: "ĐÁP-ÁN" }))).at(-1);
  assert.equal(data.questions.length, 2);
  assert.equal(data.skipped, 2);
  const { body } = mock.requests.at(-1);
  assert.match(body.messages[0].content, /ĐỀ-GỐC[\s\S]*ĐÁP-ÁN/);
  assert.equal(body.output_config.format.type, "json_schema");
  assert.match((await lines(await post("/api/exam", { mode: "original", exam: "x" }))).at(-1).error, /file đáp án/);
});

test("chấm bài: giới hạn điểm, báo lỗi khi thiếu câu", async () => {
  const items = [{ id: 0, points: 2 }, { id: 3, points: 1 }];
  reply = () => ({ text: JSON.stringify({ results: [{ id: 3, score: -1, feedback: "" }, { id: 0, score: 99, feedback: "tốt" }] }) });
  assert.deepEqual((await lines(await post("/api/grade", { items }))).at(-1).data.results.map((r) => r.score), [2, 0]);
  reply = () => ({ text: JSON.stringify({ results: [] }) });
  assert.match((await lines(await post("/api/grade", { items }))).at(-1).error, /thiếu câu/);
});

test("trợ lý nhận kỹ năng và tài liệu", async () => {
  reply = () => ({ text: "ok" });
  await lines(await post("/api/chat", { messages: [{ role: "user", content: "hi" }], skills: [{ name: "KN", instructions: "QUY-TẮC" }], docs: [{ title: "TL", text: "NỘI-DUNG" }] }));
  assert.match(mock.requests.at(-1).body.system, /QUY-TẮC[\s\S]*NỘI-DUNG/);
});

test("mật khẩu chặn cả trang và API", async () => {
  const s = await listen(createApp({ password: "bí mật" }));
  const url = `http://127.0.0.1:${s.address().port}`;
  const auth = (p) => ({ headers: { Authorization: "Basic " + Buffer.from(`ai:${p}`).toString("base64") } });
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(`${url}/api/status`, auth("sai"))).status, 401);
  assert.equal((await fetch(`${url}/api/status`, auth("bí mật"))).status, 200);
  s.close();
});

test("tên đăng nhập, nếu đặt, phải đúng", async () => {
  const s = await listen(createApp({ password: "mk", user: "Bạn A" }));
  const status = async (u, p) => (await fetch(`http://127.0.0.1:${s.address().port}/api/status`, { headers: { Authorization: "Basic " + Buffer.from(`${u}:${p}`).toString("base64") } })).status;
  assert.equal(await status("bạn a ", "mk"), 200);
  assert.equal(await status("khác", "mk"), 401);
  assert.equal(await status("Bạn A", "sai"), 401);
  s.close();
});

test("API từ chối kiểu dữ liệu mà trang web khác có thể gửi lén", async () => {
  const res = await fetch(`${base}/api/chat`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: '{"messages":[]}' });
  assert.equal(res.status, 400);
});
