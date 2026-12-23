import { splitText } from "./text.js";
import { post, toast } from "./util.js";

const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";
const audio = new Audio();
const synth = window.speechSynthesis;

export const settings = { voice: "vi-VN-HoaiMyNeural", rate: 1, pitch: 0, ...JSON.parse(localStorage.getItem("voice") ?? "{}") };
export const player = { title: "", chunks: [], i: 0, playing: false, loading: false, onchange: () => {} };

let run = 0;             // tăng mỗi lần bắt đầu/dừng, để bỏ qua kết quả của lượt cũ
let clips = new Map();   // số thứ tự đoạn → Promise<URL>
const changed = () => player.onchange();
const isDevice = () => settings.voice.startsWith("device:");

function dropClips(keep = () => false) {
  for (const [i, clip] of clips) {
    if (keep(i)) continue;
    clips.delete(i);
    clip.then(URL.revokeObjectURL, () => {});
  }
}

const fetchMp3 = async (text, signal) =>
  (await post("/api/tts", { text, voice: settings.voice, rate: settings.rate, pitch: settings.pitch }, signal)).blob();

function clip(i) {
  if (!clips.has(i)) {
    const p = fetchMp3(player.chunks[i].text).then(URL.createObjectURL);
    p.catch(() => clips.delete(i));
    clips.set(i, p);
  }
  return clips.get(i);
}

function halt() {
  run++;
  audio.pause();
  synth?.cancel();
  player.loading = false;
}

export function load(text, title) {
  halt();
  dropClips();
  Object.assign(player, { title, chunks: splitText(text), i: 0, playing: false });
  changed();
}

export function play(i = player.i) {
  if (!player.chunks.length) return;
  halt();
  if (!isDevice()) {
    // iPhone chỉ cho phát tiếng nếu play() được gọi ngay trong cú chạm.
    audio.src = SILENCE;
    audio.play().catch(() => {});
  }
  player.i = Math.min(Math.max(i, 0), player.chunks.length - 1);
  player.playing = true;
  step(run);
}

export function pause() { halt(); player.playing = false; changed(); }
export const toggle = () => (player.playing ? pause() : play());

async function step(me) {
  if (me !== run) return;
  if (player.i >= player.chunks.length) {
    Object.assign(player, { i: 0, playing: false });
    return changed();
  }
  const next = () => { if (me === run) { player.i++; step(me); } };
  if (isDevice()) return speakOnDevice(me, next);

  player.loading = true;
  changed();
  try {
    const url = await clip(player.i);
    if (me !== run) return;
    player.loading = false;
    changed();
    audio.onended = next;
    audio.src = url;
    await audio.play();
    for (let k = 1; k <= 2; k++) if (player.i + k < player.chunks.length) clip(player.i + k).catch(() => {});
    dropClips((i) => i >= player.i - 1 && i <= player.i + 2);
  } catch (e) {
    if (me !== run) return;
    if (e.name === "NotAllowedError") { pause(); return toast("Trình duyệt chặn tự phát tiếng. Hãy bấm nút phát lần nữa."); }
    const voice = deviceVoices().find((v) => v.lang.toLowerCase().startsWith(settings.voice.slice(0, 2)));
    if (!voice) { pause(); return toast(`${e.message} Thiết bị này cũng không có sẵn giọng thay thế.`); }
    toast(`${e.message} Đã chuyển sang giọng có sẵn trên thiết bị.`);
    setSetting("voice", `device:${voice.voiceURI}`);
  }
}

function speakOnDevice(me, next) {
  const u = new SpeechSynthesisUtterance(player.chunks[player.i].text);
  const voice = deviceVoices().find((v) => `device:${v.voiceURI}` === settings.voice);
  if (voice) { u.voice = voice; u.lang = voice.lang; }
  u.rate = settings.rate;
  u.pitch = 1 + settings.pitch / 100;
  u.onend = next;
  u.onerror = (e) => {
    if (me !== run) return;
    pause();
    toast(`Giọng trên thiết bị không đọc được (${e.error}). Hãy chọn giọng khác.`);
  };
  player.utterance = u; // giữ tham chiếu, Chrome có thể thu hồi trước khi đọc xong
  synth.speak(u);
  changed();
}

export const deviceVoices = () =>
  (synth?.getVoices() ?? []).slice().sort((a, b) => b.lang.startsWith("vi") - a.lang.startsWith("vi") || a.lang.localeCompare(b.lang));
export const onDeviceVoices = (fn) => synth?.addEventListener?.("voiceschanged", fn);

export function setSetting(key, value) {
  settings[key] = value;
  localStorage.setItem("voice", JSON.stringify(settings));
  dropClips();
  if (player.playing) play();
  else changed();
}

/** Tạo một file MP3 cho cả bài. */
export async function downloadMp3(text, title, progress) {
  if (isDevice()) throw new Error("Giọng của thiết bị không xuất được MP3. Hãy chọn một giọng tự nhiên.");
  // Gộp câu thành phần lớn cho ít lượt gọi, vẫn giữ ngắt dòng.
  const parts = [];
  for (const c of splitText(text, 2500)) {
    const last = parts.length - 1;
    if (last >= 0 && parts[last].length + c.text.length < 2500) parts[last] += "\n" + c.text;
    else parts.push(c.text);
  }
  if (!parts.length) throw new Error("Chưa có văn bản để đọc.");
  const abort = new AbortController();
  const blobs = Array(parts.length);
  let started = 0, finished = 0;
  const worker = async () => {
    while (started < parts.length) {
      const i = started++;
      blobs[i] = await fetchMp3(parts[i], abort.signal);
      progress(`Đang tạo ${Math.round((++finished / parts.length) * 100)}%`);
    }
  };
  try {
    await Promise.all([worker(), worker(), worker()]);
  } catch (e) {
    abort.abort();
    throw e;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(blobs, { type: "audio/mpeg" }));
  a.download = `${(title || "bai-doc").replace(/[\\/:*?"<>|]/g, " ").slice(0, 80)}.mp3`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

// Nút điều khiển trên màn hình khóa và tai nghe.
if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("play", () => play());
  navigator.mediaSession.setActionHandler("pause", pause);
  navigator.mediaSession.setActionHandler("previoustrack", () => play(player.i - 1));
  navigator.mediaSession.setActionHandler("nexttrack", () => play(player.i + 1));
}
