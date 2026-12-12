'use strict';
const path = require('node:path');
const { issueSetupKey } = require('./auth');
const args = process.argv.slice(2).join(' ');
if (args!=='init' && args!=='reset --confirm') {
  console.error('用法：node auth-cli.js init（初始化或重新生成未用的码）\n      node auth-cli.js reset --confirm（重设管理员并撤销所有设备）');
  process.exitCode=1;
} else {
  try { process.stdout.write(issueSetupKey(path.join(__dirname,'data'),args==='reset --confirm')+'\n'); }
  catch(e) { console.error(e.message); process.exitCode=1; }
}
