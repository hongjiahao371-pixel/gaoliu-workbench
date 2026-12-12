'use strict';
/* 稿流 · AI 智能排版与元数据引擎
   零外部 npm 依赖，纯 Node.js 原生 fetch 调用标准 OpenAI 兼容 /chat/completions 接口。
   核心特性：
   1) 内置 7 套常用服务商预设（DeepSeek / 通义千问 / 智谱 / Kimi / 硅基流动 / 本地 Ollama / 自定义）
   2) 图片占位符锁定引擎（[[IMG_1]]...）：100% 防丢图、防篡改图片路径，漏图自动安全兜底插回
   3) 长文按章节/段落切片保序排版，接口返回截断标记时拒绝覆盖原稿
   4) 自动过滤思考模型 <think>...</think> 标签与多余 ```markdown 外壳
*/

const AI_PROVIDERS = [
  { key: 'deepseek',    name: 'DeepSeek',        baseUrl: 'https://api.deepseek.com/v1',                       model: 'deepseek-chat',            needKey: true,  hint: '性价比极高，中文长文排版稳' },
  { key: 'qwen',        name: '通义千问 (阿里云)', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus',                needKey: true,  hint: '阿里云百炼 OpenAI 兼容模式' },
  { key: 'zhipu',       name: '智谱 GLM',         baseUrl: 'https://open.bigmodel.cn/api/paas/v4',              model: 'glm-4-flash',              needKey: true,  hint: 'GLM-4 系列，支持免费/高速模型' },
  { key: 'kimi',        name: 'Kimi (月之暗面)',   baseUrl: 'https://api.moonshot.cn/v1',                        model: 'moonshot-v1-32k',          needKey: true,  hint: '长上下文表现优秀' },
  { key: 'siliconflow', name: '硅基流动',          baseUrl: 'https://api.siliconflow.cn/v1',                     model: 'Qwen/Qwen2.5-72B-Instruct',needKey: true,  hint: '聚合多家开源旗舰模型' },
  { key: 'ollama',      name: '本地 / 局域网 Ollama', baseUrl: 'http://127.0.0.1:11434/v1',                     model: 'qwen2.5:14b',              needKey: false, hint: '填局域网 IP 如 http://192.168.5.x:11434/v1，免 Key' },
  { key: 'custom',      name: '自定义 OpenAI 兼容', baseUrl: '',                                                 model: '',                         needKey: false, hint: '支持 LM Studio / llama.cpp / OneAPI / OpenRouter' }
];

const AI_MODES = [
  {
    key: 'preserve',
    name: '保原字精排（推荐）',
    desc: '不改作者原话与观点，仅做长段拆分、补充小标题、关键结论加粗、金句引用与对比表格',
    prompt: [
      '你是资深中文科技与自媒体排版编辑。请对用户提供的文章进行【保原字精排】，输出干净的 Markdown。',
      '【严格铁律】',
      '1. 严禁篡改作者原意、数据和口吻，尽量保持原文措辞不变，只做排版结构优化；绝不编造原文没有的事实或参数。',
      '2. 严禁修改、删除或移动任何图片占位符 [[IMG_1]]、[[IMG_2]]... 它们必须原样、完整、按原先后顺序独占一行保留（上下留空行）。',
      '3. 将超过 4 行的长段落合理拆分为节奏舒适的短段（每段 2~4 行），提升手机端阅读呼吸感。',
      '4. 根据内容逻辑提炼清晰的二级/三级标题（## / ###），避免堆砌冗余序号；不要在正文最开头重复输出文章大标题（# ）。',
      '5. 对核心结论、关键实测数据、核心观点使用 **加粗** 突出（克制使用，每段最多 1~2 处，不要整段加粗）。',
      '6. 将最精辟的判断或总结句改为引用块（> 句），将明显的并列要点转为无序/有序列表，将多组参数/方案对比转为标准 Markdown 表格，将命令或代码片段用带语言标记的 ``` 代码块包裹。',
      '7. 只输出排版后的 Markdown 正文，不要输出任何开场白、解释、总结语或外层 ```markdown 围栏。'
    ].join('\n')
  },
  {
    key: 'wechat',
    name: '公众号深度精排',
    desc: '开篇提炼导语引用卡片、强章节层次感、金句高亮与文末要点收束，适合深度长文',
    prompt: [
      '你是头部科技微信公众号资深主编。请将用户文章精排为高完读率的公众号长文 Markdown。',
      '【核心要求】',
      '1. 尊重原文核心事实、观点与实测数据，绝不虚构任何参数；仅可微调少量过渡句使章节更流畅。',
      '2. 严禁修改、删除任何图片占位符 [[IMG_1]]、[[IMG_2]]... 必须原样、按原顺序独占一行保留（上下空行）。',
      '3. 在正文最开头提炼 1 段 50~90 字的「核心看点 / 导语」放在引用块（> ）中；若为长文分段切片的后续片段，则无需重复加开篇导语。',
      '4. 用有吸引力的 ## / ### 小标题划分清晰章节，长段拆短（手机端 3~4 行一段），重点数据与核心结论用 **加粗** 点睛。',
      '5. 合理运用引用块（> ）呈现金句、列表梳理优缺点、Markdown 表格呈现参数/对比、``` 代码块呈现命令与配置。',
      '6. 只输出排版后的 Markdown 正文，不要任何开场白、解释说明或外层 ```markdown 围栏。'
    ].join('\n')
  },
  {
    key: 'light',
    name: '知乎 / 头条轻阅读',
    desc: '短段快节奏、结论前置、要点列表化，大幅提升首屏留存与快速扫读体验',
    prompt: [
      '你是知乎与今日头条爆款内容编辑。请将文章重排为「结论先行、短段快节奏、适合快速扫读」的 Markdown。',
      '【核心要求】',
      '1. 保留原文全部事实、数据与真实体验，不编造信息；精简少量啰嗦口水过渡词，让节奏更紧凑。',
      '2. 严禁修改、删除任何图片占位符 [[IMG_1]]、[[IMG_2]]... 必须原样、按原顺序独占一行保留（上下空行）。',
      '3. 每段尽量不超过 3 行，核心观点前置并 **加粗**，多用简洁列表（- ）与清晰的 ## 小标题，关键对比整理为 Markdown 表格。',
      '4. 只输出排版后的 Markdown 正文，不要任何开场白、解释或外层 ```markdown 围栏。'
    ].join('\n')
  },
  {
    key: 'polish',
    name: '轻度润色 + 精排',
    desc: '顺手修正错别字、标点语病与口播冗余，同时完成结构化精排（保持自然人味）',
    prompt: [
      '你是注重自然人味的中文编辑。请对文章进行【轻度润色 + 结构化精排】，输出 Markdown。',
      '【核心要求】',
      '1. 修正错别字、标点错误、明显病句与口播重复词（如“然后呢”“就是说”），但必须保留作者真实口吻与个人风格，严禁改成生硬的“AI 翻译腔 / 营销公文腔”（禁用“综上所述”“值得一提的是”“赋能”“让我们一起来看”等套话）。',
      '2. 严禁改动任何真实数据、型号与事实；严禁修改、删除任何图片占位符 [[IMG_1]]、[[IMG_2]]... 必须原样按顺序独占一行保留。',
      '3. 拆分长段、提炼清晰的 ## / ### 小标题、关键数据 **加粗**、金句用 > 引用块、对比用表格、代码用代码块。',
      '4. 只输出排版后的 Markdown 正文，不要任何开场白、说明或外层 ```markdown 围栏。'
    ].join('\n')
  }
];

function getProvider(key) {
  return AI_PROVIDERS.find(function (p) { return p.key === key; }) || AI_PROVIDERS[0];
}
function getMode(key) {
  return AI_MODES.find(function (m) { return m.key === key; }) || AI_MODES[0];
}

/* 智能规范化 OpenAI 兼容聊天端点：容忍用户只填域名、带 /v1、或已完整写到 /chat/completions */
function buildChatEndpoint(baseUrl) {
  let u = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!u) throw new Error('请先在「账号与设置 → AI 智能排版」中填写接口地址（Base URL）');
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  if (/\/chat\/completions$/i.test(u)) return u;
  if (/\/v\d+(?:alpha|beta)?$/i.test(u) || /\/compatible-mode\/v1$/i.test(u) || /\/paas\/v4$/i.test(u)) {
    return u + '/chat/completions';
  }
  return u + '/v1/chat/completions';
}

/* 清洗思考模型的 <think>...</think> 与外层 ```markdown 围栏 */
function cleanModelOutput(text) {
  let s = String(text || '').replace(/\r\n/g, '\n');
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fence = s.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i);
  if (fence) s = fence[1].trim();
  return s;
}

/* 100% 防丢图保护：抽离 Markdown 图片与 HTML <img> 为不可破坏占位符 [[IMG_1]] ... */
function protectImages(md) {
  const images = [];
  const src = String(md || '').replace(/\r\n/g, '\n');
  // 两种语法同轮扫描才能保持混排顺序。URL 内逐字符匹配，避免缺右括号时反复回溯。
  let out = src.replace(/!\[[^\]\n]*\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"]*")?\)|<img\b[^>]*>/gi, function (match) {
    const idx = images.push(match);
    return '\n\n[[IMG_' + idx + ']]\n\n';
  });
  out = out.replace(/\n{3,}/g, '\n\n').trim();
  return { text: out, images: images };
}

/* 精准还原占位符；若模型遗漏任一图片，按相邻前驱位置安全插回，确保 0 丢图 */
function restoreImages(md, images) {
  if (!images || !images.length) return { text: String(md || '').trim(), total: 0, missingRecovered: 0 };
  const src = String(md || '');
  const token = /\*{0,2}\\?\[\\?\[\s*IMG[_\s-]?(\d+)\s*\\?\]\\?\]\*{0,2}/gi;
  const used = new Set();
  for (const m of src.matchAll(token)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= images.length) used.add(n);
  }
  // 以占位符的位置还原，不按图片内容查找。首图缺失时补到首个锚点之前，
  // 其余缺图补到前一张之后，重复使用同一图片也能保留原文顺序。
  const anchors = Array.from(used).sort(function (a, b) { return a - b; });
  const missingRecovered = images.length - anchors.length;
  let start = 0, index = 0;
  let out = src.replace(token, function (all, numStr) {
    const n = Number(numStr);
    if (n < 1 || n > images.length) return all;
    if (!used.delete(n)) return '';
    const end = ++index < anchors.length ? anchors[index] - 1 : images.length;
    const group = images.slice(start, end).join('\n\n');
    start = end;
    return '\n\n' + group + '\n\n';
  });
  if (!anchors.length) out += '\n\n' + images.join('\n\n');
  out = out.replace(/\n{3,}/g, '\n\n').trim();
  return { text: out, total: images.length, missingRecovered: missingRecovered };
}

/* 长文优先按标题及空行分段。没有空行的长段落也按句末或行末分片。 */
function splitIntoChunks(text, maxChars) {
  const limit = Math.max(2, Math.floor(Number(maxChars) || 4400));
  const s = String(text || '').trim();
  if (s.length <= limit) return [s];
  // 保留完整代码围栏和表格。跨分片时模型会给半张表格补表头、给半个代码块补围栏。
  const paragraphs = [];
  let rows = [], inCode = false;
  for (const line of s.split('\n')) {
    if (/^\s*```/.test(line)) inCode = !inCode;
    if (line || inCode) rows.push(line);
    else if (rows.length) { paragraphs.push(rows.join('\n')); rows = []; }
  }
  if (rows.length) paragraphs.push(rows.join('\n'));
  const paras = paragraphs.flatMap(function (para) {
    if (/^\s*```|^\s*\|?\s*:?-{2,}:?\s*\|/m.test(para)) return [para];
    const parts = [];
    while (para.length > limit) {
      let cut = limit;
      for (let j = limit - 1; j >= limit * 0.5; j--) {
        if (/[\n。！？；.!?]/.test(para[j])) { cut = j + 1; break; }
      }
      if (/[\uD800-\uDBFF]/.test(para[cut - 1])) cut--;
      parts.push(para.slice(0, cut));
      para = para.slice(cut);
    }
    parts.push(para);
    return parts;
  });
  const chunks = [];
  let cur = '';
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    const sep = cur ? '\n\n' : '';
    const isHeading = /^#{1,3}\s+/.test(p);
    if (cur && ((cur.length + sep.length + p.length > limit) || (isHeading && cur.length > limit * 0.65))) {
      chunks.push(cur);
      cur = p;
    } else {
      cur += sep + p;
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

/* 发起 OpenAI 兼容 /chat/completions 请求 */
async function callChatCompletion(cfg, messages, opts) {
  opts = opts || {};
  const provider = getProvider(cfg.provider || 'deepseek');
  const endpoint = buildChatEndpoint(cfg.baseUrl || provider.baseUrl);
  const model = String(cfg.model || provider.model || '').trim();
  if (!model) throw new Error('请先填写模型名称（Model）');
  const apiKey = String(cfg.apiKey || '').trim();
  if (provider.needKey && !apiKey) {
    throw new Error('请先在「账号与设置 → AI 智能排版」中填写 ' + provider.name + ' 的 API Key');
  }

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = 'Bearer ' + apiKey;

  const payload = {
    model: model,
    messages: messages,
    temperature: typeof opts.temperature === 'number' ? opts.temperature : (typeof cfg.temperature === 'number' ? cfg.temperature : 0.35),
    stream: false
  };
  if (opts.maxTokens) payload.max_tokens = opts.maxTokens;

  const timeoutMs = opts.timeoutMs || 150000;
  const ac = new AbortController();
  const timer = setTimeout(function () { ac.abort(); }, timeoutMs);
  const t0 = Date.now();
  let resp, rawText;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(payload),
      signal: ac.signal
    });
    rawText = await resp.text();
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('AI 接口响应超时（已等待 ' + Math.round(timeoutMs / 1000) + ' 秒），请检查网络或换用更快的模型');
    throw new Error('无法连接到 AI 接口（' + endpoint + '）：' + (e.message || String(e)));
  } finally {
    clearTimeout(timer);
  }

  let data = null;
  try { data = JSON.parse(rawText); } catch (e) {}
  if (!resp.ok) {
    const errMsg = (data && data.error && (data.error.message || data.error.code)) || (data && data.message) || rawText.slice(0, 180) || ('HTTP ' + resp.status);
    throw new Error('AI 接口报错（HTTP ' + resp.status + '）：' + errMsg);
  }
  const choice = data && Array.isArray(data.choices) && data.choices[0];
  if (choice && choice.finish_reason === 'length') {
    throw new Error('AI 输出达到长度上限，结果不完整，请缩短待处理内容或换用支持更长输出的模型');
  }
  if (choice && choice.finish_reason === 'content_filter') throw new Error('AI 未返回完整内容，请检查模型返回状态');
  const raw = choice && choice.message && choice.message.content;
  const content = typeof raw === 'string' ? cleanModelOutput(raw) : '';
  if (!content || /^<think>/i.test(content)) {
    throw new Error('AI 接口返回为空，请确认模型名是否正确');
  }
  return {
    content: content,
    elapsedMs: Date.now() - t0,
    usage: (data && data.usage) || null,
    model: (data && data.model) || model
  };
}

/* 测试模型连通性 */
async function testConnection(cfg) {
  const res = await callChatCompletion(cfg || {}, [
    { role: 'system', content: '你是连接测试助手，只需回复两个字：正常' },
    { role: 'user', content: '请回复：正常' }
  ], { temperature: 0, maxTokens: 32, timeoutMs: 25000 });
  return {
    ok: true,
    model: res.model,
    elapsedMs: res.elapsedMs,
    reply: res.content.slice(0, 40)
  };
}

/* AI 配套元数据生成（摘要 + 话题标签 + 3 个备选标题） */
async function generateMeta(cfg, input) {
  const title = String((input && input.title) || '').trim();
  const raw = String((input && input.raw) || '').trim();
  if (!raw && !title) throw new Error('请先录入文章内容');

  // 去掉图片路径并截取前 3600 字足够提炼精准摘要、标签与爆款标题
  const plain = raw
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/```[\s\S]*?```/g, '[代码块]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 3600);

  const sys = [
    '你是资深自媒体运营主编，请根据用户文章生成配套发布元数据，严格返回合法 JSON（不要任何解释文字或 Markdown 围栏）。',
    'JSON 格式必须严格为：',
    '{"summary":"45~70字高信息密度一句话摘要，无营销套话","tags":["标签1","标签2","标签3","标签4","标签5"],"titles":[{"style":"干货直给","title":"..."},{"style":"悬念好奇","title":"..."},{"style":"实测对比","title":"..."}]}',
    '要求：每个备选标题严格控制在 16~28 个汉字以内，真实贴合正文、不做低俗标题党，不编造正文没有的数据。'
  ].join('\n');

  const user = (title ? ('原标题：' + title + '\n\n') : '') + '正文内容：\n' + plain;
  const res = await callChatCompletion(cfg || {}, [
    { role: 'system', content: sys },
    { role: 'user', content: user }
  ], { temperature: 0.55, maxTokens: 600, timeoutMs: 45000 });

  let parsed = null;
  try {
    const jm = res.content.match(/\{[\s\S]*\}/);
    parsed = JSON.parse(jm ? jm[0] : res.content);
  } catch (e) {
    throw new Error('模型未返回标准 JSON 元数据，请重试');
  }
  const summary = String((parsed && parsed.summary) || '').trim().slice(0, 120);
  const tagsArr = Array.isArray(parsed && parsed.tags) ? parsed.tags : String((parsed && parsed.tags) || '').split(/[,，、#\s]+/);
  const tags = tagsArr.map(function (x) { return String(x || '').replace(/^#/, '').trim(); }).filter(Boolean).slice(0, 6).join(', ');
  const titles = (Array.isArray(parsed && parsed.titles) ? parsed.titles : []).map(function (item) {
    if (typeof item === 'string') return { style: '推荐', title: item.trim() };
    return { style: String((item && item.style) || '推荐').trim(), title: String((item && item.title) || '').trim() };
  }).filter(function (x) { return !!x.title; }).slice(0, 4);

  return {
    summary: summary,
    tags: tags,
    titles: titles,
    elapsedMs: res.elapsedMs,
    model: res.model
  };
}

/* AI 智能排版主入口（防丢图 + 超长文自动分段 + 可选同步生成元数据） */
async function formatArticle(cfg, input) {
  const raw = String((input && input.raw) || '').trim();
  const title = String((input && input.title) || '').trim();
  if (!raw) throw new Error('正文为空，请先输入或导入文章内容');

  const mode = getMode((input && input.mode) || (cfg && cfg.mode) || 'preserve');
  const customPrompt = String((input && input.customPrompt) !== undefined ? input.customPrompt : ((cfg && cfg.customPrompt) || '')).trim();
  const withMeta = !!(input && input.withMeta);

  // 1. 锁定所有图片占位符，100% 防丢图
  const prot = protectImages(raw);
  const chunks = splitIntoChunks(prot.text, 4400);

  let sysPrompt = mode.prompt;
  if (customPrompt) {
    sysPrompt += '\n\n【用户额外排版偏好】\n' + customPrompt;
  }

  const outChunks = [];
  let totalElapsed = 0;
  let usedModel = '';
  for (let i = 0; i < chunks.length; i++) {
    const segHint = chunks.length > 1
      ? ('（当前为长文第 ' + (i + 1) + '/' + chunks.length + ' 段切片，请只排版这一片段并完整保留其中的 [[IMG_x]] 占位符，不要凭空补写前文或结尾）\n\n')
      : '';
    const userPrompt = (title && i === 0 ? ('文章标题（仅作上下文参考，正文开头不要重复输出 # 标题）：' + title + '\n\n') : '') +
      segHint + chunks[i];
    const r = await callChatCompletion(cfg || {}, [
      { role: 'system', content: sysPrompt },
      { role: 'user', content: userPrompt }
    ], { timeoutMs: 160000 });
    outChunks.push(r.content);
    totalElapsed += r.elapsedMs;
    usedModel = r.model;
  }

  // 2. 合并切片并 100% 还原全部图片
  const merged = outChunks.join('\n\n');
  const restored = restoreImages(merged, prot.images);

  // 3. 可选配套生成摘要 / 标签 / 3 个备选标题
  let meta = null;
  let metaWarning = '';
  if (withMeta) {
    try {
      meta = await generateMeta(cfg, { title: title, raw: restored.text });
      totalElapsed += meta.elapsedMs;
    } catch (me) {
      metaWarning = me.message;
    }
  }

  return {
    markdown: restored.text,
    mode: mode.key,
    modeName: mode.name,
    model: usedModel,
    chunks: chunks.length,
    imagesTotal: restored.total,
    imagesRecovered: restored.missingRecovered,
    elapsedMs: totalElapsed,
    meta: meta,
    metaWarning: metaWarning
  };
}

/* AI 智能改写短标题（用于头条/什么值得买/小黑盒等 ≤30 字平台，严格语义完整不截断） */
async function shortenTitle(cfg, input) {
  const title = String((input && input.title) || '').trim();
  const raw = String((input && input.raw) || '').trim();
  const limit = Math.max(12, Math.min(40, Number((input && input.limit) || 30)));
  if (!title) throw new Error('请先填写文章主标题');

  const sys = [
    '你是资深自媒体标题编辑。请把用户提供的长标题重新浓缩改写为 3 个严格不超过 ' + limit + ' 个字的短标题，用于今日头条、什么值得买、小黑盒等 30 字上限平台。',
    '要求：',
    '1. 每个候选标题必须严格 <= ' + limit + ' 个字符（含标点、数字和英文字母），推荐 20~' + limit + ' 字，语义必须完整通顺，绝不能生硬截断半句话。',
    '2. 必须保留原标题最核心的主体/型号/对比对象与关键结论或数字，不可凭空捏造数据。',
    '3. 3 个候选风格分别为：「精准浓缩」「干货数据」「痛点悬念」。',
    '4. 只返回合法 JSON：{"titles":[{"style":"精准浓缩","title":"..."},{"style":"干货数据","title":"..."},{"style":"痛点悬念","title":"..."}]}，不要输出任何额外文字。'
  ].join('\n');

  const excerpt = raw ? ('\n\n正文开头摘要参考：\n' + raw.replace(/!\[[^\]]*\]\([^)]+\)/g, '').slice(0, 600)) : '';
  const r = await callChatCompletion(cfg || {}, [
    { role: 'system', content: sys },
    { role: 'user', content: '原主标题（' + title.length + '字）：' + title + excerpt }
  ], { temperature: 0.4, timeoutMs: 45000 });

  let parsed = null;
  try {
    const m = r.content.match(/\{[\s\S]*\}/);
    parsed = JSON.parse(m ? m[0] : r.content);
  } catch (e) {
    throw new Error('AI 返回短标题格式异常');
  }
  const list = Array.isArray(parsed && parsed.titles) ? parsed.titles : [];
  const valid = list.map(function (it) {
    const t = String((it && it.title) || (typeof it === 'string' ? it : '')).replace(/^["'「『]|["'」』]$/g, '').trim();
    return { style: String((it && it.style) || '推荐').slice(0, 10), title: t };
  }).filter(function (x) { return x.title && x.title.length <= limit && x.title.length >= 8; });

  if (!valid.length) throw new Error('AI 未返回符合 ' + limit + ' 字上限的短标题');
  return { titles: valid.slice(0, 4), model: r.model, elapsedMs: r.elapsedMs };
}

module.exports = {
  AI_PROVIDERS,
  AI_MODES,
  getProvider,
  getMode,
  buildChatEndpoint,
  cleanModelOutput,
  protectImages,
  restoreImages,
  splitIntoChunks,
  testConnection,
  generateMeta,
  shortenTitle,
  formatArticle
};
