import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { UserError } from "./errors.js";

export const VOICES = [
  ["vi-VN-HoaiMyNeural", "Hoài My – nữ, tiếng Việt"],
  ["vi-VN-NamMinhNeural", "Nam Minh – nam, tiếng Việt"],
  ["en-US-AvaMultilingualNeural", "Ava – nữ, đa ngôn ngữ"],
  ["en-US-AndrewMultilingualNeural", "Andrew – nam, đa ngôn ngữ"],
  ["en-US-AriaNeural", "Aria – nữ, Anh Mỹ"],
  ["en-GB-RyanNeural", "Ryan – nam, Anh Anh"],
  ["ja-JP-NanamiNeural", "Nanami – nữ, tiếng Nhật"],
  ["ko-KR-SunHiNeural", "SunHi – nữ, tiếng Hàn"],
  ["zh-CN-XiaoxiaoNeural", "Xiaoxiao – nữ, tiếng Trung"],
  ["fr-FR-DeniseNeural", "Denise – nữ, tiếng Pháp"],
].map(([id, label]) => ({ id, label }));

export const MAX_TTS_CHARS = 3000;
const percent = (n) => `${n >= 0 ? "+" : ""}${Math.round(n)}%`;
export const escapeXml = (s) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Trả về Buffer MP3. rate: 0.5–2 (1 = bình thường); pitch: -30..30 (%). */
export async function synthesize({ text, voice, rate = 1, pitch = 0 }) {
  if (typeof text !== "string" || !text.trim()) throw new UserError("Chưa có văn bản để đọc.");
  if (text.length > MAX_TTS_CHARS) throw new UserError("Đoạn văn bản quá dài.");
  if (!VOICES.some((v) => v.id === voice)) throw new UserError("Giọng đọc không hợp lệ.");
  if (!(rate >= 0.5 && rate <= 2) || !(pitch >= -30 && pitch <= 30)) throw new UserError("Tốc độ hoặc cao độ không hợp lệ.");

  const started = Date.now();
  for (let attempt = 1; ; attempt++) {
    try {
      return await request(text, voice, rate, pitch);
    } catch (e) {
      console.error(`tts: lần ${attempt}:`, e?.message ?? e);
      // Microsoft hay ngắt kết nối giữa chừng; thử lại thường được.
      if (attempt >= MAX_ATTEMPTS || Date.now() - started > RETRY_WINDOW_MS)
        throw new UserError("Dịch vụ giọng đọc tự nhiên đang không phản hồi.", 502);
    }
  }
}

const MAX_ATTEMPTS = 6;
const RETRY_WINDOW_MS = 25_000;

async function request(text, voice, rate, pitch) {
  const tts = new MsEdgeTTS({ synthesisTimeoutMs: 20_000 });
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const t = Date.now();
    tts._ws.addEventListener("close", (c) => console.log("ws close", c.code, String(c.reason), Date.now() - t));
    const { audioStream } = tts.toStream(escapeXml(text), { rate: percent((rate - 1) * 100), pitch: percent(pitch) });
    const parts = [];
    for await (const chunk of audioStream) parts.push(chunk);
    if (!parts.length) throw new Error("empty audio");
    return Buffer.concat(parts);
  } finally {
    tts.close();
  }
}
