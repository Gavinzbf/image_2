const { downloadAll } = require("../lib/zip");
const { MAX_COUNT } = require("../lib/kie");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  try {
    const urls = Array.isArray(req.body?.urls) ? req.body.urls.filter(Boolean).slice(0, MAX_COUNT) : [];
    if (!urls.length) throw new Error("没有可下载的图片。");
    const zip = await downloadAll(urls);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Length", zip.length);
    res.setHeader("Content-Disposition", 'attachment; filename="generated-images.zip"');
    res.status(200).send(zip);
  } catch (error) {
    res.status(400).json({ error: error.message || "全部下载失败。" });
  }
};

module.exports.config = {
  maxDuration: 60
};
