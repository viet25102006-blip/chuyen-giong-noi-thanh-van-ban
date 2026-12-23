import { marked } from "/vendor/marked.js";
import DOMPurify from "/vendor/purify.js";

export const $ = (sel, root = document) => root.querySelector(sel);

/** Tạo phần tử DOM; chuỗi con luôn là chữ thuần, không phải HTML. */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k === "className" ? "class" : k, v);
  }
  el.append(...kids.flat().filter((k) => k != null && k !== false));
  return el;
}
export function icon(name) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

export const renderMd = (el, text) => { el.innerHTML = DOMPurify.sanitize(marked.parse(text), { FORBID_TAGS: ["img", "style", "form", "input"] }); };

let toastTimer;
export function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), Math.max(4000, message.length * 70));
}

/** Khóa nút trong lúc chạy và báo lỗi nếu có. */
export async function busy(button, label, work) {
  const old = [...button.childNodes];
  button.disabled = true;
  button.replaceChildren(label);
  try {
    return await work((text) => button.replaceChildren(text));
  } catch (e) {
    if (e.name !== "AbortError") toast(e.message);
  } finally {
    button.disabled = false;
    button.replaceChildren(...old);
  }
}

/* ---------- Gọi máy chủ ---------- */

export async function post(path, body, signal) {
  const raw = body instanceof Blob;
  let res;
  try {
    res = await fetch(path, {
      method: "POST", signal,
      headers: { "Content-Type": raw ? "application/octet-stream" : "application/json" },
      body: raw ? body : JSON.stringify(body),
    });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new Error("Mất kết nối tới máy chủ. Kiểm tra mạng rồi thử lại.");
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Máy chủ báo lỗi ${res.status}.`);
  return res;
}

/** Gọi AI: onText nhận toàn bộ chữ đã có mỗi khi có thêm. Trả về { text, data }. */
export async function askAi(path, body, { onText, signal } = {}) {
  const res = await post(path, body, signal);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "", text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error("Kết nối bị ngắt giữa chừng. Hãy thử lại.");
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.error) throw new Error(msg.error);
      if (msg.done) return { text, data: msg.data };
      text += msg.text;
      onText?.(text);
    }
  }
}

/* ---------- Đọc file người dùng chọn ---------- */

export const ACCEPT = ".pdf,.doc,.docx,.pptx,.txt,.md,image/*";

export async function readFile(file, progress = () => {}) {
  const isImage = file.type.startsWith("image/");
  progress("Đang đọc file…");
  if (!isImage) {
    const r = await (await post(`/api/extract?name=${encodeURIComponent(file.name)}`, new Blob([file]))).json();
    if (!r.needsOcr) return r.text;
    if (!confirm(`“${file.name}” là bản scan, không có sẵn chữ. Dùng AI để nhận dạng chữ? Việc này tốn phí API.`))
      throw new DOMException("", "AbortError");
  }
  progress("Đang nhận dạng chữ…");
  const body = isImage ? await shrinkImage(file) : new Blob([file]);
  const type = isImage ? "image/jpeg" : "application/pdf";
  const { text } = await askAi(`/api/ocr?type=${type}`, body, {
    onText: (t) => progress(`Đã nhận dạng ${t.length.toLocaleString("vi")} ký tự…`),
  });
  if (!text.trim()) throw new Error("Không nhận ra chữ nào.");
  return text;
}

async function shrinkImage(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error("Trình duyệt không mở được ảnh này. Hãy dùng JPG hoặc PNG."); });
  const k = Math.min(1, 2200 / Math.max(img.width, img.height));
  const canvas = h("canvas", { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((ok) => canvas.toBlob(ok, "image/jpeg", 0.88));
}

export const baseName = (name) => name.replace(/\.[^.]+$/, "");

/* ---------- Kho dữ liệu trong trình duyệt (IndexedDB) ---------- */

const wrap = (req) => new Promise((ok, fail) => {
  req.onsuccess = () => ok(req.result);
  req.onerror = () => fail(new Error("Trình duyệt không lưu được dữ liệu. Có thể bộ nhớ đã đầy hoặc bạn đang dùng chế độ ẩn danh."));
});
let opening;
async function store(name, mode) {
  opening ??= (() => {
    const req = indexedDB.open("vo-noi", 1);
    req.onupgradeneeded = () => {
      for (const s of ["docs", "skills", "exams", "chat"]) req.result.createObjectStore(s, { keyPath: "id" });
    };
    return wrap(req);
  })();
  return (await opening).transaction(name, mode).objectStore(name);
}
export const db = {
  all: async (s) => (await wrap((await store(s, "readonly")).getAll())).sort((a, b) => b.created - a.created),
  get: async (s, id) => wrap((await store(s, "readonly")).get(id)),
  put: async (s, item) => { await wrap((await store(s, "readwrite")).put(item)); return item; },
  del: async (s, id) => wrap((await store(s, "readwrite")).delete(id)),
};
// crypto.randomUUID không có khi mở bằng http qua mạng nội bộ.
export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
