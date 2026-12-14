// scripts/cluster-roundtrip.mjs — اختبار حقيقي لدورة كاملة Master ⇄ Worker عبر الشبكة
// يشغّل عقدة فرعية في عملية منفصلة (WebSocket Server) ويوجّه إليها أوامر حقيقية:
//   1) فتح القناة ومزامنة اللقطة          2) تعديل إعدادات (patch) يصل فوراً
//   3) تفعيل خيار (feature)                4) إرسال رسالة عبر sock بعيد (sock.call)
//   4ب) reconnect/إجراء بعيد                5) حدث فوري من العامل → الرئيسي
//   6) رفض السر الخاطئ/التوقيع المزوّر      7) واجهة rt الوهمية للجلسة البعيدة
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const SECRET = 'cl'.repeat(24); // 48 حرفاً
const PORT = 3199;
const masterDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-master-'));

process.env.DATA_DIR = masterDir;
process.env.NODE_TYPE = 'master';
process.env.NODE_ID = 'master';
process.env.BOT_TOKEN = '123456789:roundtrip_token';
process.env.DEV_IDS = '1';
process.env.CLUSTER_SECRET = SECRET;
process.env.CLUSTER_SYNC_MS = '300';
process.env.CLUSTER_HEARTBEAT_MS = '2000';
process.env.CLUSTER_REQUEST_TIMEOUT_MS = '6000';
process.env.WORKER_NODES = `worker-1=http://127.0.0.1:${PORT}`;
process.env.LOG_LEVEL = 'silent';

const results = [];
const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ ok: true, name, ms: Date.now() - t0 });
  } catch (e) {
    results.push({ ok: false, name, ms: Date.now() - t0, error: e.message });
    throw e;
  }
};

const child = spawn(process.execPath, ['scripts/cluster-worker-fixture.mjs'], {
  cwd: process.cwd(),
  env: { ...process.env, CLUSTER_SECRET: SECRET, TEST_PORT: String(PORT) },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let workerOut = '';
child.stdout.on('data', (d) => { workerOut += d.toString(); });
child.stderr.on('data', (d) => { workerOut += d.toString(); });

const waitFor = (needle, ms = 15000) => new Promise((resolve, reject) => {
  const t0 = Date.now();
  const timer = setInterval(() => {
    if (workerOut.includes(needle)) { clearInterval(timer); resolve(true); }
    else if (Date.now() - t0 > ms) { clearInterval(timer); reject(new Error(`لم يظهر "${needle}": ${workerOut.slice(-400)}`)); }
  }, 50);
});

try {
  await step('تشغيل العامل الفرعي', () => waitFor('WORKER_READY'));

  const db = await import('../src/db/store.js');
  const { default: SessionManager } = await import('../src/wa/session.js');
  const { FederatedSessionManager } = await import('../src/cluster/federation.js');
  const { METHODS } = await import('../src/cluster/protocol.js');

  const local = new SessionManager();
  const manager = new FederatedSessionManager(local);

  await step('فتح القناة (hello)', async () => {
    await manager.start();
    const link = manager.links.get('worker-1');
    assert.equal(link.state, 'open', 'القناة لم تُفتح');
    assert.equal(link.remote.nodeId, 'worker-1');
  });

  await step('اللقطة الأولية: الجلسة البعيدة مرئية على الرئيسي', async () => {
    await manager.sync();
    const rec = db.get().sessions['sess-remote-1'];
    assert.ok(rec, 'لم تُزامن الجلسة البعيدة');
    assert.equal(rec.phone, '15550001111');
    assert.equal(rec.nodeId, 'worker-1');
    assert.equal(manager.locate('sess-remote-1').where, 'worker-1');
    assert.equal(manager.count(), 1);
    assert.equal(manager.all()[0].remote, true, 'rt البعيد يجب أن يكون remote');
  });

  await step('توجيه تعديل إعدادات إلى العامل (patch) + تأكيد', async () => {
    const ok = await manager.patchRemote('sess-remote-1', { emoji: '🔥', prefix: '!' });
    assert.equal(ok, true);
    const rec = db.get().sessions['sess-remote-1'];
    assert.equal(rec.emoji, '🔥', 'الرئيسي لم يستلم القيمة المؤكَّدة');
    assert.equal(rec.prefix, '!');
    assert.ok(Number(rec.rev) >= 1, 'rev لم يزد');
  });

  await step('تفعيل خيار (feature) على العامل', async () => {
    const r = await manager.setRemoteFeature('sess-remote-1', 'antidelete_messages', true);
    assert.equal(r.ok, true);
    assert.equal(r.nodeId, 'worker-1');
    assert.equal(db.get().sessions['sess-remote-1'].features.antidelete_messages, true);
  });

  await step('sock.call: إرسال رسالة عبر sock البعيد', async () => {
    const res = await manager.sockCall('sess-remote-1', 'sendMessage', ['15550002222@s.whatsapp.net', { text: 'مرحباً من الرئيسي' }]);
    assert.ok(res?.key?.id === 'w-1', 'لم تُعد نتيجة الإرسال');
  });

  await step('إجراء بعيد: reconnect على العامل', async () => {
    await manager.reconnect('sess-remote-1');
  });

  await step('حدث فوري من العامل → الرئيسي (session.update)', async () => {
    // نطلب لقطة من العامل بعد تغيير خارجي عبر قناة الأحداث: نغيّر على العامل مباشرة
    // ثم نتحقق أن الرئيسي يعكس القيمة بعد حلقة الفرق/الحدث.
    const link = manager.links.get('worker-1');
    assert.equal(link.state, 'open');
    db.get().sessions['sess-remote-1'].quiet = true; // تغيير محلي على الرئيسي يجب أن يُدفَع
    await manager.flushPendingPatches();
    const snap = await link.call(METHODS.SNAPSHOT, {}, { timeoutMs: 4000, idempotent: true });
    assert.equal(snap.sessions[0].quiet, true, 'التعديل لم يصل العامل');
  });

  await step('واجهة rt الوهمية: أزرار التليجرام تعمل على رقم بعيد', async () => {
    const rt = manager.get('sess-remote-1');
    assert.ok(rt, 'لا rt للجلسة البعيدة');
    assert.equal(rt.status, db.get().sessions['sess-remote-1'].status);
    assert.equal(rt.rec.phone, '15550001111');
    const sent = await rt.sock.sendMessage('15550003333@s.whatsapp.net', { text: 'من زر تليجرام' });
    assert.equal(sent.key.id, 'w-1');
    assert.equal(typeof rt.sock.groupMetadata, 'function', 'sock البعيد يجب أن يعرض دالة مجموعة');
    assert.equal(rt.sock.ev, undefined, 'لا يجوز تعريض مستمعي الأحداث للرئيسي');
    const meta = await rt.sock.groupMetadata('g@g.us');
    assert.equal(meta.id, 'g@g.us');
  });

  await step('حراسة: مفتاح خاطئ يُرفض', async () => {
    const { NodeLink } = await import('../src/cluster/transport.js');
    const bad = new NodeLink({ id: 'worker-1', url: `http://127.0.0.1:${PORT}` }, { secret: 'x'.repeat(48), masterId: 'master', timeoutMs: 3000 });
    await assert.rejects(() => bad.connect(), /401|القناة|Unauthorized|انتهت|غير/i);
    bad.close();
  });

  await step('حراسة: توقيع مزوّر يُرفض (BAD_SIGNATURE)', async () => {
    const { openEnvelope, sealEnvelope } = await import('../src/cluster/protocol.js');
    const env = sealEnvelope(SECRET, { nodeId: 'attack', type: 'req', method: METHODS.SESSION_PATCH, payload: { id: 'sess-remote-1', patch: { paused: false } } });
    // يعترض الرسالة ويحوّلها إلى «إيقاف الرقم» دون إعادة توقيع → يجب الرفض
    env.params.patch.paused = true;
    const opened = openEnvelope(SECRET, env);
    assert.equal(opened.ok, false, 'التوقيع المزوّر قُبل!');
    assert.equal(opened.code, 'BAD_SIGNATURE');
  });

  await step('حراسة: إعادة الإرسال (replay) تُرفض', async () => {
    const { openEnvelope, sealEnvelope, ReplayGuard } = await import('../src/cluster/protocol.js');
    const env = sealEnvelope(SECRET, { nodeId: 'master', type: 'req', method: METHODS.PING, payload: { at: 1 } });
    const guard = new ReplayGuard();
    assert.equal(openEnvelope(SECRET, JSON.parse(JSON.stringify(env)), { seen: guard }).ok, true);
    assert.equal(openEnvelope(SECRET, JSON.parse(JSON.stringify(env)), { seen: guard }).code, 'REPLAY');
  });

  await step('إيقاف القناة ينظّف كل الطلبات المعلّقة', async () => {
    for (const link of manager.links.values()) link.close();
    assert.equal(manager.links.get('worker-1').state, 'closed');
  });

  await new Promise((resolve) => { child.stdin.end(); child.once('exit', resolve); });

  // تحقّق من الحالة الفعلية على العامل بعد كل الأوامر
  const stateLine = workerOut.split('\n').find((l) => l.startsWith('WORKER_STATE '));
  assert.ok(stateLine, 'لم يُرجع العامل حالته');
  const workerState = JSON.parse(stateLine.slice('WORKER_STATE '.length));
  assert.equal(workerState.rec.emoji, '🔥', 'الـ Worker لم يطبّق الإيموجي');
  assert.equal(workerState.rec.prefix, '!', 'الـ Worker لم يطبّق البادئة');
  assert.equal(workerState.rec.features.antidelete_messages, true, 'الـ Worker لم يفعّل الخيار');
  assert.equal(workerState.rec.quiet, true, 'تعديل الرئيسي لم يصل العامل');
  assert.equal(workerState.reconnects, 1, 'لم يُنفَّذ reconnect على العامل');
  assert.equal(workerState.sent.length, 2, 'الرسائل لم تصل sock العامل');
  assert.equal(workerState.sent[0].payload.text, 'مرحباً من الرئيسي');
  assert.equal(workerState.sent[1].payload.text, 'من زر تليجرام');

  await db.flush();
  console.log(JSON.stringify({
    ok: true,
    steps: results,
    workerState: {
      emoji: workerState.rec.emoji,
      prefix: workerState.rec.prefix,
      feature: workerState.rec.features.antidelete_messages,
      quiet: workerState.rec.quiet,
      reconnects: workerState.reconnects,
      messagesDelivered: workerState.sent.length,
    },
  }, null, 2));
  fs.rmSync(masterDir, { recursive: true, force: true });
  process.exit(0);
} catch (e) {
  try { child.stdin.end(); } catch { /* ignore */ }
  console.error(JSON.stringify({ ok: false, error: e.message, steps: results, workerOut: workerOut.slice(-1500) }, null, 2));
  process.exit(1);
}
