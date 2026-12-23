import { findPassages } from "./text.js";
import { $, h, icon, renderMd, toast, busy, post, askAi, readFile, baseName, ACCEPT, db, newId } from "./util.js";
import * as P from "./player.js";
import { initExam } from "./exam.js";

const { player, settings } = P;
let docs = [], skills = [];

/* ---------- Chuyển mục ---------- */

const TABS = ["doc", "tailieu", "tomtat", "thi", "troly"];
const go = (tab) => { location.hash = tab; };
function route() {
  const tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "doc";
  for (const t of TABS) $(`#${t}`).hidden = t !== tab;
  for (const a of document.querySelectorAll("nav a"))
    a.getAttribute("href") === `#${tab}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  $("main").scrollTop = 0;
  if (tab === "troly") scrollChat();
}
addEventListener("hashchange", route);

/* ---------- Đọc thành tiếng ---------- */

const area = $("#read-text"), view = $("#read-view");
let readTitle = "", loadedText = null;

function setText(text, title = "") {
  P.load("", "");
  area.value = text;
  readTitle = title;
  loadedText = null;
  editMode();
}
function editMode() {
  view.hidden = $("#read-edit").hidden = true;
  area.hidden = $("#read-mic").hidden = false;
  $("#read-count").textContent = area.value ? `${area.value.length.toLocaleString("vi")} ký tự` : "";
}
function listen() {
  if (!area.value.trim()) return toast("Chưa có văn bản để đọc.");
  if (loadedText === area.value) return P.toggle();
  loadedText = area.value;
  P.load(area.value, readTitle || area.value.trim().slice(0, 60));
  if (!player.chunks.length) return toast("Văn bản không có chữ nào để đọc.");
  const lines = [];
  player.chunks.forEach((c, i) => {
    if (c.para) lines.push(h("div"));
    lines.at(-1).append(h("span", { onclick: () => P.play(i) }, c.text), " ");
  });
  view.replaceChildren(...lines);
  view.hidden = $("#read-edit").hidden = false;
  area.hidden = $("#read-mic").hidden = true;
  P.play(0);
}
function readAloud(text, title) {
  setText(text, title);
  listen();
}

player.onchange = () => {
  const { playing, loading, chunks, i, title } = player;
  $("#player").hidden = !chunks.length;
  $("#read-play").textContent = playing ? "Tạm dừng" : loadedText !== null && i > 0 ? "Nghe tiếp" : "Nghe";
  $("#p-toggle").replaceChildren(icon(playing ? "pause" : "play"));
  $("#p-toggle").setAttribute("aria-label", playing ? "Tạm dừng" : "Phát");
  $("#p-toggle").classList.toggle("wait", loading);
  $("#p-title").textContent = `${i + 1}/${chunks.length} · ${title}`;
  $("#p-seek").max = Math.max(chunks.length - 1, 0);
  $("#p-seek").value = i;
  $("#voice").value = settings.voice;
  $("#rate").value = settings.rate;
  $("#pitch").value = settings.pitch;
  $("#rate-out").textContent = `${settings.rate.toLocaleString("vi")}×`;
  $("#pitch-out").textContent = settings.pitch > 0 ? `+${settings.pitch}` : settings.pitch;
  $(".now", view)?.classList.remove("now");
  if (!view.hidden && chunks.length) {
    const el = view.querySelectorAll("span")[i];
    el?.classList.add("now");
    if (el && playing) view.scrollTop = el.offsetTop - view.offsetTop - view.clientHeight / 3;
  }
  if ("mediaSession" in navigator && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title, artist: "Vở Nói" });
};

area.addEventListener("input", editMode);
$("#read-play").onclick = listen;
$("#read-edit").onclick = () => { P.pause(); loadedText = null; editMode(); };
$("#read-clear").onclick = () => { if (!area.value || confirm("Xóa toàn bộ văn bản này?")) setText(""); };
$("#read-mp3").onclick = (e) => busy(e.currentTarget, "Đang tạo…", (p) => P.downloadMp3(area.value, readTitle, p));
$("#p-toggle").onclick = P.toggle;
$("#p-prev").onclick = () => P.play(player.i - 1);
$("#p-next").onclick = () => P.play(player.i + 1);
$("#p-seek").onchange = (e) => P.play(+e.target.value);
$("#voice").onchange = (e) => P.setSetting("voice", e.target.value);
for (const key of ["rate", "pitch"]) $(`#${key}`).onchange = (e) => P.setSetting(key, +e.target.value);
$("#read-doc").onchange = (e) => {
  const d = docs.find((x) => x.id === e.target.value);
  if (d) setText(d.text, d.title);
  e.target.value = "";
};
$("#read-file").onchange = async (e) => {
  const [d] = await addFiles(e.target);
  if (d) setText(d.text, d.title);
};

function fillVoices(voices) {
  const group = (label, items) => items.length ? h("optgroup", { label }, items.map(([v, t]) => h("option", { value: v }, t))) : null;
  $("#voice").replaceChildren(...[
    group("Giọng tự nhiên (cần mạng)", voices.map((v) => [v.id, v.label])),
    group("Giọng có sẵn trên thiết bị", P.deviceVoices().map((v) => [`device:${v.voiceURI}`, `${v.name} (${v.lang})`])),
  ].filter(Boolean));
  $("#voice").value = settings.voice;
}

/* ---------- Nói để gõ ---------- */

const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
function dictation(button, input) {
  if (!Recognition) { button.remove(); return; }
  let rec = null;
  button.onclick = () => {
    if (rec) return rec.stop();
    P.pause();
    rec = new Recognition();
    Object.assign(rec, { lang: "vi-VN", continuous: true, interimResults: true });
    const before = input.value && !/\s$/.test(input.value) ? input.value + " " : input.value;
    rec.onresult = (e) => {
      input.value = before + [...e.results].map((r) => r[0].transcript).join("");
      input.dispatchEvent(new Event("input"));
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") toast("Trình duyệt chưa cho phép dùng micro. Trên điện thoại, web phải mở bằng https.");
      else if (e.error !== "no-speech" && e.error !== "aborted") toast("Không nhận được giọng nói. Hãy thử lại.");
    };
    rec.onend = () => { rec = null; button.classList.remove("on"); };
    rec.start();
    button.classList.add("on");
  };
}

/* ---------- Tài liệu ---------- */

async function saveDoc(title, text) {
  const d = await db.put("docs", { id: newId(), title: title.trim().slice(0, 150), text, active: false, created: Date.now() });
  navigator.storage?.persist?.();
  await refresh();
  return d;
}

async function addFiles(input) {
  const files = [...(input.files ?? input)], added = [], status = $("#doc-status");
  for (const f of files) {
    const say = (t) => { status.textContent = `${f.name}: ${t}`; };
    try {
      if (input.id === "read-file") toast(`Đang đọc ${f.name}…`);
      added.push(await saveDoc(baseName(f.name), await readFile(f, say)));
    } catch (e) {
      if (e.name !== "AbortError") toast(`${f.name}: ${e.message}`);
    }
  }
  status.textContent = added.length ? `Đã thêm ${added.length} tài liệu.` : "";
  if (input.files) input.value = "";
  return added;
}

function dropZone(el, onFiles) {
  for (const type of ["dragover", "dragleave", "drop"])
    el.addEventListener(type, (e) => {
      e.preventDefault();
      el.classList.toggle("over", type === "dragover");
      if (type === "drop") onFiles(e.dataTransfer.files);
    });
}
for (const i of document.querySelectorAll("input[type=file]")) i.accept = ACCEPT;
$("#doc-file").onchange = (e) => addFiles(e.target);
dropZone($("#doc-drop"), addFiles);

$("#yt-form").onsubmit = (e) => {
  e.preventDefault();
  busy(e.submitter, "Đang lấy…", async () => {
    const { title, text } = await (await post("/api/youtube", { url: $("#yt-url").value })).json();
    await saveDoc(title, text);
    e.target.reset();
    toast(`Đã thêm “${title}”.`);
  });
};
$("#paste-form").onsubmit = (e) => {
  e.preventDefault();
  busy(e.submitter, "Đang lưu…", async () => {
    await saveDoc($("#paste-title").value, $("#paste-text").value);
    e.target.reset();
    $("#paste-box").open = false;
  });
};

const useToggle = (kind, item) =>
  h("label", { className: "check" },
    h("input", {
      type: "checkbox", checked: item.active, id: `use-${newId()}`,
      onchange: async (e) => { item.active = e.target.checked; await db.put(kind, item); refresh(); },
    }), "Trợ lý dùng");

async function remove(kind, item, name) {
  if (!confirm(`Xóa “${name}”?`)) return;
  await db.del(kind, item.id);
  refresh();
}

async function refresh() {
  [docs, skills] = await Promise.all([db.all("docs"), db.all("skills")]);

  $("#doc-list").replaceChildren(...(docs.length ? docs.map((d) =>
    h("li", {},
      h("div", { className: "what" }, h("b", {}, d.title),
        h("p", { className: "muted" }, `${d.text.length.toLocaleString("vi")} ký tự · ${new Date(d.created).toLocaleDateString("vi")}`)),
      useToggle("docs", d),
      h("div", { className: "row" },
        h("button", { type: "button", className: "btn", onclick: () => { go("doc"); readAloud(d.text, d.title); } }, "Nghe"),
        h("button", { type: "button", className: "btn", onclick: () => { $("#sum-doc").value = d.id; go("tomtat"); } }, "Tóm tắt"),
        h("button", { type: "button", className: "btn", onclick: (e) => learn(e.currentTarget, d) }, "Dạy trợ lý"),
        h("button", { type: "button", className: "btn danger", onclick: () => remove("docs", d, d.title) }, "Xóa"))))
    : [h("li", { className: "muted" }, "Chưa có tài liệu nào. Tải file lên để bắt đầu.")]));

  $("#skill-list").replaceChildren(...(skills.length ? skills.map((s) => {
    const edit = h("textarea", { rows: 10, "aria-label": `Nội dung kỹ năng ${s.name}` });
    edit.value = s.instructions;
    return h("li", {},
      h("div", { className: "what" }, h("b", {}, s.name), h("p", { className: "muted" }, `${s.description} (từ “${s.source}”)`)),
      useToggle("skills", s),
      h("button", { type: "button", className: "btn danger", onclick: () => remove("skills", s, s.name) }, "Xóa"),
      h("details", {}, h("summary", {}, "Xem và sửa"), edit,
        h("button", { type: "button", className: "btn", onclick: async () => {
          if (!edit.value.trim()) return toast("Nội dung kỹ năng không được trống.");
          s.instructions = edit.value;
          await db.put("skills", s);
          toast("Đã lưu kỹ năng.");
        } }, "Lưu thay đổi")));
  }) : [h("li", { className: "muted" }, "Bấm “Dạy trợ lý” ở một tài liệu để trợ lý học kiến thức và phương pháp trong đó.")]));

  for (const [id, first] of [["read-doc", "Tài liệu đã lưu"], ["sum-doc", "Chọn tài liệu"], ["exam-doc", "Chọn tài liệu"]]) {
    const el = $(`#${id}`), old = el.value;
    el.replaceChildren(h("option", { value: "" }, docs.length ? first : "Chưa có tài liệu"), ...docs.map((d) => h("option", { value: d.id }, d.title)));
    el.value = docs.some((d) => d.id === old) ? old : "";
  }
  renderKnowledge();
}

const learn = (button, d) => busy(button, "Đang học…", async () => {
  const { data } = await askAi("/api/skill", { title: d.title, text: d.text });
  await db.put("skills", { id: newId(), ...data, source: d.title, active: true, created: Date.now() });
  await refresh();
  toast(`Trợ lý đã học kỹ năng “${data.name}”.`);
});

/* ---------- Tóm tắt ---------- */

let summary = null;
$("#sum-form").onsubmit = (e) => {
  e.preventDefault();
  const d = docs.find((x) => x.id === $("#sum-doc").value);
  if (!d) return toast("Hãy chọn một tài liệu.");
  busy(e.submitter, "Đang tóm tắt…", async () => {
    const out = $("#sum-out"), mode = $("#sum-mode");
    $("#sum-actions").hidden = true;
    out.replaceChildren(h("p", { className: "muted" }, "AI đang đọc tài liệu…"));
    try {
      const { text } = await askAi("/api/summarize", { title: d.title, text: d.text, mode: mode.value, length: $("#sum-length").value },
        { onText: (t) => renderMd(out, t) });
      summary = { title: `${mode.selectedOptions[0].text}: ${d.title}`, md: text };
      $("#sum-actions").hidden = false;
    } catch (err) {
      out.replaceChildren(h("p", { className: "muted" }, "Chưa tóm tắt được. Bấm Tóm tắt để thử lại."));
      throw err;
    }
  });
};
$("#sum-listen").onclick = () => readAloud($("#sum-out").innerText, summary.title);
$("#sum-copy").onclick = () => copy(summary.md);
$("#sum-save").onclick = async () => { await saveDoc(summary.title, $("#sum-out").innerText); toast("Đã lưu vào Tài liệu."); };

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast("Đã sao chép."); }
  catch { toast("Trình duyệt không cho sao chép. Hãy bôi đen rồi chép tay."); }
}

/* ---------- Trợ lý ---------- */

const WHOLE_LIMIT = 120_000; // quá ngưỡng này thì chỉ gửi các đoạn liên quan để đỡ tốn
let chat = [], chatAbort = null;
const log = $("#chat-log"), input = $("#chat-text");
const scrollChat = () => { $("main").scrollTop = $("main").scrollHeight; };

function renderKnowledge() {
  const on = [...skills, ...docs].filter((x) => x.active).length;
  $("#know summary").textContent = on ? `Đang dùng ${on} kỹ năng và tài liệu` : "Chọn kỹ năng và tài liệu cho trợ lý";
  const line = (kind, item, label) => { const l = useToggle(kind, item); l.lastChild.replaceWith(label); return l; };
  $("#know-list").replaceChildren(
    ...skills.map((s) => line("skills", s, `Kỹ năng: ${s.name}`)),
    ...docs.map((d) => line("docs", d, d.title)),
    ...(skills.length + docs.length ? [] : [h("p", { className: "muted" }, "Thêm tài liệu ở mục Tài liệu để trợ lý dựa vào đó trả lời.")]));
  if (!chat.length) renderChat();
}

function botMessage(m, i) {
  const body = h("div", { className: "md" });
  renderMd(body, m.content);
  return h("div", { className: "bot" }, body, h("div", { className: "row" },
    h("button", { type: "button", className: "btn", onclick: () => readAloud(body.innerText, "Trợ lý trả lời") }, "Nghe"),
    h("button", { type: "button", className: "btn", onclick: () => copy(m.content) }, "Sao chép"),
    i === chat.length - 1 && h("button", { type: "button", className: "btn", onclick: () => { chat.pop(); answer(); } }, "Trả lời lại")));
}
function renderChat() {
  if (chat.length) return log.replaceChildren(...chat.map((m, i) => m.role === "user" ? h("div", { className: "me" }, m.content) : botMessage(m, i)));
  const ideas = skills.filter((s) => s.active).flatMap((s) => s.questions).slice(0, 4);
  if (!ideas.length) ideas.push("Lập kế hoạch ôn thi trong 7 ngày", "Giải thích đạo hàm cho người mới học", "Đặt 5 câu hỏi để kiểm tra tôi");
  log.replaceChildren(h("p", {}, "Hỏi bài, nhờ giải thích hoặc bảo trợ lý kiểm tra bạn."),
    h("div", { className: "ideas" }, ideas.map((q) => h("button", { type: "button", className: "btn", onclick: () => ask(q) }, q))));
}

const saveChat = () => db.put("chat", { id: "main", messages: chat });

async function ask(text) {
  text = text.trim();
  if (!text) return;
  if (chatAbort) return toast("Trợ lý đang trả lời. Chờ một chút nhé.");
  go("troly");
  chat.push({ role: "user", content: text });
  await answer();
}

async function answer() {
  if (chatAbort) return;
  const question = chat.at(-1).content;
  renderChat();
  const live = h("div", { className: "bot md" }, h("p", { className: "muted" }, "Đang suy nghĩ…"));
  log.append(live);
  scrollChat();
  chatAbort = new AbortController();
  $("#chat-send").replaceChildren(icon("stop"));
  $("#chat-send").setAttribute("aria-label", "Dừng trả lời");

  const active = docs.filter((d) => d.active).map(({ title, text }) => ({ title, text }));
  const partial = active.reduce((n, d) => n + d.text.length, 0) > WHOLE_LIMIT;
  const earlier = chat.filter((m) => m.role === "user").at(-2)?.content ?? "";
  let got = "";
  try {
    await askAi("/api/chat", {
      messages: chat,
      skills: skills.filter((s) => s.active).map(({ name, instructions }) => ({ name, instructions })),
      docs: partial ? findPassages(active, `${question} ${earlier}`) : active,
      partial,
    }, {
      signal: chatAbort.signal,
      onText: (t) => {
        const main = $("main"), stick = main.scrollHeight - main.scrollTop - main.clientHeight < 80;
        got = t;
        renderMd(live, t);
        if (stick) scrollChat();
      },
    });
    if (!got) throw new Error("Trợ lý không trả lời. Hãy thử lại.");
  } catch (e) {
    if (e.name !== "AbortError") toast(e.message);
    if (!got) { // chưa có gì: trả câu hỏi về ô nhập để gửi lại
      chat.pop();
      if (!input.value) input.value = question;
    }
  }
  if (got) chat.push({ role: "assistant", content: got });
  chatAbort = null;
  $("#chat-send").replaceChildren(icon("up"));
  $("#chat-send").setAttribute("aria-label", "Gửi");
  renderChat();
  await saveChat().catch((e) => toast(e.message));
}

const grow = () => { input.style.height = "auto"; input.style.height = `${input.scrollHeight + 2}px`; };
input.addEventListener("input", grow);
input.addEventListener("keydown", (e) => {
  // Trên điện thoại, Enter chỉ xuống dòng. isComposing: đang gõ dấu tiếng Việt.
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(hover: hover)").matches) { e.preventDefault(); $("#chat-form").requestSubmit(); }
});
$("#chat-form").onsubmit = (e) => {
  e.preventDefault();
  if (chatAbort) return chatAbort.abort();
  const text = input.value;
  input.value = "";
  grow();
  ask(text);
};
$("#chat-new").onclick = () => {
  if (!chat.length || !confirm("Xóa cuộc trò chuyện hiện tại và bắt đầu lại?")) return;
  chatAbort?.abort();
  chat = [];
  renderChat();
  saveChat();
};

/* ---------- Khởi động ---------- */

dictation($("#read-mic"), area);
dictation($("#chat-mic"), input);
initExam({ getDocs: () => docs, ask, dropZone });
route();
player.onchange();
editMode();
try {
  chat = (await db.get("chat", "main"))?.messages ?? [];
  await refresh();
  renderChat();
} catch (e) { toast(e.message); }
try {
  const status = await (await fetch("/api/status")).json();
  $("#ai-off").hidden = status.ai;
  fillVoices(status.voices);
  P.onDeviceVoices(() => fillVoices(status.voices));
} catch { toast("Không kết nối được máy chủ."); }
