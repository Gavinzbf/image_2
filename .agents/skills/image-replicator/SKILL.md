---
name: image-replicator
description: Replicate, adapt, or restyle an image either from a user-provided reference image or from prompt-only visual analysis/specification, then call Yunwu AI Gemini/Nano Banana image models and save local outputs. Use when the user asks to recreate an image, avoid using reference images, generate from prompt only, keep subject consistency, change subject, change aspect ratio, change style, produce product images, make main images/detail-page visuals, or generate local image files from Nano Banana Pro, Nano Banana 2, or Nano Banana.
---

# Image Replicator

## Purpose

Use this skill when a user wants Codex to produce a new image through Yunwu AI's native Gemini image API, either with reference images or with prompt-only replication.

Do four things: analyze the target visual, turn visual traits into a reusable prompt, call the selected Nano Banana model, and save outputs locally.

## Safety And Secrets

- Do not write API keys, tokens, or passwords into `SKILL.md`, scripts, prompt files, logs, or saved JSON.
- Prefer `YUNWU_API_KEY` as the environment variable name.
- If the user pasted a key in the chat, use it only for the current runtime if the environment allows secure in-memory use; do not persist it.
- Do not put Chinese prompt text directly into a PowerShell command. Write Chinese prompts into a UTF-8 prompt file, then pass only the file path to the script.
- Before sending Chinese prompt files to the API, quickly inspect the file and stop if it contains `??`, `???`, or the Unicode replacement character `U+FFFD`.

## Default Model Choice

- Use `gemini-3-pro-image-preview` for Nano Banana Pro when the user asks for high fidelity, product images, text rendering, complex composition, or professional assets.
- Use `gemini-3.1-flash-image-preview` for Nano Banana 2 when the user asks for speed, lower latency, more volume, or explicitly names Nano Banana 2.
- Use `gemini-2.5-flash-image` only when the user explicitly asks for classic Nano Banana or lightweight low-latency work.
- If the user names a model, use that model. If the model choice is unclear and cost/speed/quality matters, ask one concise question before generating.

## Mode Selection

- Use reference-image mode when the user wants the model to see an uploaded/local image and preserve details from it.
- Use prompt-only mode when the user explicitly says not to use a reference image, wants a pure text prompt workflow, or wants a reusable prompt that can generate similar images without uploading the source.
- In prompt-only mode, do not pass `--image` to the generation script. Convert the observed image into a complete visual specification first, then generate from that prompt alone.
- If the user asks to "replicate this image with prompt only", still inspect the image yourself to extract traits, but treat your extracted description as the only model input.

## Workflow

1. Confirm the task shape.
   - Identify whether this is reference-image mode or prompt-only mode.
   - In reference-image mode, identify the reference image path or attachment.
   - In prompt-only mode, identify the source image only as something Codex should analyze; do not send it to the generation API.
   - Identify the user's requested change: no change, change subject, change ratio, change style, add/remove elements, product-scene adaptation, or detail-page/main-image output.
   - If aspect ratio is not specified, infer it from the reference image or ask if the output platform requires a specific ratio.

2. Analyze the target image or target visual.
   Extract these points:
   - Subject: category, identity traits, pose, expression, clothing, product shape, materials.
   - Composition: crop, angle, camera distance, focal length feel, perspective, subject placement, whitespace.
   - Background: location, props, texture, depth, environmental cues.
   - Lighting: direction, softness, contrast, shadows, reflections, time of day.
   - Color: dominant palette, saturation, contrast, color temperature.
   - Style: photography, 3D render, illustration, editorial, ecommerce, cinematic, poster, storyboard, etc.
   - Text and branding: visible words, typography, placement, whether text must be preserved or avoided.
   - Non-negotiables: details that must remain consistent.
   - Change request: exactly what should differ from the reference.
   In prompt-only mode, be more explicit than usual. The generation model cannot see the image, so include layout positions, color proportions, typography style, icon placement, object counts, camera angle, and negative constraints.

3. Write a structured prompt.
   Use this order:
   - One-sentence goal.
   - Reference image role: what to preserve and what may change.
   - Visual recipe: subject, composition, background, lighting, color, style, details.
   - Requested change.
   - Output constraints: aspect ratio, resolution, number of variants if requested.
   - Negative constraints: artifacts to avoid.

4. Save the prompt to a UTF-8 file.
   Suggested path:
   `outputs/image-replicator/<task-slug>/prompt.txt`

5. Generate the image with the bundled script.
   Use `scripts/generate_image.py` and pass paths, not long Chinese text, in the command.
   - Reference-image mode: include one or more `--image` arguments.
   - Prompt-only mode: omit all `--image` arguments.

6. Review and iterate.
   - Show the saved output path.
   - If the result misses the reference, revise the prompt using concrete visual deltas.
   - Keep each iteration's prompt and output in the same task folder so the user can compare.

## Prompt Template

Use this template when a reference image will be sent to the API:

```text
目标：基于参考图生成一张新的图片，整体视觉语言高度接近参考图。

参考图作用：
- 保留：{需要保留的主体特征、构图、灯光、色彩、材质、镜头语言}
- 允许变化：{用户要求变化的部分}

画面描述：
- 主体：{主体/产品/人物/场景}
- 构图：{画幅、视角、景别、主体位置、留白}
- 背景：{环境、道具、层次}
- 光线：{光源方向、软硬、阴影、反射}
- 色彩：{主色、辅助色、饱和度、对比度}
- 风格：{摄影/3D/插画/电商/电影感/海报等}
- 细节：{纹理、材质、边缘、表情、服装、包装等}

用户修改要求：
- {换主体 / 换比例 / 换风格 / 增删元素 / 其他}

输出要求：
- 宽高比：{aspect ratio}
- 清晰度：{image size}
- 生成数量：{count}

禁止事项：
- 不要改变{必须一致的元素}
- 不要出现多余文字、水印、畸形结构、错误品牌标识、低清晰度、过度锐化、脏污背景
```

Use this stricter template for prompt-only replication:

```text
目标：不向生成模型提供参考图，只用下面的文字说明复刻目标图片的视觉效果，生成一张新的原创图片。

整体类型：
- {海报 / 品牌规范板 / 产品主图 / 详情页 / 分镜图 / 摄影图 / 插画等}

画幅与布局：
- 宽高比：{aspect ratio}
- 画面结构：{从上到下、从左到右描述每个区域的位置、大小、留白、层级}
- 视觉密度：{简洁 / 中等 / 高密度信息}

主体与元素：
- 主体：{人物、产品、场景、图标、文字模块等}
- 关键元素清单：{元素 1、元素 2、元素 3...}
- 每个元素的位置：{左上、右侧、中部、前景、底部等}

风格配方：
- 构图：{视角、裁切、焦点、景别、透视}
- 光线：{方向、软硬、明暗、阴影}
- 色彩：{主色、辅色、比例、饱和度}
- 材质：{食物、布料、纸张、包装、UI 卡片等}
- 字体/图形：{粗体、手写、无衬线、涂鸦、图标、编号标签等}

需要出现的文字：
- {列出必须出现的文字。若文字准确性很重要，提醒模型优先保证大标题，其他小字可作为装饰性排版。}

输出要求：
- 清晰度：{image size}
- 生成数量：{count}

禁止事项：
- 不要使用参考图输入。
- 不要出现水印、二维码、无意义乱码、布局重叠、主体畸形、低清晰度。
- {补充该任务的专属禁止事项}
```

## Script Usage

Use the script from the skill directory:

```powershell
$env:YUNWU_API_KEY = "<set outside repo>"
python .agents\skills\image-replicator\scripts\generate_image.py `
  --prompt-file outputs\image-replicator\task-001\prompt.txt `
  --image path\to\reference.jpg `
  --output-dir outputs\image-replicator\task-001 `
  --model gemini-3-pro-image-preview `
  --aspect-ratio 1:1 `
  --image-size 2K
```

Prompt-only mode:

```powershell
$env:YUNWU_API_KEY = "<set outside repo>"
python .agents\skills\image-replicator\scripts\generate_image.py `
  --prompt-file outputs\image-replicator\task-001\prompt.txt `
  --output-dir outputs\image-replicator\task-001 `
  --model gemini-3-pro-image-preview `
  --aspect-ratio 4:5 `
  --image-size 2K
```

For Chinese prompts, prefer `--prompt-file`. Use `--prompt` only for short ASCII tests.

## API Reference

Read `references/yunwu-gemini-image-api.md` when you need endpoint details, model mapping, allowed aspect ratios, or response parsing notes.
