import test from "node:test";
import assert from "node:assert/strict";
import { splitText, findPassages, gradeLocal, isAnswered, shuffleQuestions } from "../public/js/text.js";

test("cắt văn bản: đúng giới hạn, không mất chữ, không cắt số thập phân", () => {
  const text = "Số pi là 3.14 nhé. Câu hai! " + "từ dài ".repeat(100) + "\n\nDòng mới? Có.\n---\n" + "x".repeat(500);
  const chunks = splitText(text, 100);
  assert.ok(chunks.every((c) => c.text.length <= 100));
  const flat = (s) => s.replace(/[\s-]/g, "");
  assert.equal(flat(chunks.map((c) => c.text).join("")), flat(text));
  assert.ok(chunks.some((c) => c.text.includes("3.14")));
  assert.equal(chunks.filter((c) => c.para).length, 3);
  assert.deepEqual(splitText(" \n--- "), []);
});

test("tìm đoạn: lấy đúng đoạn liên quan trong tài liệu dài", () => {
  const filler = "Lịch sử thế giới có nhiều sự kiện khác nhau. ".repeat(400);
  const docs = [{ title: "Sử", text: filler }, { title: "Sinh", text: filler + "\nQuang hợp diễn ra ở lục lạp.\n" + filler }];
  const found = findPassages(docs, "Quang hợp diễn ra ở đâu?", 2);
  assert.ok(found.find((d) => d.title === "Sinh").text.includes("lục lạp"));
  assert.ok(found.map((d) => d.text).join("").length < 3000);
});

test("chấm điểm tại chỗ", () => {
  const q = (o) => ({ points: 1, options: [], correct: [], answer: "", ...o });
  const choice = q({ type: "choice", options: ["a", "b"], correct: [1] });
  assert.equal(gradeLocal(choice, 1), 1);
  assert.equal(gradeLocal(choice, 0), 0);
  assert.equal(gradeLocal(choice, null), 0);
  const tf = q({ type: "true_false", options: ["a", "b", "c", "d"], correct: [0, 3] });
  assert.equal(gradeLocal(tf, [true, false, false, true]), 1);
  assert.equal(gradeLocal(tf, [true, , true, true]), 0.5); // ý bỏ trống không được điểm
  assert.equal(isAnswered(tf, [true, , true, true]), false);
  const short = q({ type: "short", answer: "2,5 cm" });
  assert.equal(gradeLocal(short, " 2.5  CM. "), 1);
  assert.equal(gradeLocal(short, "25 mm"), null);
  assert.equal(gradeLocal(short, "  "), 0);
  assert.equal(gradeLocal(q({ type: "essay", answer: "x" }), "x"), null);
});

test("xáo câu giữ nguyên thứ tự phần", () => {
  const qs = [1, 2, 3, 4, 5, 6].map((n) => ({ n, section: n < 4 ? "I" : "II" }));
  const mixed = shuffleQuestions(qs, () => 0);
  assert.deepEqual(mixed.map((q) => q.section), ["I", "I", "I", "II", "II", "II"]);
  assert.deepEqual(mixed.map((q) => q.n).sort(), [1, 2, 3, 4, 5, 6]);
  assert.notDeepEqual(mixed, qs);
});
