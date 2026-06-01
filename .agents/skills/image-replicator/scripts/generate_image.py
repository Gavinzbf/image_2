#!/usr/bin/env python3
"""Call Yunwu Gemini image generation and save returned image parts locally."""

from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import os
from pathlib import Path
from typing import Any
from urllib import error, parse, request


DEFAULT_ENDPOINT = "https://yunwu.ai/v1beta/models/{model}:generateContent"
MODEL_ALIASES = {
    "pro": "gemini-3-pro-image-preview",
    "nano-banana-pro": "gemini-3-pro-image-preview",
    "banana2": "gemini-3.1-flash-image-preview",
    "nano-banana-2": "gemini-3.1-flash-image-preview",
    "banana": "gemini-2.5-flash-image",
    "nano-banana": "gemini-2.5-flash-image",
}
IMAGE_EXTENSIONS = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
}


def read_prompt(args: argparse.Namespace) -> str:
    if args.prompt_file:
        text = Path(args.prompt_file).read_text(encoding="utf-8")
    else:
        text = args.prompt or ""
    if not text.strip():
        raise SystemExit("Prompt is empty. Use --prompt-file or --prompt.")
    if any(marker in text for marker in ("???", "??", "\ufffd")):
        raise SystemExit("Prompt appears to contain mojibake markers. Fix the UTF-8 prompt file first.")
    return text


def image_part(path: str) -> dict[str, Any]:
    image_path = Path(path)
    if not image_path.is_file():
        raise SystemExit(f"Image not found: {image_path}")
    mime_type = mimetypes.guess_type(image_path.name)[0] or "application/octet-stream"
    data = base64.b64encode(image_path.read_bytes()).decode("ascii")
    return {"inline_data": {"mime_type": mime_type, "data": data}}


def image_config(args: argparse.Namespace) -> dict[str, str]:
    config: dict[str, str] = {}
    if args.aspect_ratio:
        config["aspectRatio"] = args.aspect_ratio
    if args.image_size:
        config["imageSize"] = args.image_size
    return config


def build_body(args: argparse.Namespace, prompt: str) -> dict[str, Any]:
    parts: list[dict[str, Any]] = [{"text": prompt}]
    parts.extend(image_part(path) for path in args.image)

    generation_config: dict[str, Any] = {"responseModalities": ["TEXT", "IMAGE"]}
    config = image_config(args)
    if config:
        if args.config_style == "imageConfig":
            generation_config["imageConfig"] = config
        elif args.config_style == "responseFormat":
            generation_config["responseFormat"] = {"image": config}
        else:
            generation_config["imageConfig"] = config
            generation_config["responseFormat"] = {"image": config}

    return {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": generation_config,
    }


def scrubbed_error(exc: error.HTTPError) -> str:
    try:
        body = exc.read().decode("utf-8", errors="replace")
    except Exception:
        body = "<unable to read response body>"
    return f"HTTP {exc.code} from Yunwu API. Response body:\n{body}"


def call_api(args: argparse.Namespace, body: dict[str, Any]) -> dict[str, Any]:
    api_key = os.environ.get(args.api_key_env)
    if not api_key:
        raise SystemExit(f"Missing API key. Set environment variable {args.api_key_env}.")

    model = MODEL_ALIASES.get(args.model, args.model)
    endpoint = args.endpoint.format(model=model)
    separator = "&" if "?" in endpoint else "?"
    url = endpoint + separator + parse.urlencode({"key": api_key})
    payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = request.Request(
        url,
        data=payload,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )

    try:
        with request.urlopen(req, timeout=args.timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except error.HTTPError as exc:
        raise SystemExit(scrubbed_error(exc)) from exc
    except error.URLError as exc:
        raise SystemExit(f"Could not reach Yunwu API: {exc.reason}") from exc


def iter_parts(value: Any):
    if isinstance(value, dict):
        if "parts" in value and isinstance(value["parts"], list):
            for part in value["parts"]:
                yield part
        for child in value.values():
            yield from iter_parts(child)
    elif isinstance(value, list):
        for child in value:
            yield from iter_parts(child)


def save_outputs(args: argparse.Namespace, response_data: dict[str, Any]) -> list[Path]:
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    prefix = args.output_prefix

    (output_dir / "response.json").write_text(
        json.dumps(response_data, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    saved: list[Path] = []
    text_parts: list[str] = []
    image_index = 1

    for part in iter_parts(response_data):
        if not isinstance(part, dict):
            continue
        if part.get("text"):
            text_parts.append(str(part["text"]))
        inline_data = part.get("inlineData") or part.get("inline_data")
        if isinstance(inline_data, dict) and inline_data.get("data"):
            mime_type = inline_data.get("mimeType") or inline_data.get("mime_type") or "image/png"
            extension = IMAGE_EXTENSIONS.get(str(mime_type).lower(), ".bin")
            output_path = output_dir / f"{prefix}_{image_index:02d}{extension}"
            output_path.write_bytes(base64.b64decode(inline_data["data"]))
            saved.append(output_path)
            image_index += 1

    if text_parts:
        (output_dir / "response_text.md").write_text("\n\n".join(text_parts), encoding="utf-8")

    if not saved:
        raise SystemExit(f"No image data found in response. Saved raw response to {output_dir / 'response.json'}.")
    return saved


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Generate or edit images via Yunwu Gemini image API.")
    parser.add_argument("--prompt-file", help="UTF-8 text file containing the prompt.")
    parser.add_argument("--prompt", help="Prompt text. Prefer --prompt-file for non-ASCII prompts.")
    parser.add_argument("--image", action="append", default=[], help="Reference image path. Repeat for multiple images.")
    parser.add_argument("--output-dir", default="outputs/image-replicator", help="Directory for generated files.")
    parser.add_argument("--output-prefix", default="generated", help="Filename prefix for generated images.")
    parser.add_argument("--model", default="gemini-3-pro-image-preview", help="Model ID or alias: pro, banana2, banana.")
    parser.add_argument("--aspect-ratio", default="1:1", help="Example: 1:1, 4:5, 16:9, 9:16.")
    parser.add_argument("--image-size", default="2K", help="Example: 1K, 2K, 4K, or 512 for supported models.")
    parser.add_argument(
        "--config-style",
        choices=("imageConfig", "responseFormat", "both"),
        default="imageConfig",
        help="Yunwu spec uses imageConfig; Google REST examples may use responseFormat.image.",
    )
    parser.add_argument("--api-key-env", default="YUNWU_API_KEY", help="Environment variable that stores the API key.")
    parser.add_argument("--endpoint", default=DEFAULT_ENDPOINT, help="Endpoint template containing {model}.")
    parser.add_argument("--timeout", type=int, default=180, help="Request timeout in seconds.")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    prompt = read_prompt(args)
    body = build_body(args, prompt)
    response_data = call_api(args, body)
    saved = save_outputs(args, response_data)
    for path in saved:
        print(path)


if __name__ == "__main__":
    main()
