import WordExtractor from "word-extractor";
import { extractText as extractPdf } from "unpdf";
import { unzipSync, strFromU8 } from "fflate";
import {
  fetchTranscript, listLanguages,
  YoutubeTranscriptInvalidVideoIdError, YoutubeTranscriptVideoUnavailableError,
  YoutubeTranscriptDisabledError, YoutubeTranscriptNotAvailableError,
  YoutubeTranscriptTooManyRequestError,
} from "youtube-transcript-plus";
import { UserError } from "./errors.js";

const MAX_SLIDE_BYTES = 20 * 1024 * 1024; // chặn "zip bomb" trong .pptx

const tidy = (s) =>
  s.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\u0000/g, "")
    .replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

const XML = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export const unxml = (s) =>
  s.replace(/&(?:#x([\da-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_, hex, dec, name) =>
    name ? XML[name.toLowerCase()] : String.fromCodePoint(hex ? parseInt(hex, 16) : +dec));

function readPptx(bytes) {
  const slideNo = (n) => +n.match(/slide(\d+)\.xml$/)[1];
  let total = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (!/^ppt\/slides\/slide\d+\.xml$/.test(f.name)) return false;
      total += f.originalSize;
      if (total > MAX_SLIDE_BYTES) throw new UserError("File PowerPoint quá lớn.");
      return true;
    },
  });
  return Object.keys(files)
    .sort((a, b) => slideNo(a) - slideNo(b))
    .map((name) =>
      strFromU8(files[name]).split("</a:p>")
        .map((p) => [...p.matchAll(/<a:t(?: [^>]*)?>([^<]*)<\/a:t>/g)].map((m) => unxml(m[1])).join(""))
        .filter(Boolean).join("\n"))
    .join("\n\n");
}

/** Đọc chữ từ một file. Trả về { text } hoặc { needsOcr: true } nếu là PDF scan (chỉ có ảnh). */
export async function extractFile(name, buffer) {
  const ext = name.toLowerCase().split(".").pop();
  let text;
  try {
    if (ext === "pdf") {
      const { text: pages } = await extractPdf(new Uint8Array(buffer), { mergePages: false });
      text = tidy(pages.join("\n\n"));
      if (text.length < pages.length * 20) return { needsOcr: true };
    } else if (ext === "doc" || ext === "docx") {
      const doc = await new WordExtractor().extract(buffer);
      text = [doc.getBody(), doc.getTextboxes({ includeHeadersAndFooters: false }), doc.getFootnotes()].join("\n\n");
    } else if (ext === "pptx") {
      text = readPptx(new Uint8Array(buffer));
    } else if (ext === "txt" || ext === "md") {
      text = new TextDecoder().decode(buffer);
    } else {
      throw new UserError("Chưa hỗ trợ loại file này. Hãy dùng PDF, DOC, DOCX, PPTX, TXT, MD hoặc ảnh.");
    }
  } catch (e) {
    if (e instanceof UserError) throw e;
    console.error("extract:", e.message);
    throw new UserError("Không đọc được file. File có thể bị hỏng, đặt mật khẩu hoặc sai định dạng.");
  }
  text = tidy(text);
  if (!text) throw new UserError("Không tìm thấy chữ nào trong file.");
  return { text };
}

export function youtubeId(url) {
  const m = String(url).trim().match(
    /^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/))([\w-]{11})(?![\w-])/);
  if (!m) throw new UserError("Link YouTube không hợp lệ.");
  return m[1];
}

export async function extractYoutube(url) {
  const id = youtubeId(url);
  const signal = AbortSignal.timeout(30_000);
  try {
    const langs = (await listLanguages(id, { signal })).map((l) => l.languageCode);
    // Ưu tiên phụ đề tiếng Việt, rồi tiếng Anh, rồi ngôn ngữ có sẵn đầu tiên.
    const lang = langs.find((l) => l.startsWith("vi")) ?? langs.find((l) => l.startsWith("en")) ?? langs[0];
    const { videoDetails, segments } = await fetchTranscript(id, { lang, videoDetails: true, signal });
    const text = tidy(unxml(segments.map((s) => s.text).join(" "))); // phụ đề YouTube bị mã hóa hai lần
    if (!text) throw new UserError("Phụ đề của video này trống.");
    return { title: videoDetails.title || `YouTube ${id}`, text };
  } catch (e) {
    if (e instanceof UserError) throw e;
    console.error("youtube:", e.name, e.message);
    if (e instanceof YoutubeTranscriptInvalidVideoIdError) throw new UserError("Link YouTube không hợp lệ.");
    if (e instanceof YoutubeTranscriptVideoUnavailableError) throw new UserError("Video không tồn tại hoặc bị giới hạn.");
    if (e instanceof YoutubeTranscriptDisabledError || e instanceof YoutubeTranscriptNotAvailableError)
      throw new UserError("Video này không có phụ đề nên không lấy được nội dung.");
    if (e instanceof YoutubeTranscriptTooManyRequestError)
      throw new UserError("YouTube đang chặn máy chủ này. Hãy mở video, chọn “Hiện bản chép lời”, sao chép rồi dán vào mục “Dán văn bản”.", 502);
    throw new UserError("Không kết nối được YouTube. Bạn có thể chép bản lời thoại của video rồi dán vào mục “Dán văn bản”.", 502);
  }
}
