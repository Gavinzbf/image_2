# Yunwu Gemini Image API Notes

Use this reference when calling Yunwu AI's native Gemini image endpoint for prompt-only image generation or image editing with a reference image.

## Endpoint

Base pattern:

```text
POST https://yunwu.ai/v1beta/models/{model}:generateContent
```

Authentication expected by the user-provided Yunwu format:

```text
Authorization: Bearer <API_KEY>
Content-Type: application/json
Query: ?key=<API_KEY>
```

Do not print the full URL after adding `key=...`.

## Model Mapping

- Nano Banana Pro: `gemini-3-pro-image-preview`
- Nano Banana 2: `gemini-3.1-flash-image-preview`
- Nano Banana: `gemini-2.5-flash-image`

Use Pro for high-fidelity reference replication, product images, precise details, and complex layout. Use Nano Banana 2 for speed or volume.

## Request Body Shape

Prompt-only request:

```json
{
  "contents": [
    {
      "role": "user",
      "parts": [
        { "text": "Prompt text here" }
      ]
    }
  ],
  "generationConfig": {
    "responseModalities": ["TEXT", "IMAGE"],
    "imageConfig": {
      "aspectRatio": "1:1",
      "imageSize": "2K"
    }
  }
}
```

Yunwu native format with image input:

```json
{
  "contents": [
    {
      "role": "user",
      "parts": [
        { "text": "Prompt text here" },
        {
          "inline_data": {
            "mime_type": "image/jpeg",
            "data": "<BASE64_IMAGE>"
          }
        }
      ]
    }
  ],
  "generationConfig": {
    "responseModalities": ["TEXT", "IMAGE"],
    "imageConfig": {
      "aspectRatio": "1:1",
      "imageSize": "2K"
    }
  }
}
```

If Yunwu returns an error about `imageConfig`, retry with REST-style `responseFormat.image`:

```json
{
  "generationConfig": {
    "responseModalities": ["TEXT", "IMAGE"],
    "responseFormat": {
      "image": {
        "aspectRatio": "1:1",
        "imageSize": "2K"
      }
    }
  }
}
```

The bundled script supports both styles with `--config-style imageConfig` or `--config-style responseFormat`.

## Aspect Ratios And Image Sizes

Common aspect ratios:

```text
1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9, 21:9
```

Gemini 3.1 Flash Image Preview also supports very narrow/wide ratios:

```text
1:4, 4:1, 1:8, 8:1
```

Common image sizes:

```text
1K, 2K, 4K
```

`512` is intended for Gemini 3.1 Flash Image Preview. For Nano Banana Pro, default to `2K` unless the user asks otherwise.

## Response Parsing

Generated images usually appear under:

```text
candidates[0].content.parts[].inlineData.data
candidates[0].content.parts[].inline_data.data
```

Save every image part returned by the API. Save text parts separately as generation notes because the model may return useful warnings or explanations.
