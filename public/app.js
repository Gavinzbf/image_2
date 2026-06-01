const imageInput = document.querySelector("#imageInput");
const previewList = document.querySelector("#previewList");
const uploadTitle = document.querySelector("#uploadTitle");
const uploadSubtitle = document.querySelector("#uploadSubtitle");
const clearImagesButton = document.querySelector("#clearImagesButton");
const dropZone = document.querySelector("#dropZone");
const promptInput = document.querySelector("#promptInput");
const countInput = document.querySelector("#countInput");
const aspectRatioInput = document.querySelector("#aspectRatioInput");
const countOptions = document.querySelectorAll(".count-option");
const form = document.querySelector("#generateForm");
const startButton = document.querySelector("#startButton");
const message = document.querySelector("#message");
const apiStatus = document.querySelector("#apiStatus");
const resultGrid = document.querySelector("#resultGrid");
const summaryText = document.querySelector("#summaryText");
const downloadAllButton = document.querySelector("#downloadAllButton");
const progressWrap = document.querySelector("#progressWrap");
const progressFill = document.querySelector("#progressFill");
const imageDialog = document.querySelector("#imageDialog");
const dialogImage = document.querySelector("#dialogImage");
const closeDialog = document.querySelector("#closeDialog");

let selectedImages = [];
let currentBatchId = "";
let currentBatch = null;
let pollTimer = null;

function setMessage(text, isError = false) {
  message.textContent = text;
  message.classList.toggle("error", isError);
}

function setBusy(isBusy) {
  startButton.disabled = isBusy;
  startButton.textContent = isBusy ? "生成中" : "开始生成";
}

function formatStatus(status) {
  const map = {
    pending: "等待",
    uploading: "上传中",
    creating: "创建中",
    waiting: "排队中",
    queuing: "排队中",
    generating: "生成中",
    success: "成功",
    fail: "失败",
    done: "完成",
    running: "运行中"
  };
  return map[status] || status || "未知";
}

function formatAspectRatio(value) {
  const selected = [...aspectRatioInput.options].find((option) => option.value === value);
  return selected ? selected.textContent : value || "自动";
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取图片失败。"));
    reader.readAsDataURL(file);
  });
}

function downloadUrl(url, filename) {
  return `/api/download?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(filename)}`;
}

async function checkHealth() {
  try {
    const response = await fetch("/api/health");
    const data = await response.json();
    if (data.hasApiKey) {
      apiStatus.textContent = `接口就绪，最多 ${data.maxCount} 张`;
      apiStatus.className = "status-pill ready";
    } else {
      apiStatus.textContent = "缺少 KIE_API_KEY";
      apiStatus.className = "status-pill error";
      setMessage("请先在 PowerShell 设置 KIE_API_KEY，然后重新启动服务。", true);
    }
  } catch {
    apiStatus.textContent = "本地服务异常";
    apiStatus.className = "status-pill error";
  }
}

function syncCountButtons() {
  const value = String(countInput.value);
  countOptions.forEach((button) => {
    button.classList.toggle("active", button.dataset.count === value);
  });
}

countOptions.forEach((button) => {
  button.addEventListener("click", () => {
    countInput.value = button.dataset.count;
    syncCountButtons();
  });
});

countInput.addEventListener("input", () => {
  const value = Math.max(1, Math.min(50, Number(countInput.value || 1)));
  countInput.value = String(value);
  syncCountButtons();
});

async function handleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  if (selectedImages.length + files.length > 5) {
    setMessage(`最多只能上传 5 张参考图。当前已有 ${selectedImages.length} 张，请清空后重选或少传几张。`, true);
    imageInput.value = "";
    return;
  }

  const images = [];
  for (const file of files) {
    if (!file.type.startsWith("image/")) {
      setMessage("参考图里包含非图片文件，请重新选择。", true);
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setMessage("单张参考图建议小于 10MB。请压缩后再上传。", true);
      return;
    }
    images.push({
      file,
      dataUrl: await fileToDataUrl(file)
    });
  }

  selectedImages = [...selectedImages, ...images];
  previewList.hidden = false;
  previewList.innerHTML = selectedImages.map((item, index) => `
    <div class="preview-item">
      <img src="${item.dataUrl}" alt="参考图 ${index + 1}" />
      <span>${index + 1}. ${item.file.name}</span>
    </div>
  `).join("");
  uploadTitle.textContent = `已上传 ${selectedImages.length} 张参考图`;
  uploadSubtitle.textContent = "继续上传会追加到当前顺序后面";
  clearImagesButton.disabled = false;
  imageInput.value = "";
  setMessage("");
}

imageInput.addEventListener("change", () => {
  handleFiles(imageInput.files);
});

["dragenter", "dragover"].forEach((eventName) => {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add("dragging");
  });
});

["dragleave", "drop"].forEach((eventName) => {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove("dragging");
  });
});

dropZone.addEventListener("drop", (event) => {
  handleFiles(event.dataTransfer.files);
});

clearImagesButton.addEventListener("click", () => {
  selectedImages = [];
  imageInput.value = "";
  previewList.hidden = true;
  previewList.innerHTML = "";
  uploadTitle.textContent = "上传参考图";
  uploadSubtitle.textContent = "支持 1 到 5 张，PNG、JPG、WEBP，单张建议小于 10MB";
  clearImagesButton.disabled = true;
  setMessage("");
});

function renderEmpty() {
  resultGrid.innerHTML = `
    <div class="empty-state">
      <strong>结果会显示在这里</strong>
      <span>生成中可以离开输入区，页面会自动刷新任务状态。</span>
    </div>
  `;
}

function renderBatch(batch) {
  const successTasks = batch.tasks.filter((task) => task.status === "success" && task.imageUrl);
  const failCount = batch.tasks.filter((task) => task.status === "fail").length;
  const finished = successTasks.length + failCount;
  const percent = batch.total ? Math.round((finished / batch.total) * 100) : 0;

  summaryText.textContent = `比例：${formatAspectRatio(batch.aspectRatio)}。已完成 ${finished}/${batch.total}，成功 ${successTasks.length}，失败 ${failCount}`;
  progressWrap.hidden = false;
  progressFill.style.width = `${percent}%`;
  downloadAllButton.disabled = successTasks.length === 0;

  resultGrid.innerHTML = batch.tasks.map((task) => {
    const isSuccess = task.status === "success" && task.imageUrl;
    const isFail = task.status === "fail";
    const badgeClass = isSuccess ? "success" : isFail ? "fail" : "";
    const thumb = isSuccess
      ? `<img src="${task.imageUrl}" alt="生成图 ${task.index}" loading="lazy" />`
      : isFail
        ? `<span class="badge fail">${task.error || "任务失败"}</span>`
        : `<span class="loading-mark" aria-label="生成中"></span>`;
    const viewButton = isSuccess
      ? `<button type="button" class="mini-button" data-view="${task.imageUrl}">查看</button>`
      : `<button type="button" class="mini-button" disabled>查看</button>`;
    const downloadButton = isSuccess
      ? `<a class="mini-button primary" href="${downloadUrl(task.imageUrl, `generated-${String(task.index).padStart(2, "0")}.jpg`)}">下载</a>`
      : `<button type="button" class="mini-button primary" disabled>下载</button>`;

    return `
      <article class="result-card">
        <div class="thumb">${thumb}</div>
        <div class="card-body">
          <div class="card-title">
            <span>第 ${task.index} 张</span>
            <span class="badge ${badgeClass}">${formatStatus(task.status)}</span>
          </div>
          <div class="card-actions">
            ${viewButton}
            ${downloadButton}
          </div>
        </div>
      </article>
    `;
  }).join("");
}

async function pollBatch() {
  if (!currentBatch) return;
  try {
    const response = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tasks: currentBatch.tasks })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "查询任务失败。");
    currentBatch = {
      ...currentBatch,
      status: data.tasks.every((task) => ["success", "fail"].includes(task.status)) ? "done" : "running",
      updatedAt: data.updatedAt,
      tasks: data.tasks
    };
    renderBatch(currentBatch);

    const shouldStop = currentBatch.status === "done";
    if (shouldStop) {
      clearInterval(pollTimer);
      pollTimer = null;
      setBusy(false);
      setMessage("生成完成，可以查看或下载图片。");
    }
  } catch (error) {
    setMessage(error.message, true);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const prompt = promptInput.value.trim();
  const count = Number(countInput.value);
  const aspectRatio = aspectRatioInput.value;

  if (!selectedImages.length) {
    setMessage("请先上传 1 到 5 张参考图。", true);
    return;
  }
  if (!prompt) {
    setMessage("请先输入提示词。", true);
    return;
  }
  if (!Number.isInteger(count) || count < 1 || count > 50) {
    setMessage("生成数量需要在 1 到 50 之间。", true);
    return;
  }

  clearInterval(pollTimer);
  setBusy(true);
  setMessage("正在提交批量任务。");
  summaryText.textContent = "任务提交中。";
  progressWrap.hidden = true;
  renderEmpty();

  try {
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        count,
        aspectRatio,
        images: selectedImages.map((item) => ({
          imageBase64: item.dataUrl,
          fileName: item.file.name
        }))
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "创建批量任务失败。");
    currentBatchId = data.batchId;
    currentBatch = data.batch;
    renderBatch(currentBatch);
    setMessage("任务已提交，正在上传参考图并创建生图任务。");
    pollTimer = setInterval(pollBatch, 3500);
    pollBatch();
  } catch (error) {
    setBusy(false);
    setMessage(error.message, true);
  }
});

resultGrid.addEventListener("click", (event) => {
  const button = event.target.closest("[data-view]");
  if (!button) return;
  dialogImage.src = button.dataset.view;
  imageDialog.showModal();
});

closeDialog.addEventListener("click", () => {
  imageDialog.close();
});

downloadAllButton.addEventListener("click", async () => {
  if (!currentBatch) return;
  downloadAllButton.disabled = true;
  downloadAllButton.textContent = "打包中";
  try {
    const urls = currentBatch.tasks
      .filter((task) => task.status === "success" && task.imageUrl)
      .map((task) => task.imageUrl);
    if (!urls.length) throw new Error("还没有可下载的图片。");

    const zipResponse = await fetch("/api/download-all", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls })
    });
    if (!zipResponse.ok) {
      const errorData = await zipResponse.json().catch(() => ({}));
      throw new Error(errorData.error || "全部下载失败。");
    }
    const blob = await zipResponse.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "generated-images.zip";
    document.body.appendChild(link);
    link.click();
    URL.revokeObjectURL(link.href);
    link.remove();
  } catch (error) {
    setMessage(error.message, true);
  } finally {
    downloadAllButton.textContent = "全部下载";
    downloadAllButton.disabled = false;
  }
});

renderEmpty();
syncCountButtons();
checkHealth();
