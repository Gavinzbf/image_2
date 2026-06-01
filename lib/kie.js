const crypto = require("crypto");

const MAX_COUNT = 50;
const CREATE_CONCURRENCY = 3;
const ALLOWED_ASPECT_RATIOS = new Set(["auto", "1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16"]);

function safeFileName(name, fallbackExt = "png") {
  const ext = require("path").extname(name || "").replace(/[^a-zA-Z0-9.]/g, "").slice(0, 12);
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
  if (!process.env.KIE_API_KEY) {
    throw new Error("还没有设置 KIE_API_KEY。");
  }
}

async function kieFetch(url, options = {}) {
  assertApiKey();
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${process.env.KIE_API_KEY}`,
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

async function createBatchTasks({ prompt, count, aspectRatio, images }) {
  const safeCount = normalizeCount(count);
  const safeAspectRatio = normalizeAspectRatio(aspectRatio);
  if (!Array.isArray(images) || images.length < 1 || images.length > 5) {
    throw new Error("请上传 1 到 5 张参考图。");
  }
  for (const image of images) {
    if (!String(image.imageBase64 || "").startsWith("data:image/")) {
      throw new Error("参考图里包含无效的图片文件。");
    }
  }

  const referenceImageUrls = await uploadReferenceImages(images.map((image, index) => ({
    imageBase64: String(image.imageBase64),
    fileName: String(image.fileName || `reference-${index + 1}.png`)
  })));

  const tasks = Array.from({ length: safeCount }, (_, index) => ({
    index: index + 1,
    status: "pending",
    progress: 0
  }));

  await runWithConcurrency(tasks, CREATE_CONCURRENCY, async (task) => {
    try {
      task.taskId = await createImageTask({
        prompt,
        referenceImageUrls,
        aspectRatio: safeAspectRatio
      });
      task.status = "waiting";
    } catch (error) {
      task.status = "fail";
      task.error = error.message;
    }
  });

  return {
    id: crypto.randomUUID(),
    status: "running",
    total: safeCount,
    aspectRatio: safeAspectRatio,
    referenceImageUrls,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    tasks
  };
}

async function refreshTasks(tasks) {
  const refreshed = tasks.map((task) => ({ ...task }));
  const activeTasks = refreshed.filter((task) => task.taskId && !["success", "fail"].includes(task.status));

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

  return refreshed;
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
    tasks: (batch.tasks || []).map((task) => ({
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

module.exports = {
  MAX_COUNT,
  ALLOWED_ASPECT_RATIOS,
  createBatchTasks,
  refreshTasks,
  publicBatch
};
