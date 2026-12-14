/**
 * ★ v11.1 — حاصرة صمت مطلقة لإشعارات libsignal (Bad MAC / Session error)
 *
 * المشكلة السابقة:
 *   مكتبة libsignal (فك تشفير واتساب داخل Baileys) تطبع آثار الأخطاء كاملة
 *   مباشرة على process.stderr/console — متجاوزةً الـ logger الصامت تماماً.
 *   كل طباعة هذه تستهلك الـ event loop نفسه الذي يعمل عليه بوت تليجرام
 *   والرقم المربوط ⇒ ثقل وتأخير ملحوظ عند كل موجة إشعارات، داخل السيرفر وخارجه.
 *
 * الحل:
 *   1) مرشّح على process.stdout/stderr + console.error/warn يحصر بالضبط
 *      إشعارات فك التشفير المعروفة (قائمة أنماط ضيّقة — لا يمسّ أي خطأ حقيقي آخر)
 *      ويعدّها في عدّاد داخلي بدل طباعتها ⇒ صفر حمل طباعة.
 *   2) تصنيف هذه الأخطاء كـ«حميدة» في uncaughtException/unhandledRejection
 *      ⇒ لا إعادة تشغيل للعملية ولا انقطاع للبوت/الرقم المربوط بسببها.
 *
 * للتصحيح/التشخيص مؤقتاً: شغّل مع SHOW_DECRYPT_LOGS=1 لإيقاف الحصر كلياً.
 */

const SHOW_DECRYPT_LOGS = process.env.SHOW_DECRYPT_LOGS === '1';

const NOISE_PATTERNS = [
  /Bad MAC/i,
  /Session error/i,
  /SessionError/i,
  /verifyMAC/,
  /doDecryptWhisperMessage/,
  /decryptWithSessions/,
  /* ★ إضافات الموجة الثانية (لقطة السيرفر 2):
     خطأ فك التشفير الجماعي مع تفريغ كائن الـ preKey كاملاً —
     هذا التفريغ الضخم (baseKey/preKeyId) كان يُطبع سطراً بسطر
     ويستهلك CPU وحلقة الأحداث ⇒ ثقل البوت وصمت الأرقام المربوطة */
  /Failed to decrypt message with any known session/i,
  /Failed to decrypt/i,
  /baseKey\s*:/,
  /preKeyId\s*:/,
  /signedPreKey\s*:/,
  /No matching sessions found for message/i,
  /No session found to decrypt/i,
  /decryption failed/i,
  /MessageCounterError/i,
  /InvalidPreKeyId/i,
  /libsignal[/\\]src[/\\]crypto\.js/,
  /libsignal[/\\]src[/\\]session_cipher\.js/,
  /libsignal[/\\]src[/\\]queue_job\.js/,
];

/** الأخطاء الحميدة: لا تستحق إعادة تشغيل العملية إطلاقاً */
export const BENIGN_PATTERNS = NOISE_PATTERNS.concat([
  /Timed Out/i,
  /Connection Closed/i,
  /Connection Terminated/i,
  /Stream Errored/i,
  /service restarted/i,
  /ECONNRESET/i,
  /EPIPE/i,
  /ETIMEDOUT/i,
  /socket hang up/i,
  /rate-overlimit/i,
  /Conflict/i,
  /Precondition Required/i,
  /restartRequired/i,
]);

export function isBenignError(e) {
  const text = `${e?.message || ''} ${e?.stack || ''} ${String(e || '')}`;
  return BENIGN_PATTERNS.some((re) => re.test(text));
}

const stats = { blocked: 0, lastAt: 0, lastSample: '' };

function isNoise(text) {
  if (!text) return false;
  return NOISE_PATTERN_COMBINED.test(text);
}

/* نمط مُجمّع واحد أسرع من فحص قائمة في كل استدعاء */
const NOISE_PATTERN_COMBINED = new RegExp(NOISE_PATTERNS.map((re) => `(?:${re.source})`).join('|'), 'i');

function chunkToText(chunk) {
  if (typeof chunk === 'string') return chunk;
  if (Buffer.isBuffer(chunk)) return chunk.toString('utf8');
  try { return String(chunk); } catch { return ''; }
}

function filteredWriteFactory(original, thisArg) {
  return function filteredWrite(chunk, encoding, cb) {
    if (!SHOW_DECRYPT_LOGS) {
      const text = chunkToText(chunk);
      if (isNoise(text)) {
        stats.blocked++;
        stats.lastAt = Date.now();
        if (!stats.lastSample) stats.lastSample = text.slice(0, 160);
        return true; // أُلغيت الطباعة — صفر حمل
      }
    }
    return original.call(thisArg, chunk, encoding, cb);
  };
}

let installed = false;
export function installQuietConsole() {
  if (installed) return stats;
  installed = true;

  const outWrite = process.stdout.write.bind(process.stdout);
  const errWrite = process.stderr.write.bind(process.stderr);
  process.stdout.write = filteredWriteFactory(outWrite, process.stdout);
  process.stderr.write = filteredWriteFactory(errWrite, process.stderr);

  const origError = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  /* ★ تفريغ كائنات الـ preKey الضخمة يمرّ غالباً عبر console.log/info
     (inspect متعدد الأسطر) — لذا تُحصر كل القنوات الأربع، لا خطأ/تحذير فقط */
  const origLog = console.log.bind(console);
  const origInfo = console.info.bind(console);
  const silenceIfNoise = (args, orig) => {
    if (!SHOW_DECRYPT_LOGS && isNoise(args.map(chunkToText).join(' '))) {
      stats.blocked++; stats.lastAt = Date.now();
      return;
    }
    orig(...args);
  };
  console.error = (...args) => silenceIfNoise(args, origError);
  console.warn = (...args) => silenceIfNoise(args, origWarn);
  console.log = (...args) => silenceIfNoise(args, origLog);
  console.info = (...args) => silenceIfNoise(args, origInfo);

  return stats;
}

export const quietStats = stats;
export default installQuietConsole;
