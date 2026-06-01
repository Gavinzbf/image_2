const { createBatchTasks, publicBatch } = require("../lib/kie");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  try {
    const body = req.body || {};
    const prompt = String(body.prompt || "").trim();
    if (!prompt) throw new Error("请先输入提示词。");

    const batch = await createBatchTasks({
      prompt,
      count: body.count,
      aspectRatio: body.aspectRatio,
      images: body.images
    });

    res.status(202).json({ batchId: batch.id, batch: publicBatch(batch) });
  } catch (error) {
    res.status(400).json({ error: error.message || "创建批量任务失败。" });
  }
};

module.exports.config = {
  maxDuration: 60
};
