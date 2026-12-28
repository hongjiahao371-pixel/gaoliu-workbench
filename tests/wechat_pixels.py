"""Offline Chrome regression for the WeChat draft image comparator."""
from base64 import b64encode
from pathlib import Path
from struct import pack
import subprocess
import zlib

from playwright.sync_api import sync_playwright


def png(width, height, pixels, level=6, gamma=None, palette=None):
    """Build RGBA and indexed PNGs independently of Chrome's decoder."""
    def chunk(kind, data):
        return pack(">I", len(data)) + kind + data + pack(">I", zlib.crc32(kind + data))

    stride = width if palette else 4 * width
    assert len(pixels) == stride * height
    rows = b"".join(b"\0" + pixels[i:i + stride] for i in range(0, len(pixels), stride))
    color_type = 3 if palette else 6
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", pack(">IIBBBBB", width, height, 8, color_type, 0, 0, 0))
    if gamma is not None:
        data += chunk(b"gAMA", pack(">I", gamma))
    if palette:
        data += chunk(b"PLTE", palette)
    data += chunk(b"IDAT", zlib.compress(rows, level)) + chunk(b"IEND", b"")
    return b64encode(data).decode("ascii")


def run():
    comparator = subprocess.check_output(
        ["node", "-e", "process.stdout.write(require('./wechat_images').samePixels.toString())"],
        cwd=Path(__file__).resolve().parents[1], text=True)
    w, h = 17, 9
    blue = bytes((28, 92, 196, 255))
    green = bytes((19, 136, 80, 255))
    rgba = blue * (w * h - 1) + green
    original = png(w, h, rgba, level=0)
    compressed = png(w, h, rgba, level=9)
    indexed = png(w, h, bytes(w * h - 1) + b"\x01", gamma=45455, palette=blue[:3] + green[:3])
    alpha = bytes((0, 0, 0, 0, 26, 116, 195, 127)) + rgba[8:]
    cases = [
        ("recompressed", original, compressed, w, h, True),
        ("gamma metadata", original, png(w, h, rgba, gamma=100000), w, h, True),
        ("palette and gamma metadata", original, indexed, w, h, True),
        ("one channel in last pixel", original, png(w, h, rgba[:-2] + bytes((81, 255))), w, h, False),
        ("different picture", original, png(w, h, green * (w * h)), w, h, False),
        ("same colors reordered", original, png(w, h, green + rgba[:-4]), w, h, False),
        ("different dimensions", original, png(h, w, rgba), w, h, False),
        ("wrong expected dimensions", original, compressed, h, w, False),
        ("transparent", png(w, h, alpha, level=0), png(w, h, alpha, level=9), w, h, True),
        ("changed alpha", png(w, h, alpha), png(w, h, alpha[:7] + b"\x80" + alpha[8:]), w, h, False),
        ("broken image", original, b64encode(b"not an image").decode("ascii"), w, h, False),
    ]
    assert original != compressed
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--disable-background-networking"])
        context = browser.new_context(offline=True, service_workers="block")
        context.route("**/*", lambda route: route.abort())
        page = context.new_page()
        for label, src, dst, width, height, expected in cases:
            result = page.evaluate("args => (" + comparator + ")(...args)", [src, dst, width, height])
            assert result is expected, (label, expected, result)
        page.evaluate("OffscreenCanvasRenderingContext2D.prototype.isContextLost = () => true")
        result = page.evaluate("args => (" + comparator + ")(...args)", [original, compressed, w, h])
        assert result is False, "lost canvas context"
        browser.close()
    print(f"微信公众号配图逐像素核对通过，离线 Chrome 共 {len(cases)+1} 项")


if __name__ == "__main__":
    run()
