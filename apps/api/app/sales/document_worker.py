"""Resource-bounded OCR subprocess. No network clients, credentials or persistent files."""

import base64
import json
import os
import resource
import subprocess
import sys
import tempfile
from io import BytesIO
from pathlib import Path


def main():
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_AS, (256 * 1024**2, 256 * 1024**2))
    resource.setrlimit(resource.RLIMIT_CPU, (28, 28))
    resource.setrlimit(resource.RLIMIT_FSIZE, (20 * 1024**2, 20 * 1024**2))
    from PIL import ImageOps
    from pypdf import PdfWriter

    from ..dossiers.files import inert_pages, raster, reader
    from .document_assist import MAX_BYTES, Extraction, parse_fields

    data = Extraction.model_validate_json(sys.stdin.buffer.read(6 * 1024**2 + 1))
    texts, images, pages = [], [], 0
    with tempfile.TemporaryDirectory(prefix="jardines-document-") as directory:
        folder = Path(directory)

        def record(image):
            if data.reader == "local":
                texts.append(ocr(image))
                return
            image = ImageOps.exif_transpose(image)
            image.thumbnail((2200, 2200))
            # Fresh raster encoding strips original EXIF/GPS, filenames and PDF actions.
            out = BytesIO()
            image.save(out, format="JPEG", quality=85)
            raw = out.getvalue()
            if not 0 < len(raw) <= MAX_BYTES:
                raise ValueError("prepared_image_too_large")
            images.append(
                {"mime_type": "image/jpeg", "data_base64": base64.b64encode(raw).decode()}
            )

        def ocr(image):
            if not Path("/usr/bin/tesseract").is_file():
                raise FileNotFoundError
            image_path = folder / "input.png"
            image.save(image_path, format="PNG")
            result = subprocess.run(
                ["/usr/bin/tesseract", str(image_path), "stdout", "-l", "spa+eng", "--psm", "6"],
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=15,
                check=True,
            )
            return result.stdout[:50000].decode("utf-8", errors="replace")

        for source in data.files:
            content = base64.b64decode(source.data_base64, validate=True)
            if not 0 < len(content) <= MAX_BYTES:
                raise ValueError("invalid_size")
            if source.mime_type == "application/pdf":
                if not content.startswith(b"%PDF-") or not content.rstrip().endswith(b"%%EOF"):
                    raise ValueError("invalid_pdf")
                doc = reader(content)
                pages += len(doc.pages)
                if pages > 2:
                    raise ValueError("too_many_pages")
                pdf_path = folder / "input.pdf"
                writer = PdfWriter()
                inert_pages(writer, content)
                with pdf_path.open("wb") as target:
                    writer.write(target)
                for index, page in enumerate(doc.pages, 1):
                    text = (page.extract_text() or "")[:25000]
                    if data.reader == "hermes" or len(text.strip()) < 12:
                        if not Path("/usr/bin/pdftoppm").is_file():
                            raise FileNotFoundError
                        subprocess.run(
                            [
                                "/usr/bin/pdftoppm",
                                "-f",
                                str(index),
                                "-l",
                                str(index),
                                "-scale-to",
                                "2000",
                                "-singlefile",
                                "-hide-annotations",
                                "-png",
                                str(pdf_path),
                                str(folder / "page"),
                            ],
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,
                            timeout=10,
                            check=True,
                        )
                        image = raster((folder / "page.png").read_bytes())
                        if data.reader == "hermes":
                            record(image)
                            continue
                        text = ocr(image)
                    texts.append(text)
            else:
                pages += 1
                if pages > 2:
                    raise ValueError("too_many_pages")
                expected = (
                    b"\x89PNG\r\n\x1a\n" if source.mime_type == "image/png" else b"\xff\xd8\xff"
                )
                if not content.startswith(expected):
                    raise ValueError("invalid_mime")
                image = raster(content)
                if image.width * image.height > 8_000_000:
                    raise ValueError("oversized_image")
                image.thumbnail((2200, 2200))
                record(image)
    if data.reader == "hermes":
        print(json.dumps({"images": images}))
        return
    result = parse_fields("\n".join(texts), data.purpose)
    if not result["fields"]:
        result["warnings"].append(
            "No encontramos datos claros. Usa una foto nítida o diligencia los campos manualmente."
        )
    print(json.dumps(result))


if __name__ == "__main__":
    try:
        main()
    except FileNotFoundError:
        print(json.dumps({"error": "document_reader_unavailable"}))
    except Exception:  # noqa: BLE001 - private worker failures intentionally disclose no parser details.
        # Neither raw OCR text nor document bytes are logged or returned on failure.
        print(json.dumps({"error": "document_unreadable"}))
