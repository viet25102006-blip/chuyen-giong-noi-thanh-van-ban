import { gradeLocal, isAnswered, shuffleQuestions } from "./text.js";
import { $, h, toast, busy, askAi, readFile, baseName, db, newId } from "./util.js";

const letter = (i) => String.fromCharCode(65 + i);
const num = (n) => (Math.round(n * 100) / 100).toLocaleString("vi");

export function initExam({ getDocs, ask, dropZone }) {
  const home = $("#exam-home"), stage = $("#exam-run"), form = $("#exam-form");
  const files = {};
  let timer = null, running = false;

  addEventListener("beforeunload", (e) => { if (running) e.preventDefault(); });

  /* ---------- Tạo đề ---------- */

  function setFile(kind, file) {
    files[kind] = file;
    const slot = $(`#slot-${kind}`);
    slot.classList.toggle("ok", Boolean(file));
    $("span", slot).textContent = file ? file.name : "Bấm để chọn PDF, DOC, DOCX hoặc ảnh";
  }
  for (const [kind, inputId] of [["exam", "exam-file"], ["answers", "answer-file"]]) {
    setFile(kind, null);
    $(`#${inputId}`).onchange = (e) => { if (e.target.files[0]) setFile(kind, e.target.files[0]); };
    dropZone($(`#slot-${kind}`), (list) => list[0] && setFile(kind, list[0]));
  }
  const fromDocs = () => form.elements["exam-source"].value === "docs";
  for (const r of form.elements["exam-source"])
    r.onchange = () => { $("#exam-files").hidden = fromDocs(); $("#exam-docs").hidden = !fromDocs(); };

  form.onsubmit = (e) => {
    e.preventDefault();
    let build;
    if (fromDocs()) {
      const d = getDocs().find((x) => x.id === $("#exam-doc").value);
      if (!d) return toast("Hãy chọn một tài liệu.");
      build = async () => ({ mode: "docs", exam: d.text, count: +$("#exam-count").value, level: $("#exam-level").value });
    } else {
      if (!files.exam || !files.answers) return toast("Hãy chọn cả file đề gốc và file đáp án.");
      build = async (say) => ({
        mode: $("#exam-mode").value,
        exam: await readFile(files.exam, (t) => say(`Đề gốc: ${t}`)),
        answers: await readFile(files.answers, (t) => say(`Đáp án: ${t}`)),
      });
    }
    busy(e.submitter, "Đang đọc file…", async (say) => {
      const body = await build(say);
      const began = Date.now();
      const tick = () => say(`AI đang tạo đề… ${Math.round((Date.now() - began) / 1000)} giây`);
      tick();
      const t = setInterval(tick, 1000);
      try {
        const { data } = await askAi("/api/exam", body);
        const fallback = fromDocs() ? "Đề kiểm tra" : baseName(files.exam.name);
        await db.put("exams", { id: newId(), ...data, title: data.title.trim() || fallback, history: [], created: Date.now() });
        await list();
        toast(`Đã tạo đề ${data.questions.length} câu.${data.skipped ? ` Bỏ qua ${data.skipped} câu bị lỗi, hãy đối chiếu với đề gốc.` : ""}`);
      } finally { clearInterval(t); }
    });
  };

  async function list() {
    const exams = await db.all("exams");
    $("#exam-list").replaceChildren(...(exams.length ? exams.map((x) => {
      const best = x.history.length ? Math.max(...x.history.map((r) => r.score)) : null;
      const minutes = h("input", { type: "number", min: "1", max: "300", value: String(x.duration_minutes || Math.max(10, Math.ceil(x.questions.length * 1.5))), id: `min-${x.id}`, "aria-label": "Số phút" });
      const shuffle = h("input", { type: "checkbox", id: `mix-${x.id}` });
      return h("li", {},
        h("div", { className: "what" }, h("b", {}, x.title),
          h("p", { className: "muted" }, `${x.questions.length} câu${best === null ? "" : ` · đã làm ${x.history.length} lần · cao nhất ${num(best)}/10`}`)),
        h("label", { className: "check mins" }, minutes, "phút"),
        h("label", { className: "check" }, shuffle, "Xáo câu"),
        h("div", { className: "row" },
          h("button", { type: "button", className: "btn primary", onclick: () => {
            const m = Number(minutes.value);
            if (!(m >= 1 && m <= 300)) return toast("Thời gian phải từ 1 đến 300 phút.");
            start(x, shuffle.checked ? shuffleQuestions(x.questions) : x.questions, m);
          } }, "Làm bài"),
          h("button", { type: "button", className: "btn danger", onclick: async () => {
            if (confirm(`Xóa đề “${x.title}”?`)) { await db.del("exams", x.id); list(); }
          } }, "Xóa")));
    }) : [h("li", { className: "muted" }, "Chưa có đề nào.")]));
  }

  /* ---------- Làm bài ---------- */

  const show = (...nodes) => {
    home.hidden = true;
    stage.hidden = false;
    stage.replaceChildren(...nodes);
    $("main").scrollTop = 0;
  };
  function close() {
    clearInterval(timer);
    running = false;
    stage.hidden = true;
    home.hidden = false;
    stage.replaceChildren();
    list();
  }
  const dots = (questions, cls) => {
    const el = h("div", { className: "dots" }, questions.map((q, i) =>
      h("a", { href: `#cau-${i + 1}`, className: cls(q, i), "aria-label": `Câu ${i + 1}`,
        onclick: (e) => { e.preventDefault(); $(`#cau-${i + 1}`).scrollIntoView({ block: "start" }); } }, String(i + 1))));
    return el;
  };
  const heading = (questions, q, i) =>
    q.section && q.section !== questions[i - 1]?.section ? h("h2", {}, q.section) : null;

  function start(exam, questions, minutes, isRetry = false) {
    const answers = questions.map(() => null);
    const end = Date.now() + minutes * 60_000;
    const clock = h("span", { className: "clock", role: "timer" });
    const nav = dots(questions, () => "");
    const set = (i, value) => {
      answers[i] = value;
      nav.children[i].classList.toggle("done", isAnswered(questions[i], value));
    };
    const submit = (forced) => {
      const left = questions.filter((q, i) => !isAnswered(q, answers[i])).length;
      if (!forced && !confirm(left ? `Còn ${left} câu chưa làm xong. Vẫn nộp bài?` : "Nộp bài?")) return;
      clearInterval(timer);
      finish(exam, questions, answers, minutes, isRetry);
    };
    const tick = () => {
      const s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      clock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
      clock.classList.toggle("low", s < 60);
      if (!s) { toast("Hết giờ. Bài đã được nộp."); submit(true); }
    };
    running = true;
    clearInterval(timer);
    timer = setInterval(tick, 500);
    show(
      h("div", { className: "exam-bar" }, clock,
        h("button", { type: "button", className: "btn", onclick: () => { if (confirm("Thoát? Bài đang làm sẽ không được lưu.")) close(); } }, "Thoát"),
        h("button", { type: "button", className: "btn primary submit", onclick: () => submit(false) }, "Nộp bài")),
      h("h1", {}, exam.title), nav,
      ...questions.flatMap((q, i) => [heading(questions, q, i), questionForm(q, i, set)]).filter(Boolean),
      h("p", {}, h("button", { type: "button", className: "btn primary big", onclick: () => submit(false) }, "Nộp bài")));
    tick();
  }

  const questionHead = (q, i) => [
    h("p", { className: "prompt", id: `p-${i}` }, h("b", {}, `Câu ${i + 1}. `), q.prompt),
    q.needs_figure ? h("p", { className: "flag" }, "Câu này cần xem hình hoặc bảng trong đề gốc.") : null,
  ];

  function questionForm(q, i, set) {
    const name = `q-${i}`;
    let body;
    if (q.type === "choice") {
      body = q.options.map((o, k) => h("label", { className: "opt" },
        h("input", { type: "radio", name, id: `${name}-${k}`, onchange: () => set(i, k) }), h("span", {}, `${letter(k)}. ${o}`)));
    } else if (q.type === "true_false") {
      const picks = [];
      body = q.options.map((o, k) => h("div", { className: "opt tf", role: "group", "aria-label": `Ý ${k + 1}` }, h("span", {}, `${letter(k).toLowerCase()}) ${o}`),
        [true, false].map((v) => h("label", {}, h("input", { type: "radio", name: `${name}-${k}`, id: `${name}-${k}-${v}`, onchange: () => { picks[k] = v; set(i, [...picks]); } }), v ? "Đúng" : "Sai"))));
    } else {
      const oninput = (e) => set(i, e.target.value);
      body = q.type === "short"
        ? h("input", { id: name, "aria-labelledby": `p-${i}`, placeholder: "Đáp án", autocomplete: "off", oninput })
        : h("textarea", { id: name, "aria-labelledby": `p-${i}`, placeholder: "Bài làm", oninput });
    }
    return h("article", { className: "q", id: `cau-${i + 1}` }, questionHead(q, i), body);
  }

  /* ---------- Chấm bài ---------- */

  async function finish(exam, questions, answers, minutes, isRetry) {
    const marks = questions.map((q, i) => ({ score: gradeLocal(q, answers[i]) }));
    const pending = () => questions.map((q, i) => i).filter((i) => marks[i].score === null);
    const aiGrade = async () => {
      const { data } = await askAi("/api/grade", {
        items: pending().map((i) => ({
          id: i, type: questions[i].type, question: questions[i].prompt, answer: questions[i].answer, points: questions[i].points, student: answers[i],
        })),
      });
      for (const r of data.results) marks[r.id] = { score: r.score, feedback: r.feedback };
    };
    let failed = "";
    if (pending().length) {
      show(h("h1", {}, "Đang chấm bài"), h("p", { role: "status" }, `AI đang chấm ${pending().length} câu tự luận và trả lời ngắn…`));
      await aiGrade().catch((e) => { failed = e.message; });
    }
    running = false;
    const record = async () => {
      if (isRetry || pending().length) return; // chỉ lưu điểm khi làm cả đề và đã chấm đủ
      exam.history.push({ score: total(), at: Date.now() });
      await db.put("exams", exam).catch((e) => toast(e.message));
    };
    // Khi còn câu chưa chấm, điểm chỉ tính trên các câu đã chấm.
    const total = () => {
      const done = questions.map((q, i) => i).filter((i) => marks[i].score !== null);
      const max = done.reduce((n, i) => n + questions[i].points, 0);
      return max ? (10 * done.reduce((n, i) => n + marks[i].score, 0)) / max : 0;
    };
    const full = (i) => marks[i].score !== null && marks[i].score >= questions[i].points - 1e-9;

    const render = () => {
      const wrong = questions.filter((q, i) => marks[i].score !== null && !full(i));
      const left = pending().length;
      show(
        h("header", { className: "top" }, h("h1", {}, exam.title), h("button", { type: "button", className: "btn", onclick: close }, "Về danh sách đề")),
        h("div", { className: "score" }, h("strong", {}, num(total()), h("small", {}, "/10")),
          h("div", {},
            h("p", {}, `Đúng trọn vẹn ${questions.filter((q, i) => full(i)).length}/${questions.length} câu.`),
            left ? h("p", { className: "flag" }, `Còn ${left} câu chưa chấm, điểm trên chưa tính các câu này. ${failed}`) : null,
            h("div", { className: "row" },
              left ? h("button", { type: "button", className: "btn primary", onclick: (e) => busy(e.currentTarget, "Đang chấm…", async () => { await aiGrade(); await record(); render(); }) }, "Chấm lại") : null,
              wrong.length ? h("button", { type: "button", className: "btn primary", onclick: () => start(exam, wrong, Math.max(1, Math.ceil((minutes * wrong.length) / questions.length)), true) }, `Làm lại ${wrong.length} câu sai`) : null))),
        dots(questions, (q, i) => (marks[i].score === null ? "" : full(i) ? "done" : "wrong")),
        ...questions.flatMap((q, i) => [heading(questions, q, i), reviewed(q, i, answers[i], marks[i], full(i))]).filter(Boolean));
    };
    await record();
    render();
  }

  function reviewed(q, i, given, mark, ok) {
    let body;
    if (q.type === "choice") {
      body = q.options.map((o, k) => {
        const right = q.correct.includes(k);
        return h("div", { className: `opt ${right ? "right" : k === given ? "bad" : ""}` }, h("span", {}, `${letter(k)}. ${o}`,
          k === given ? h("b", {}, right ? " (bạn chọn, đúng)" : " (bạn chọn, sai)") : right ? h("b", {}, " (đáp án)") : ""));
      });
    } else if (q.type === "true_false") {
      const say = (v) => (v === undefined || v === null ? "bỏ trống" : v ? "Đúng" : "Sai");
      body = q.options.map((o, k) => {
        const right = q.correct.includes(k), mine = given?.[k];
        return h("div", { className: `opt ${mine === right ? "right" : "bad"}` }, h("span", {}, `${letter(k).toLowerCase()}) ${o} `, h("b", {}, `Đáp án: ${say(right)}. Bạn chọn: ${say(mine)}.`)));
      });
    } else {
      body = [h("p", { className: "prompt" }, h("b", {}, "Bài làm: "), given?.trim() || "bỏ trống"), h("p", { className: "prompt" }, h("b", {}, "Đáp án: "), q.answer)];
    }
    const mine = q.type === "choice" ? (given === null ? "bỏ trống" : q.options[given])
      : q.type === "true_false" ? q.options.map((o, k) => `${o}: ${given?.[k] == null ? "bỏ trống" : given[k] ? "Đúng" : "Sai"}`).join("; ") : given || "bỏ trống";
    return h("article", { className: "q", id: `cau-${i + 1}` }, questionHead(q, i), body,
      h("p", {}, h("b", {}, mark.score === null ? "Chưa chấm" : `${num(mark.score)}/${num(q.points)} điểm`), mark.feedback ? ` ${mark.feedback}` : ""),
      q.answer_source === "ai" ? h("p", { className: "flag" }, "Đáp án do AI tự giải, không có trong file của bạn. Nên kiểm tra lại.") : null,
      q.explanation ? h("div", { className: "explain" }, q.explanation) : null,
      !ok && h("p", {}, h("button", { type: "button", className: "btn", onclick: () =>
        ask(`Giải thích giúp tôi câu này:\n${q.prompt}\n${q.options.map((o, k) => `${letter(k)}. ${o}`).join("\n")}\n\nTôi trả lời: ${mine}`) }, "Hỏi trợ lý")));
  }

  list().catch((e) => toast(e.message));
}
