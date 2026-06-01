const { downloadImage } = require("../lib/zip");

module.exports = async function handler(req, res) {
  try {
    const url = req.query?.url || "";
    const filename = req.query?.filename || "generated-image.jpg";
    const { buffer, contentType } = await downloadImage(url);
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", buffer.length);
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.status(200).send(buffer);
  } catch (error) {
    res.status(400).json({ error: error.message || "下载图片失败。" });
  }
};

module.exports.config = {
  maxDuration: 60
};
