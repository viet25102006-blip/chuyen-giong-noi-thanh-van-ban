// Máy chủ Claude API giả cho kiểm thử: ghi lại yêu cầu và trả về nội dung định sẵn theo dạng SSE.
import { createServer } from "node:http";

export async function startMock(reply) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw);
    requests.push({ headers: req.headers, body });
    const r = reply(body);
    if (r.status) {
      res.writeHead(r.status, { "content-type": "application/json" });
      return res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "mock" } }));
    }
    const { text, stop = "end_turn", delay = 0 } = r;
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    for (const part of text.match(/[\s\S]{1,40}/g) ?? []) {
      if (delay) await new Promise((ok) => setTimeout(ok, delay));
      send("content_block_delta", { index: 0, delta: { type: "text_delta", text: part } });
    }
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 9 } });
    send("message_stop", {});
    res.end();
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close() };
}
