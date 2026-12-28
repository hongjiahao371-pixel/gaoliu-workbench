'use strict';
// 微信转存会重写地址、压缩和调色板。只对照本次上传的原件与编辑页已加载的响应，
// 不跟随页面提供的地址下载，不向网页主环境传原件，也不保存图片地址或像素。
const { createHash } = require('node:crypto');
const digest = buf => createHash('sha256').update(buf).digest('hex');
const maxBytes = 8 * 1024 * 1024;

// 在 Chromium 隔离环境执行。PNG 转索引色后微信可能增加 gAMA，比较未做
// 显示器色彩转换的 RGBA。必须逐像素相等，不用相似度阈值放过局部换字。
async function samePixels(src64, dst64, width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width * height > 12000000 || Math.max(width,height) > 16384) return false;
  async function pixels(encoded) {
    const raw = atob(encoded), bytes = new Uint8Array(raw.length);
    for (let i=0; i<raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const bitmap = await createImageBitmap(new Blob([bytes]), {colorSpaceConversion:'none'});
    try {
      if (bitmap.width !== width || bitmap.height !== height) return null;
      const canvas = new OffscreenCanvas(width,height);
      const ctx = canvas.getContext('2d', {willReadFrequently:true});
      if (!ctx) return null;
      ctx.drawImage(bitmap,0,0);
      const data = ctx.getImageData(0,0,width,height).data;
      if (ctx.isContextLost?.()) return null;
      canvas.width = 0;
      return new Uint32Array(data.buffer,data.byteOffset,width*height);
    } finally { bitmap.close(); }
  }
  try {
    const a = await pixels(src64);
    if (!a) return false;
    const b = await pixels(dst64);
    if (!b) return false;
    for (let i=0; i<a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  } catch (_) { return false; }
}

function staticImage(buf) {
  // 动图只接受文件完全相同，不能由第一帧推断整图。未知格式也不交给画布。
  return (buf.subarray(0,8).toString('hex') === '89504e470d0a1a0a' && !buf.includes('acTL')) ||
    (buf[0] === 255 && buf[1] === 216 && buf[2] === 255 && !buf.includes('MPF\0')) ||
    (buf.toString('ascii',0,4) === 'RIFF' && buf.toString('ascii',8,12) === 'WEBP' && !buf.includes('ANIM'));
}

// 每次出现都按原文位置核对，重复引用允许复用已通过的同一原件和同一响应。
async function verifyWechatImages(cdp, page, originals, images, resolveSource) {
  if (!Array.isArray(originals) || !Array.isArray(images) || !originals.length ||
      originals.length !== images.length || originals.length > 100 ||
      !originals.every(Boolean) || !images.every(Boolean)) return false;
  try {
    if (new URL(page.url).origin !== 'https://mp.weixin.qq.com') return false;
    return await cdp.session(page.webSocketDebuggerUrl, async send => {
      await send('Page.enable', {});
      const {frameTree} = await send('Page.getResourceTree', {});
      if (frameTree.frame.url !== page.url) return false;
      const frameId = frameTree.frame.id;
      const resources = new Map(frameTree.resources.map(item => [item.url,item]));
      let executionContextId;
      const checked = new Map();
      for (let i=0; i<images.length; i++) {
        const {url,w,h} = images[i], source = originals[i];
        const remote = new URL(url), resource = resources.get(url);
        if (remote.origin !== 'https://mmbiz.qpic.cn' || remote.username || remote.password ||
            resource?.type !== 'Image' || resource.failed || resource.canceled ||
            !Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 ||
            !Number.isFinite(resource.contentSize) || resource.contentSize <= 0 || resource.contentSize > maxBytes) return false;
        const prev = checked.get(url);
        if (prev) {
          if (prev.hash !== source.hash || prev.w !== w || prev.h !== h) return false;
          continue;
        }
        const original = resolveSource(source.src).buf;
        if (!original?.length || original.length > maxBytes || digest(original) !== source.hash) return false;
        const cached = await send('Page.getResourceContent', {frameId,url});
        if (!cached.base64Encoded || !cached.content || cached.content.length > Math.ceil(maxBytes/3)*4) return false;
        const actual = Buffer.from(cached.content,'base64');
        if (!actual.equals(original)) {
          if (!staticImage(original) || !staticImage(actual)) return false;
          if (!executionContextId) {
            ({executionContextId} = await send('Page.createIsolatedWorld', {frameId,worldName:'gaoliu.image.verify'}));
            if (!executionContextId) return false;
          }
          const result = await send('Runtime.callFunctionOn', {
            executionContextId, functionDeclaration:samePixels.toString(),
            arguments:[original.toString('base64'),cached.content,w,h].map(value=>({value})),
            returnByValue:true, awaitPromise:true
          });
          if (result.exceptionDetails || result.result?.value !== true) return false;
        }
        checked.set(url,{hash:source.hash,w,h});
      }
      return true;
    }, 15000);
  } catch (_) {
    // 保存回执已确认。取不到缓存、页面变化或超时均保留核对提示，绝不再点一次保存。
    return false;
  }
}

module.exports = { digest, samePixels, verifyWechatImages };
