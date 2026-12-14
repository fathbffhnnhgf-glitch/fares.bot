// scripts/cluster-worker-fixture.mjs — عقدة فرعية حقيقية في عملية منفصلة (لاختبار النقل)
// تُشغّل SessionManager بمحوّل وهمي + WorkerService حقيقي على منفذ TCP.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-worker-'));
process.env.DATA_DIR = dir;
process.env.NODE_TYPE = 'worker';
process.env.NODE_ID = 'worker-1';
process.env.CLUSTER_PORT = process.env.TEST_PORT || '3199';
process.env.CLUSTER_HOST = '127.0.0.1';
process.env.CLUSTER_SECRET = process.env.CLUSTER_SECRET;
process.env.LOG_LEVEL = 'silent';

const db = await import('../src/db/store.js');
const { default: Manager } = await import('../src/wa/session.js');
const { WorkerService } = await import('../src/cluster/worker-service.js');

db.get().sessions['sess-remote-1'] = {
  id: 'sess-remote-1', owner: '42', phone: '15550001111', name: 'Remote One',
  nodeId: 'worker-1', status: 'connected', emoji: '❤️', prefix: '.',
  features: { status_auto_react: true }, stats: { cmds: 3, reacts: 7 }, rev: 0,
};
db.save(0);

const manager = new Manager();
// جلسة "حيّة" وهمية على العامل حتى نختبر sock.call (إرسال رسالة حقيقية عبر القناة)
const sent = [];
manager.runtimes.set('sess-remote-1', {
  id: 'sess-remote-1', rec: db.get().sessions['sess-remote-1'], status: 'connected', stopped: false,
  sock: {
    sendMessage: async (jid, payload) => { sent.push({ jid, payload }); return { key: { id: 'w-1' } }; },
    groupMetadata: async () => ({ id: 'g@g.us', participants: [] }),
  },
  outgoing: new Set(), msgCache: new Map(), nameCache: new Map(),
});
manager.reconnects = 0;
// في الاختبار نعدّ النداء فقط؛ reboot الحقيقي يحتاج اعتماد واتساب (creds.json)
manager.reconnect = async () => { manager.reconnects += 1; return true; };
manager.disconnects = 0;
manager.disconnect = async (id, opts) => { manager.disconnects += 1; return true; };

const service = new WorkerService(manager);
await service.start();

process.stdout.write(`WORKER_READY ${dir}\n`);

// تُبقي العملية حيّة حتى يُغلق stdin
process.stdin.resume();
process.stdin.on('end', async () => {
  process.stdout.write(`WORKER_STATE ${JSON.stringify({
    reconnects: manager.reconnects,
    disconnects: manager.disconnects,
    sent,
    rec: db.get().sessions['sess-remote-1'],
  })}\n`);
  await service.stop();
  process.exit(0);
});
