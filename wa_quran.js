import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { choose, normalizeDigits } from './wa_status-center.js';
import { downloadToFile } from './wa_safe-download.js';
export const SURAH_NAMES = Object.freeze('الفاتحة|البقرة|آل عمران|النساء|المائدة|الأنعام|الأعراف|الأنفال|التوبة|يونس|هود|يوسف|الرعد|إبراهيم|الحجر|النحل|الإسراء|الكهف|مريم|طه|الأنبياء|الحج|المؤمنون|النور|الفرقان|الشعراء|النمل|القصص|العنكبوت|الروم|لقمان|السجدة|الأحزاب|سبأ|فاطر|يس|الصافات|ص|الزمر|غافر|فصلت|الشورى|الزخرف|الدخان|الجاثية|الأحقاف|محمد|الفتح|الحجرات|ق|الذاريات|الطور|النجم|القمر|الرحمن|الواقعة|الحديد|المجادلة|الحشر|الممتحنة|الصف|الجمعة|المنافقون|التغابن|الطلاق|التحريم|الملك|القلم|الحاقة|المعارج|نوح|الجن|المزمل|المدثر|القيامة|الإنسان|المرسلات|النبأ|النازعات|عبس|التكوير|الانفطار|المطففين|الانشقاق|البروج|الطارق|الأعلى|الغاشية|الفجر|البلد|الشمس|الليل|الضحى|الشرح|التين|العلق|القدر|البينة|الزلزلة|العاديات|القارعة|التكاثر|العصر|الهمزة|الفيل|قريش|الماعون|الكوثر|الكافرون|النصر|المسد|الإخلاص|الفلق|الناس'.split('|'));
export const quranAudioUrl = (number) => {
  if (!Number.isInteger(number) || number < 1 || number > 114) throw new Error('رقم السورة من 1 إلى 114');
  return `https://server8.mp3quran.net/afs/${String(number).padStart(3, '0')}.mp3`;
};
export function surahNumber(value) {
  const v = normalizeDigits(value).trim().replace(/^سورة\s+/, '');
  if (/^\d+$/.test(v)) return Number(v);
  return SURAH_NAMES.findIndex((name) => name === v) + 1;
}
export async function showQuran(rt, chat, page = 0) {
  rt.statusSettingsFlows?.delete(chat); rt.settingsFlows?.delete(chat); rt.referenceFlows?.delete(chat);
  return choose(rt, chat, { title: '📖 القرآن الكريم — فارس عباد', body: 'جميع سور المصحف (114 سورة) بصوت القارئ فارس عباد. اختر السورة أو تنقل بين الصفحات.\nتحميل مباشر: .قران رقم_السورة أو اسمها', kind: 'quran', page,
    items: SURAH_NAMES.map((name, i) => ({ title: `${i + 1}. ${name}`, description: '🎧 فارس عباد — حفص عن عاصم', value: i + 1 })) });
}
function compress(input, output) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.FFMPEG_BIN || 'ffmpeg', ['-nostdin', '-y', '-i', input, '-vn', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '48k', '-ac', '1', output], { timeout: 240000, stdio: ['ignore', 'ignore', 'pipe'] });
    let error = ''; p.stderr.on('data', (chunk) => { error = (error + chunk).slice(-500); });
    p.on('error', reject); p.on('close', (code) => code === 0 ? resolve() : reject(new Error(error || 'تعذر ضغط السورة')));
  });
}
export async function sendQuran(rt, chat, number) {
  const url = quranAudioUrl(number), title = `سورة ${SURAH_NAMES[number - 1]} — فارس عباد`;
  if (rt.quranBusy) throw new Error('تحميل سورة قيد التنفيذ؛ انتظر اكتماله');
  rt.quranBusy = true;
  let dir;
  try {
    await rt.sock.sendMessage(chat, { text: `⏳ تحميل ${title} كاملة…` });
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'linker-quran-'));
    const original = path.join(dir, 'original.mp3');
    await downloadToFile(url, original, { maxBytes: 192 * 1048576, timeoutMs: 240000, allowedTypes: ['audio/', 'application/octet-stream'] });
    let file = original;
    const max = 60 * 1048576;
    if ((await fs.promises.stat(file)).size > max) {
      file = path.join(dir, 'audio.mp3');
      try { await compress(original, file); }
      catch { throw new Error('السورة طويلة؛ يلزم ffmpeg لإرسالها كاملة كمقطع صوت دون اقتطاع'); }
    }
    if ((await fs.promises.stat(file)).size > max) throw new Error('حجم السورة يتجاوز حد الإرسال؛ لم تُرسل نسخة مبتورة');
    const sent = await rt.sock.sendMessage(chat, { audio: await fs.promises.readFile(file), mimetype: 'audio/mpeg', ptt: false, fileName: `${title}.mp3` });
    if (!sent?.key?.id) throw new Error('لم يرجع واتساب تأكيد إرسال الصوت');
    await rt.sock.sendMessage(chat, { text: `📖 ${title}\nالمصدر: https://www.mp3quran.net/ar/frs_a` });
  } finally { rt.quranBusy = false; if (dir) await fs.promises.rm(dir, { recursive: true, force: true }); }
}
