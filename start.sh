#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════
#  مشغّل بإعادة تشغيل تلقائية دائمة — v5.4
#  يصلح للوحات (KataBump / Pterodactyl) التي «تتوقف عن إعادة التشغيل».
#
#  أمر التشغيل في اللوحة:   bash start.sh
#
#  ★ جديد 5.4:
#    1) الانهيار بكود 0 لم يعد يوقف المشغّل افتراضياً — توقف الكود القاتل
#       خرج سابقاً بكود 0 (بسبب shutdown('fatal') القديم) فاعتبرته اللوحة
#       «إيقافاً متعمّداً» ولم تعد تشغّله مرة أخرى. الآن يُعاد التشغيل دائماً.
#    2) مراقب نبض حياة: البوت يكتب data/heartbeat كل 30 ثانية. لو توقّف
#       التحديث (تعليق كامل بلا انهيار) يقتل المشغّل العملية قسرياً
#       فيُعاد التشغيل — تغطية حالة «السيرفر حيّ لكن لا يستجيب».
#    3) إيقاف اللوحة (SIGTERM للمشغّل نفسه) يبقى إيقافاً حقيقياً بلا إعادة.
#
#  متغيرات اختيارية:
#    NODE_HEAP_MB=384          سقف ذاكرة V8 (ميغابايت)
#    RESTART_DELAY=5           ثوانٍ بين المحاولات
#    RESTART_ON_STOP=1         أعد التشغيل حتى عند كود 0 (0 للتعطيل)
#    HEARTBEAT_STALE_SEC=180   عمر نبض القلب قبل اعتبار العملية معلّقة
#    MONITOR_INTERVAL=30       فاصل فحص المراقب (ثوانٍ)
#    CLEAR_LOCK_ON_BOOT=1      حذف ملف القفل عند كل إقلاع (آمن هنا)
# ═══════════════════════════════════════════════════════════════════
set -u
cd "$(dirname "$0")" || exit 1

HEAP="${NODE_HEAP_MB:-384}"
DELAY="${RESTART_DELAY:-5}"
ENTRY="${BOT_ENTRY:-index.js}"
RESTART_ON_STOP="${RESTART_ON_STOP:-1}"
DATA_DIR="${DATA_DIR:-/var/data}"
export DATA_DIR
HB_FILE="${DATA_DIR}/heartbeat"
HB_STALE="${HEARTBEAT_STALE_SEC:-180}"
MONITOR_INTERVAL="${MONITOR_INTERVAL:-30}"
# ★ v7.2: الافتراضي أصبح 1 — كان 0 فتبقى .instance.lock قديماً من إعادة تشغيل
# سابقة للحاوية (KataBump/Pterodactyl يعيدون ترقيم PID)، وتظهر عند كل إقلاع
# رسالة «[lock] قفل قديم/ميت تم تجاوزه». الحذف الآمن هنا لأن start.sh نفسه
# هو المشغّل الوحيد: لو كانت نسخة أخرى تعمل فعلاً فسيكتشفها process-lock.js.
[ "${CLEAR_LOCK_ON_BOOT:-1}" = "1" ] && rm -f "${DATA_DIR}/.instance.lock" 2>/dev/null
mkdir -p "$(dirname "$HB_FILE")" 2>/dev/null || true

child_pid=0
running=1
on_sig() {
  running=0
  if [ "$child_pid" != "0" ]; then kill -TERM "$child_pid" 2>/dev/null; fi
}
trap on_sig INT TERM

n=0
while [ "$running" = "1" ]; do
  n=$((n + 1))
  echo "▶ [$(date '+%F %T')] تشغيل البوت (محاولة $n) — heap=${HEAP}MB"
  rm -f "$HB_FILE" 2>/dev/null
  boot_at=$(date +%s)

  node --max-old-space-size="$HEAP" "$ENTRY" &
  child_pid=$!

  # heartbeat monitor
  while kill -0 "$child_pid" 2>/dev/null && [ "$running" = "1" ]; do
    sleep "$MONITOR_INTERVAL"
    kill -0 "$child_pid" 2>/dev/null || break
    now=$(date +%s)
    if [ -f "$HB_FILE" ]; then
      mt=$(stat -c %Y "$HB_FILE" 2>/dev/null || echo 0)
      age=$((now - mt))
      if [ "$age" -gt "$HB_STALE" ]; then
        echo "⚠ [$(date '+%F %T')] لا نبض حياة منذ ${age}ث — العملية معلّقة؛ قتل قسري لإعادة التشغيل"
        kill -9 "$child_pid" 2>/dev/null
        break
      fi
    else
      elapsed=$((now - boot_at))
      if [ "$elapsed" -gt "$HB_STALE" ]; then
        echo "⚠ [$(date '+%F %T')] لم يكتب البوت نبضاً منذ ${elapsed}ث من إقلاعه — قتل قسري لإعادة التشغيل"
        kill -9 "$child_pid" 2>/dev/null
        break
      fi
    fi
  done

  wait "$child_pid" 2>/dev/null
  code=$?
  child_pid=0

  # أمر إيقاف من اللوحة (SIGTERM/SIGINT للمشغّل نفسه) → إيقاف حقيقي بلا إعادة
  if [ "$running" = "0" ]; then
    echo "⏹ إيقاف من اللوحة — إغلاق المشغّل."
    exit 0
  fi

  echo "⚠ توقف بكود $code — إعادة التشغيل بعد ${DELAY}ث"
  sleep "$DELAY"
done
