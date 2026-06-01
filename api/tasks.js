const { refreshTasks } = require("../lib/kie");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  try {
    const tasks = Array.isArray(req.body?.tasks) ? req.body.tasks : [];
    if (!tasks.length) throw new Error("没有可查询的任务。");
    const refreshed = await refreshTasks(tasks);
    res.status(200).json({ tasks: refreshed, updatedAt: Date.now() });
  } catch (error) {
    res.status(400).json({ error: error.message || "查询任务失败。" });
  }
};

module.exports.config = {
  maxDuration: 60
};
