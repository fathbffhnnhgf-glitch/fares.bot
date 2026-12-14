import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
// Never read real bot secrets or production session files in this check.
process.env.BOT_TOKEN='123456789:offline_test_token';process.env.DEV_IDS='1';
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'wa-check-'));
const {createBot}=await import('../src/telegram/bot.js');
const {default:Manager,loadBaileys}=await import('../src/wa/session.js');
const commands=await import('../src/wa/commands/index.js');
const manager=new Manager();const bot=createBot(manager);
assert.ok(bot.controller.userMenu.length>=50);
assert.ok(bot.controller.devMenu.length>50);
assert.ok(commands.count()>=500);
assert.equal(commands.count(),new Set(commands.names()).size);
assert.equal(commands.count(),commands.CATS.reduce((n,c)=>n+c.commands.length,0));
for(const command of commands.list()){assert.equal(typeof command.run,'function');assert.ok(command.desc);}
const wa=await loadBaileys();assert.equal(typeof wa.default,'function');
const sharp=(await import('sharp')).default;
const img=await sharp({create:{width:16,height:16,channels:4,background:'#339966'}}).webp().toBuffer();
assert.ok(img.length>0);
console.log(JSON.stringify({offline:true,userMenu:bot.controller.userMenu.length,developerMenu:bot.controller.devMenu.length,whatsappCommands:commands.count(),categories:commands.CATS.length,dependenciesImported:true,realTelegramTest:false,realWhatsAppTest:false},null,2));
await manager.shutdown();fs.rmSync(process.env.DATA_DIR,{recursive:true,force:true});
