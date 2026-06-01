const { MAX_COUNT, ALLOWED_ASPECT_RATIOS } = require("../lib/kie");

module.exports = async function handler(req, res) {
  res.status(200).json({
    ok: true,
    hasApiKey: Boolean(process.env.KIE_API_KEY),
    maxCount: MAX_COUNT,
    aspectRatios: Array.from(ALLOWED_ASPECT_RATIOS)
  });
};
