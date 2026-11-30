#!/usr/bin/env python3
"""Shiba-style indigo dither for blog hero images.

Usage: python3 scripts/theme-dither.py <input.png> <output.png> [pixel_size] [palette]

Downscales, applies a 4x4 Bayer ordered dither, quantizes to the
indigo palette, and upscales with nearest neighbour for crisp
retro pixels. Requires numpy + Pillow.
"""
import sys
import numpy as np
from PIL import Image

PALETTES = {
    # Canonical Shiba indigo palette for dark hero artwork.
    "indigo-dusk": np.array([
        [5, 5, 7],        # canvas deep
        [42, 26, 168],    # accent deep
        [177, 166, 255],  # dark accent tint
        [243, 244, 248],  # crisp light neutral
    ], dtype=np.float32),
    # Canonical theme tokens (design.md), light mode:
    # background, surface-elevated, border, accent, foreground
    "shiba-light": np.array([
        [243, 244, 248],
        [255, 255, 255],
        [223, 226, 234],
        [59, 50, 232],
        [10, 10, 10],
    ], dtype=np.float32),
    # Canonical theme tokens, dark mode:
    "shiba-dark": np.array([
        [7, 7, 10],
        [23, 23, 29],
        [43, 45, 56],
        [177, 166, 255],
        [255, 255, 255],
    ], dtype=np.float32),
    # Marketing uses the same canonical tokens.
    "shiba-marketing-light": np.array([
        [243, 244, 248],
        [255, 255, 255],
        [223, 226, 234],
        [59, 50, 232],
        [10, 10, 10],
    ], dtype=np.float32),
    "shiba-marketing-dark": np.array([
        [7, 7, 10],
        [23, 23, 29],
        [43, 45, 56],
        [177, 166, 255],
        [255, 255, 255],
    ], dtype=np.float32),
}

# 4x4 Bayer matrix for ordered dithering
BAYER_4X4 = np.array([
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
], dtype=np.float32) / 16.0 - 0.5


def theme_dither(input_path, output_path, pixel_size=2, strength=35.0,
                palette="indigo-dusk"):
    img = Image.open(input_path).convert("RGB")
    pal = PALETTES.get(palette, PALETTES["indigo-dusk"])

    small_w = max(1, img.width // pixel_size)
    small_h = max(1, img.height // pixel_size)
    img_small = img.resize((small_w, small_h), Image.Resampling.BILINEAR)

    arr = np.array(img_small, dtype=np.float32)
    h, w, _ = arr.shape

    tiled_bayer = np.tile(BAYER_4X4, (h // 4 + 1, w // 4 + 1))[:h, :w]
    tiled_bayer = tiled_bayer[:, :, np.newaxis]

    dithered = np.clip(arr + tiled_bayer * strength, 0, 255)

    diff = dithered[:, :, np.newaxis, :] - pal[np.newaxis, np.newaxis, :, :]
    dist = np.sum(diff ** 2, axis=-1)
    indices = np.argmin(dist, axis=-1)
    out_arr = pal[indices].astype(np.uint8)

    out_img = Image.fromarray(out_arr)
    out_img = out_img.resize(
        (small_w * pixel_size, small_h * pixel_size), Image.Resampling.NEAREST
    )
    out_img.save(output_path)
    print(f"Generated Shiba-style image: {output_path} (palette={palette})")


if __name__ == "__main__":
    src, dst = sys.argv[1], sys.argv[2]
    px = int(sys.argv[3]) if len(sys.argv) > 3 else 2
    pal_name = sys.argv[4] if len(sys.argv) > 4 else "indigo-dusk"
    theme_dither(src, dst, pixel_size=px, palette=pal_name)

