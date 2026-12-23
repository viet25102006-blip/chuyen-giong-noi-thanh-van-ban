// Hàm xử lý chữ thuần túy, không đụng tới giao diện (có test trong test/text.test.js).

/** Cắt văn bản thành đoạn ngắn theo câu, mỗi đoạn tối đa `max` ký tự. `para` = đoạn mở đầu một dòng mới. */
export function splitText(text, max = 220) {
  const out = [];
  for (const line of text.split(/\n+/)) {
    let cur = "", para = true;
    const push = () => {
      if (/[\p{L}\p{N}]/u.test(cur)) { out.push({ text: cur.trim(), para }); para = false; }
      cur = "";
    };
    for (const sentence of line.trim().split(/(?<=[.!?…][”"')\]]*)\s+/)) {
      for (const piece of hardWrap(sentence, max)) {
        if (cur && cur.length + piece.length + 1 > max) push();
        cur += (cur ? " " : "") + piece;
      }
    }
    push();
  }
  return out;
}

// Câu dài hơn giới hạn: ưu tiên cắt ở dấu phẩy, rồi tới khoảng trắng.
function hardWrap(s, max) {
  const out = [];
  while (s.length > max) {
    const head = s.slice(0, max);
    let cut = Math.max(head.lastIndexOf(", "), head.lastIndexOf("; "), head.lastIndexOf(": ")) + 1;
    if (cut < max / 3) cut = head.lastIndexOf(" ");
    if (cut < 1) cut = max;
    out.push(s.slice(0, cut).trim());
    s = s.slice(cut).trim();
  }
  if (s) out.push(s);
  return out;
}

const words = (s) => s.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Chọn các đoạn liên quan nhất tới câu hỏi (BM25). docs: [{title, text}] → [{title, text}] */
export function findPassages(docs, query, limit = 14) {
  const chunks = docs.flatMap((d, di) =>
    packChunks(d.text, 1200).map((text, ci) => ({ di, ci, text, words: words(text) })));
  if (!chunks.length) return [];
  const terms = [...new Set(words(query))];
  const avg = chunks.reduce((n, c) => n + c.words.length, 0) / chunks.length;
  const score = new Map(chunks.map((c) => [c, 0]));
  for (const t of terms) {
    const tf = chunks.map((c) => c.words.reduce((n, w) => n + (w === t), 0));
    const df = tf.filter(Boolean).length;
    const idf = Math.log(1 + (chunks.length - df + 0.5) / (df + 0.5));
    chunks.forEach((c, i) => score.set(c, score.get(c) + (idf * tf[i] * 2.2) / (tf[i] + 1.2 * (0.25 + (0.75 * c.words.length) / avg))));
  }
  const best = [...chunks].sort((a, b) => score.get(b) - score.get(a)).slice(0, limit)
    .sort((a, b) => a.di - b.di || a.ci - b.ci);
  return docs.map((d, di) => ({ title: d.title, text: best.filter((c) => c.di === di).map((c) => c.text).join("\n[…]\n") }))
    .filter((d) => d.text);
}

const packChunks = (text, max) => {
  const out = [];
  let cur = "";
  for (const { text: t, para } of splitText(text, max)) {
    if (cur && cur.length + t.length > max) { out.push(cur); cur = ""; }
    cur += (cur ? (para ? "\n" : " ") : "") + t;
  }
  if (cur) out.push(cur);
  return out;
};

const norm = (s) =>
  s.normalize("NFC").toLowerCase().trim().replace(/(\d)\s*,\s*(?=\d)/g, "$1.").replace(/\s+/g, " ").replace(/[.;\s]+$/, "");

/** Chấm một câu ngay trên máy. Trả về điểm, hoặc null nếu cần AI chấm. */
export function gradeLocal(q, given) {
  switch (q.type) {
    case "choice": return given === q.correct[0] ? q.points : 0;
    case "true_false": {
      const right = q.options.filter((_, i) => given?.[i] === q.correct.includes(i)).length;
      return (q.points * right) / q.options.length;
    }
    default:
      if (!given?.trim()) return 0;
      if (q.type === "short" && norm(given) === norm(q.answer)) return q.points;
      return null;
  }
}

export const isAnswered = (q, given) =>
  q.type === "true_false" ? q.options.every((_, i) => typeof given?.[i] === "boolean")
    : typeof given === "string" ? given.trim() !== "" : given != null;

/** Xáo thứ tự câu trong từng phần, giữ nguyên thứ tự các phần. */
export function shuffleQuestions(questions, random = Math.random) {
  const sections = new Map();
  for (const q of questions) sections.set(q.section, [...(sections.get(q.section) ?? []), q]);
  return [...sections.values()].flatMap((list) => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  });
}
