import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {list,CATS,count} from '../src/wa/commands/index.js';
const write=(name,text)=>fs.writeFileSync(name,text.trimStart());
write('.env.example',`
# Create a bot at https://t.me/BotFather . Never share this token.
BOT_TOKEN=
# Numeric Telegram owner ids, comma-separated. Get your id using @userinfobot.
DEV_IDS=
# Persistent writable directory; ONE process/replica only.
DATA_DIR=./data
PREFIX=.
LOG_LEVEL=silent
DEFAULT_REACT_EMOJI=❤️
DEFAULT_AUTO_VIEW=true
DEFAULT_AUTO_REACT=false
DEFAULT_AUTO_REPLY=false
DEFAULT_REPLY_TEXT=ما شاء الله 🌿
# Conservative starting caps; 100 is NOT a free-host capacity guarantee.
MAX_SESSIONS_PER_USER=3
MAX_TOTAL_SESSIONS=10
PAIRING_TTL_MS=60000
`);
write('.gitignore',`
node_modules/
.env
.env.*
!.env.example
data/
*.log
`);
write('.dockerignore',`
node_modules
data
.env
.git
*.zip
`);
write('Dockerfile',`
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=node:node src ./src
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
ENV DATA_DIR=/app/data LOG_LEVEL=silent
CMD ["npm", "start"]
`);
write('compose.yaml',`
services:
  bot:
    build: .
    restart: unless-stopped
    init: true
    stop_grace_period: 20s
    env_file: .env
    environment:
      DATA_DIR: /app/data
    volumes:
      - bot-data:/app/data
    mem_limit: 640m
    cpus: 1.0
    logging:
      driver: local
      options:
        max-size: "2m"
        max-file: "2"
volumes:
  bot-data:
`);
write('README_AR.md',`
# بوت تليجرام لربط واتساب — نسخة مصدر تجريبية 1.0.0

## النطاق الحقيقي قبل التشغيل
هذه حزمة كود قابلة للتثبيت، وليست خدمة منشورة أو وعداً «بلا أخطاء».
- لوحة /start بها 50 أمراً تفاعلياً على 5 صفحات، إضافة إلى اختصارات.
- /dev بها 58 إجراءً للمطور بأزرار وصفحات. توجد أيضاً /devpanel و/devhelp.
- سجل واتساب يحتوي ${count()} اسماً رئيسياً فريداً، دون احتساب aliases. القائمة الكاملة في COMMANDS_AR.txt.
- الأوامر موزعة على ${CATS.length} قسماً، وتشمل الإدارة، أدوات النصوص، الحساب، المهام، محتوى ثابتاً ونكتاً ووصفات. **ليست ${count()} ميزة إدارية مستقلة لواتساب.**
- الربط برقم الهاتف، حفظ الجلسات، إعادة الاتصال المتدرجة، فهرسة Map للهاتف وJID.
- تغيير إيموجي كل جلسة من قائمة «أرقامي»، أو لجميع أرقامك عبر /emoji.
- إعداد رسالة /start والاشتراك الإجباري من المطور عبر الأزرار أو الأوامر.

## حدود لا ينبغي تجاهلها
1. لا توجد ذاكرة أو CPU صفر أثناء تشغيل برنامج. LOG_LEVEL=silent يسكت سجل التطبيق والمكتبة فقط، ولا يلغي الاتصالات والتشفير والقرص. قد تطبع تبعيات طرف ثالث رسائل استثنائية.
2. لم يُختبر حمل 100 جلسة حقيقية. تستطيع تغيير الحد حتى 100، لكن ذلك ليس ضماناً لعملها على استضافة مجانية. حدود الحزمة الافتراضية 10 جلسات إجمالاً و3 لكل مستخدم. ابدأ برقم واحد وراقب RSS وCPU.
3. Baileys مكتبة غير رسمية، والإصدار المثبّت 7.0.0-rc14 هو **مرشح إصدار (RC)**، وليس إصداراً نهائياً مستقراً. قد تتغير بروتوكولات واتساب وتتعطل وظائف.
4. **هذه النسخة لا تنفذ أو تضمن ميزة «الإعجاب الأصلي بالقلب» أسفل الحالة.** التنفيذ الموجود reactionMessage بإيموجي، مع رد نصي مقتبس اختياري. هذان ليسا إثباتاً أن زر القلب الأصلي تغيّر. لا يمكن فرض لون بالون أو واجهة التطبيق من هذا الكود.
5. تم إجراء اختبارات محلية ومحاكاة فقط. لم يتم استخدام توكن تليجرام حقيقي ولا إجراء اقتران واتساب حقيقي. نجاح اختبار محاكاة ليس اختبار شبكة.
6. استضافات تنام، أو تمسح القرص، أو تمنع WebSocket، لا تضمن استمرار الجلسات. استخدم عملية طويلة العمر وقرصاً دائماً، ونسخة واحدة فقط.
7. useMultiFileAuthState بسيط للتجربة وله كلفة I/O. نشر كبير متعدد العملاء يحتاج مخزن مصادقة معاملاتي، تشفيراً، نسخاً احتياطية، مراقبة واختبار حمل؛ ليس هذا التصميم نظاماً موزعاً جاهزاً لمئات الحسابات.
8. إعدادات بعض خصائص واتساب، النشر وجهات الاتصال وLID وتعديلات المحادثة تحتاج اختباراً لكل حساب؛ فشل صلاحية API أو تغير بروتوكول قد يمنعها.

## المتطلبات
- Node.js 22 أو أحدث؛ تم الفحص على Node 22.
- npm واتصال إنترنت دائم.
- توكن من https://t.me/BotFather ومعرف المطور الرقمي.
- وصول للخارج إلى Telegram وWhatsApp؛ لا يلزم فتح منفذ HTTP. هذا Background Worker وليس موقع ويب.

## تشغيل محلي / سيرفر Linux
من داخل مجلد المشروع بعد فك الضغط:

~~~sh
cp .env.example .env
# عدّل BOT_TOKEN وDEV_IDS داخل .env على جهازك أو في أسرار الاستضافة
npm ci
npm run check
npm run selfcheck
npm test
npm start
~~~

لا ترسل ملف .env أو التوكن أو ملفات جلساتك في محادثات عامة. لا تشغّل حساب واتساب حساساً قبل التجربة برقم تملكه ومخصص للاختبار.

## Docker (اختياري)
بعد تعبئة .env:
~~~sh
docker compose up -d --build
docker compose ps
~~~
تحتاج صلاحية تثبيت Docker وذاكرة كافية للبناء؛ Docker نفسه لم يُشغّل داخل اختبار هذه الحزمة.
مجلد /app/data مرتبط بوحدة تخزين bot-data. لا تستخدم docker compose down -v إلا إن أردت حذف جميع ملفات الجلسات.
لا ترفع replicas فوق 1. قفل محلي يحاول منع تشغيل عمليتين على نفس المجلد؛ ليس قفلاً موزعاً عبر عدة مضيفين.

## الربط خطوة بخطوة
1. افتح البوت في محادثة خاصة وأرسل /start.
2. اختر «ربط رقم جديد»، وأرسل **رقمك أنت** بمفتاح الدولة دون +.
3. يصدر البوت رمز اقتران من 8 خانات؛ قد تكون حروفاً وأرقاماً.
4. في واتساب: الإعدادات ← الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف، وأدخل الرمز.
5. افحص /status حتى تصبح الجلسة connected. لا يعتبر إصدار الرمز نجاح اقتران بحد ذاته.
6. التفاعل والرد التلقائي معطلان افتراضياً. فعّل /autoreact on، واختر /emoji ❤️. استخدم /autoreply on إن أردت إرسال رد نصي لكل حالة جديدة مرصودة؛ قد يزعج ذلك جهات اتصالك، فلا تفعّله بلا حاجة.
7. من **الرقم المربوط نفسه** أرسل .الاوامر في واتساب. لعرض الصفحة الثانية أرسل .الاوامر 2 أو .صفحه 2. تُعرض صفحة واحدة لكل طلب لمنع الإغراق.

## صلاحيات وعزل الأرقام
- لكل مستخدم تليجرام جلساته فقط. /reconnect لا يسمح بتعديل جلسة مستخدم آخر.
- أوامر واتساب تُنفذ فقط عندما تكون الرسالة مرسلة من الحساب المربوط نفسه (fromMe). رسائل جهات الاتصال لا تتحكم في حسابك.
- لا تصمم الحزمة كبوت يسمح لأي شخص في المجموعة بتغيير بروفايل رقمك أو طرد أعضائها. الأوامر الإدارية للمجموعة تحتاج أن يكون الحساب المربوط مشرفاً.
- العمليات الحساسة للمطور متاحة لمن في DEV_IDS وللمشرفين المضافين؛ لا تمنح ذلك لأشخاص غير موثوقين. إضافة/حذف مشرفين محصورة في المطور الأساسي.
- مستخدمو البوت يديرون أرقامهم عبر تليجرام. لا يوجد بث واتساب جماعي أو أدوات لتجاوز حظر واتساب.

## أمثلة مستخدم
~~~text
/emoji 🔥
/autoreact on
/autoview on
/autoreply off
/replytext ما شاء الله
/accounts
/status
/reconnect معرف_جلستك
/pause
/resume
/delete معرف_جلستك
/cancel
~~~
الضغط على زر يحتاج قيمة يطلب منك إرسالها داخل التليجرام، دون لوحة ويب.
/pause يوقف أوامر واتساب فقط ولا يوقف معالجة الحالات؛ لتعطيلها أطفئ autoreact/autoview/autoreply.
/disconnect يوقف الاتصال محلياً ويبقي ملفات المصادقة؛ /reconnect يستأنفه. /delete يحاول تسجيل الخروج ويحذف الملفات.
إلغاء جهاز مرتبط من واتساب نفسه هو الطريقة النهائية لإبطال الوصول عن بُعد.

## المطور والاشتراك الإجباري
~~~text
/dev
/devhelp
/devsetstart النص الجديد
/addsub @channel https://t.me/channel
/delsub @channel
/devmaintenance on
/devmaintenance off
/devmaxsessions 3
/devmaxtotal 10
~~~
أضف البوت مشرفاً في القناة لكي ينجح getChatMember. فشل التحقق لا يسمح بالدخول. لا يشمل الاشتراك المطورين. القنوات الخاصة تتطلب معرف -100 ورابط دعوة t.me صالحاً.
الإذاعة من المطور تليجرام فقط؛ قد تصطدم بحدود Telegram، وبعض الرسائل قد تفشل. لا يوجد نظام طوابير موزع للإذاعات الكبيرة.
/devrestart يعيد إنهاء العملية؛ يحتاج Docker restart policy أو مشرف عمليات لإقلاعها مجدداً.

## موارد واستمرارية
- لا يتم تحميل سجل الرسائل الكامل؛ يوجد كاش محدود للجهات والدردشات، وطابور محدود للرسائل لكل جلسة وإزالة تكرار.
- الاستعادة متدرجة وإعادة الاتصال بتأخير متزايد. الجلسات المفصولة عمداً أو المسجلة خروجاً لا تُستعاد تلقائياً.
- فهرسة Map تختصر البحث المحلي، ولا تسرّع شبكة واتساب نفسها ولا تنفي كلفة كل WebSocket.
- حد heap في npm start هو 384MB؛ **ليس حد RSS ولا ضمان دعم 100 جلسة**. حد Docker 640MB اختياري وقد يقتل العملية عند تجاوزه.
- التفاعل التلقائي محدود زمنياً وقد يتجاوز حالات متقاربة جداً لتقليل الإرسال.
- مؤقتات التذكير داخل الذاكرة ولا تنجو من إعادة التشغيل.

## الخصوصية والنسخ الاحتياطي
الجهاز المرتبط يمنح مشغل السيرفر وصولاً تقنياً للرسائل وجهات الاتصال وملفات المصادقة. لا تُعرض الخدمة على مستخدمين دون موافقة صريحة وشرح ذلك لهم.
لا يخزن التطبيق تاريخ المحادثات في db.json، لكنه يعالج الأحداث الواردة. ملفات الجلسات حساسة ومحفوظة على القرص بصيغة Baileys، **ليست مشفّرة بواسطة التطبيق**. استخدم تخزيناً مشفّراً وضبط صلاحيات ونسخاً آمنة إذا كنت ستنشره فعلياً.
/backup و/devbackup تصدّران إعدادات JSON فقط؛ ليستا نسخة كاملة لمفاتيح الجلسات. لاستنساخ المصادقة أوقف العملية وخذ نسخة مشفّرة من مجلد data كاملاً؛ لا ترسله لأحد. لم يُنفّذ استيراد ملف JSON من الدردشة.
قاعدة بيانات تالفة لا تُستبدل بصمت؛ يتوقف التطبيق لئلا يفقد البيانات. استعد نسخة متسقة من مصدر موثوق.

## الاختبارات وحدودها
npm run check: فحص syntax لكل ملفات JavaScript.
npm run selfcheck: فحص التسجيل، العدد، تحميل المكتبات وتحويل WebP محلياً.
npm test: اختبارات محاكاة للصلاحيات، الأزرار، العزل، الاقتران، تنظيف الجلسات والتفاعل والعدادات.
لا تمثل هذه الاختبارات فحصاً لكل API أو لكل واحد من الأوامر الـ${count()} على حساب حقيقي. اطلع على TEST_REPORT.txt.

## المكتبات والمراجع
- Baileys: https://github.com/WhiskeySockets/Baileys
- رمز الاقتران: https://baileys.wiki/authentication/pairing-code
- الحالات: https://baileys.wiki/features/broadcasts-stories
- grammY: https://grammy.dev
إصدارات التبعيات مثبّتة في package-lock.json. استخدم npm ci لإعادة تثبيتها. إجراء التحديثات يجب أن يسبقه اختبار، ولا تعني كلمة latest أنها أكثر استقراراً.

## قائمة الملفات
src/telegram: اللوحات وأوامر المستخدم والمطور.
src/wa/runtime.js: دورة حياة الجلسة، الاقتران، الأحداث والتفاعل.
src/wa/commands: سجل أوامر واتساب وفئاتها.
src/db: حفظ JSON ذري مجمّع بعملية واحدة.
test: اختبارات محاكاة، scripts: أدوات الفحص.
لا تُضمّن node_modules ولا بياناتك الخاصة في الأرشيف؛ تُثبّت المكتبات عبر npm ci.
`);
write('COMMANDS_AR.txt',`WhatsApp registered commands: ${count()} (aliases excluded)\nImportant: includes utilities and static content; not ${count()} independent management features.\n\n`+CATS.map(cat=>`[${cat.name}] (${cat.commands.length})\n`+cat.commands.map(n=>{const c=list().find(d=>d.name===n);return `.${n} — ${c.desc}${c.group?' [مجموعة]':''}${c.admin?' [مشرف]':''}`;}).join('\n')).join('\n\n'));
write('ACCEPTANCE_CHECKLIST_AR.txt',`
قائمة اختبار فعلي قبل الاعتماد — لم تُنفذ على حساب حقيقي في هذه الحزمة
[ ] إنشاء توكن خاص وملء DEV_IDS الصحيح
[ ] تثبيت npm ci ثم نجاح check/selfcheck/test
[ ] تفعيل /start وتصفح 50 زر أمر خلال 5 صفحات
[ ] رفض وصول مستخدم عادي إلى /dev والإجراءات الحساسة
[ ] ربط رقم اختبار تملكه؛ تأكيد اقترانه من الجهاز الفعلي
[ ] إطفاء العملية وتشغيلها؛ تأكيد استعادة الجلسة وظهور connected
[ ] اختبار .الاوامر ثم .الاوامر 2 من الرقم نفسه
[ ] تجربة emoji لكل جلسة دون تعديل جلسة مستخدم آخر
[ ] حالة جديدة من جهة اتصال موافقة؛ التحقق يدوياً من شكل emoji reaction
[ ] ملاحظة أن native Status Like غير مضمون/غير منفذ كميزة موثقة مستقلة
[ ] اختبار الرد المقتبس ومراقبة عدم إرسال حالة عامة عن طريق الخطأ
[ ] قناة اشتراك: عضو وغير عضو وفشل صلاحية البوت
[ ] قطع الشبكة وإعادتها، والتأكد من عدم تكرار جلسة أو حدث
[ ] إبطال الجهاز من تطبيق واتساب، والتحقق من توقف الوصول
[ ] حذف جلسة محفوظة وهي غير متصلة
[ ] قياس RSS وCPU والقرص بحمل واقعي لمدة 24 ساعة
[ ] زيادة عدد الحسابات تدريجياً، دون افتراض دعم 100 جلسة مجاناً
[ ] اختبار استعادة نسخة مشفرة من data على بيئة آمنة
`);
write('LICENSE',`
MIT License
Copyright (c) 2026
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:
The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`);
console.log('Release documentation and deployment files generated');
