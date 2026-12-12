'use strict';
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const version = read('app.js').match(/\bservice:\s*true,\s*version:\s*['"](\d+\.\d+\.\d+)['"]/)?.[1];
if (!version || !read('index.html').includes('v' + version + ' · NAS 工作台')) {
  throw new Error('请核对 app.js 服务版本和 index.html 工作台版本');
}
console.log(version);
