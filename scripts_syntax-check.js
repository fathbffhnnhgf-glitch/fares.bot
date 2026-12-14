import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const files=[];
function walk(dir){for(const ent of fs.readdirSync(dir,{withFileTypes:true})){const f=path.join(dir,ent.name);if(ent.isDirectory())walk(f);else if(f.endsWith('.js'))files.push(f);}}
for(const dir of ['src','scripts','test'])if(fs.existsSync(dir))walk(dir);
for(const f of files){const result=spawnSync(process.execPath,['--check',f],{encoding:'utf8'});if(result.status!==0){console.error(result.stderr);process.exit(1);}}
console.log(`Syntax OK: ${files.length} JavaScript files`);
