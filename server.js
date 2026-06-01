const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const kieLib = require("./lib/kie");

const PORT = Number(process.env.PORT || 5177);
const KIE_API_KEY = process.env.KIE_API_KEY || "";
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const MAX_COUNT = 50;
const MAX_BODY_BYTES = 18 * 1024 * 1024;
const CREATE_CONCURRENCY = 3;
const ALLOWED_ASPECT_RATIOS = new Set(["auto", "1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16"]);

const batches = new Map();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml; charset=utf-8"
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("请求体太大，请换一张小于 10MB 的参考图。"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("请求 JSON 格式不正确。"));
      }
    });
    req.on("error", reject);
  });
}

function safeFileName(name, fallbackExt = "png") {
  const ext = path.extname(name || "").replace(/[^a-zA-Z0-9.]/g, "").slice(0, 12);
  const cleanExt = ext || `.${fallbackExt}`;
  return `reference-${Date.now()}-${crypto.randomBytes(4).toString("hex")}${cleanExt}`;
}

function normalizeCount(value) {
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) {
    throw new Error(`生成数量需要是 1 到 ${MAX_COUNT} 之间的整数。`);
  }
  return count;
}

function normalizeAspectRatio(value) {
  const aspectRatio = String(value || "auto").trim();
  if (!ALLOWED_ASPECT_RATIOS.has(aspectRatio)) {
    throw new Error("生成比例不支持，请选择页面里的比例选项。");
  }
  return aspectRatio;
}

function assertApiKey() {
  if (!KIE_API_KEY) {
    throw new Error("还没有设置 KIE_API_KEY，请先在 PowerShell 里设置环境变量后再启动。");
  }
}

async function kieFetch(url, options = {}) {
  assertApiKey();
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${KIE_API_KEY}`,
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!response.ok) {
    throw new Error(data.msg || data.message || `KIE 请求失败：HTTP ${response.status}`);
  }
  return data;
}

async function uploadReferenceImage({ imageBase64, fileName, index = 0 }) {
  const data = await kieFetch("https://kieai.redpandaai.co/api/file-base64-upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      base64Data: imageBase64,
      uploadPath: "images/batch-image-tool",
      fileName: safeFileName(`${index + 1}-${fileName}`)
    })
  });

  const url = data?.data?.fileUrl || data?.data?.downloadUrl;
  if (!url) {
    throw new Error("参考图上传成功，但响应里没有可用的图片 URL。");
  }
  return url;
}

async function uploadReferenceImages(images) {
  const urls = [];
  for (let index = 0; index < images.length; index++) {
    const url = await uploadReferenceImage({
      imageBase64: images[index].imageBase64,
      fileName: images[index].fileName,
      index
    });
    urls.push(url);
  }
  return urls;
}

async function createImageTask({ prompt, referenceImageUrls, aspectRatio }) {
  const data = await kieFetch("https://api.kie.ai/api/v1/jobs/createTask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-image-2-image-to-image",
      input: {
        prompt,
        input_urls: referenceImageUrls,
        aspect_ratio: aspectRatio
      }
    })
  });

  const taskId = data?.data?.taskId;
  if (!taskId) {
    throw new Error(data?.msg || "创建生图任务失败：响应里没有 taskId。");
  }
  return taskId;
}

async function getTaskInfo(taskId) {
  const url = `https://api.kie.ai/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`;
  const data = await kieFetch(url);
  const record = data?.data || {};
  let resultJson = {};
  if (typeof record.resultJson === "string" && record.resultJson.trim()) {
    try {
      resultJson = JSON.parse(record.resultJson);
    } catch {
      resultJson = {};
    }
  } else if (record.resultJson && typeof record.resultJson === "object") {
    resultJson = record.resultJson;
  }

  return {
    state: record.state || "unknown",
    progress: Number(record.progress || 0),
    failCode: record.failCode || "",
    failMsg: record.failMsg || "",
    creditsConsumed: record.creditsConsumed || 0,
    resultUrls: Array.isArray(resultJson.resultUrls) ? resultJson.resultUrls : []
  };
}

async function runWithConcurrency(items, limit, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor++];
      await worker(item);
    }
  });
  await Promise.all(runners);
}

async function startBatch(batchId, payload) {
  const batch = batches.get(batchId);
  if (!batch) return;

  try {
    batch.status = "uploading";
    batch.referenceImageUrls = await uploadReferenceImages(payload.images);
    batch.status = "creating";

    await runWithConcurrency(batch.tasks, CREATE_CONCURRENCY, async (task) => {
      task.status = "creating";
      try {
        task.taskId = await createImageTask({
          prompt: batch.prompt,
          referenceImageUrls: batch.referenceImageUrls,
          aspectRatio: batch.aspectRatio
        });
        task.status = "waiting";
      } catch (error) {
        task.status = "fail";
        task.error = error.message;
      }
    });

    batch.status = "running";
    batch.updatedAt = Date.now();
  } catch (error) {
    batch.status = "fail";
    batch.error = error.message;
    batch.updatedAt = Date.now();
  }
}

async function refreshBatch(batch) {
  if (!batch || batch.status === "uploading" || batch.status === "creating") {
    return batch;
  }

  const activeTasks = batch.tasks.filter((task) => {
    return task.taskId && !["success", "fail"].includes(task.status);
  });

  await runWithConcurrency(activeTasks, 5, async (task) => {
    try {
      const info = await getTaskInfo(task.taskId);
      task.status = info.state;
      task.progress = info.progress;
      task.creditsConsumed = info.creditsConsumed;
      if (info.state === "success") {
        task.imageUrl = info.resultUrls[0] || "";
        task.resultUrls = info.resultUrls;
      }
      if (info.state === "fail") {
        task.error = info.failMsg || info.failCode || "任务失败。";
      }
    } catch (error) {
      task.lastPollError = error.message;
    }
  });

  const done = batch.tasks.every((task) => ["success", "fail"].includes(task.status));
  if (done) batch.status = "done";
  batch.updatedAt = Date.now();
  return batch;
}

function publicBatch(batch) {
  return {
    id: batch.id,
    status: batch.status,
    error: batch.error || "",
    total: batch.total,
    createdAt: batch.createdAt,
    updatedAt: batch.updatedAt,
    referenceImageUrls: batch.referenceImageUrls || [],
    aspectRatio: batch.aspectRatio || "auto",
    tasks: batch.tasks.map((task) => ({
      index: task.index,
      status: task.status,
      taskId: task.taskId || "",
      progress: task.progress || 0,
      imageUrl: task.imageUrl || "",
      resultUrls: task.resultUrls || [],
      error: task.error || task.lastPollError || "",
      creditsConsumed: task.creditsConsumed || 0
    }))
  };
}

function serveStatic(req, res) {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);
  const pathname = decodeURIComponent(requestUrl.pathname === "/" ? "/index.html" : requestUrl.pathname);
  const filePath = path.normalize(path.join(PUBLIC_DIR, pathname));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendText(res, 404, "Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": mimeTypes[ext] || "application/octet-stream" });
    res.end(content);
  });
}

async function proxyDownload(res, url, filename) {
  const target = new URL(url);
  if (!["https:", "http:"].includes(target.protocol)) {
    throw new Error("只能下载 http 或 https 图片地址。");
  }
  const response = await fetch(target);
  if (!response.ok) {
    throw new Error(`下载图片失败：HTTP ${response.status}`);
  }
  const contentType = response.headers.get("content-type") || "application/octet-stream";
  const buffer = Buffer.from(await response.arrayBuffer());
  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": buffer.length,
    "Content-Disposition": `attachment; filename="${filename || "generated-image"}"`
  });
  res.end(buffer);
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const dosDate = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, date: dosDate };
}

function createZip(files) {
  const localParts = [];
  const centralParts = [];
  const { time, date } = dosDateTime();
  let offset = 0;

  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const data = file.data;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += local.length + name.length + data.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, end]);
}

function extensionFromContentType(contentType, fallback = "jpg") {
  if (contentType.includes("png")) return "png";
  if (contentType.includes("webp")) return "webp";
  if (contentType.includes("jpeg") || contentType.includes("jpg")) return "jpg";
  return fallback;
}

async function downloadAll(urls) {
  const files = [];
  for (let index = 0; index < urls.length; index++) {
    const target = new URL(urls[index]);
    if (!["https:", "http:"].includes(target.protocol)) {
      throw new Error("全部下载里包含无效图片地址。");
    }
    const response = await fetch(target);
    if (!response.ok) {
      throw new Error(`第 ${index + 1} 张图片下载失败：HTTP ${response.status}`);
    }
    const contentType = response.headers.get("content-type") || "";
    const ext = extensionFromContentType(contentType);
    files.push({
      name: `generated-${String(index + 1).padStart(2, "0")}.${ext}`,
      data: Buffer.from(await response.arrayBuffer())
    });
  }
  return createZip(files);
}

async function handleApi(req, res) {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);

  try {
    if (req.method === "GET" && requestUrl.pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        hasApiKey: Boolean(KIE_API_KEY),
        maxCount: MAX_COUNT,
        aspectRatios: Array.from(ALLOWED_ASPECT_RATIOS)
      });
      return;
    }

    if (req.method === "POST" && requestUrl.pathname === "/api/generate") {
      const body = await readJsonBody(req);
      const prompt = String(body.prompt || "").trim();
      if (!prompt) throw new Error("请先输入提示词。");
      const batch = await kieLib.createBatchTasks({
        prompt,
        count: body.count,
        aspectRatio: body.aspectRatio,
        images: body.images
      });
      sendJson(res, 202, { batchId: batch.id, batch: kieLib.publicBatch(batch) });
      return;
    }

    if (req.method === "POST" && requestUrl.pathname === "/api/tasks") {
      const body = await readJsonBody(req);
      const tasks = Array.isArray(body.tasks) ? body.tasks : [];
      if (!tasks.length) throw new Error("没有可查询的任务。");
      const refreshed = await kieLib.refreshTasks(tasks);
      sendJson(res, 200, { tasks: refreshed, updatedAt: Date.now() });
      return;
    }

    if (req.method === "GET" && requestUrl.pathname === "/api/download") {
      const url = requestUrl.searchParams.get("url") || "";
      const filename = requestUrl.searchParams.get("filename") || "generated-image.jpg";
      await proxyDownload(res, url, filename);
      return;
    }

    if (req.method === "POST" && requestUrl.pathname === "/api/download-all") {
      const body = await readJsonBody(req);
      const urls = Array.isArray(body.urls) ? body.urls.filter(Boolean).slice(0, MAX_COUNT) : [];
      if (!urls.length) throw new Error("没有可下载的图片。");
      const zip = await downloadAll(urls);
      res.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Length": zip.length,
        "Content-Disposition": `attachment; filename="generated-images.zip"`
      });
      res.end(zip);
      return;
    }

    sendJson(res, 404, { error: "接口不存在。" });
  } catch (error) {
    sendJson(res, 400, { error: error.message || "请求失败。" });
  }
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith("/api/")) {
    handleApi(req, res);
    return;
  }
  serveStatic(req, res);
});

server.listen(PORT, () => {
  console.log(`Local batch image tool: http://localhost:${PORT}`);
  if (!KIE_API_KEY) {
    console.log("KIE_API_KEY is not set. Set it before generating images.");
  }
});
