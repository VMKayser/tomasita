"""Amazon S3 storage service with local filesystem fallback and stable preview URLs."""

from __future__ import annotations

import base64
import mimetypes
from pathlib import Path
import time
import uuid

from ..config import Settings

KNOWN_SAMPLE_FILES: frozenset[str] = frozenset(
    {
        "receta-cardiologia.png",
        "receta-endocrinologia.png",
        "receta-traumatologia.png",
        "receta-riesgo-negligencia.png",
        "caja-losartan.png",
        "caja-metformina.png",
        "caja-ibuprofeno.png",
        "caja-aspirina.png",
        "caja-diazepam.png",
        "pastilla-suelta.png",
    }
)


class S3MediaService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._presigned_cache: dict[str, tuple[float, str]] = {}
        self._local_data_uri_cache: dict[str, str] = {}

    def store_bytes(
        self,
        data: bytes,
        prefix: str,
        filename: str,
        content_type: str = "image/png",
    ) -> str:
        safe_name = Path(filename).name.replace(" ", "_") or "upload.bin"
        key = f"{prefix}/{uuid.uuid4().hex[:8]}-{safe_name}"

        if self.settings.is_aws and self.settings.s3_media_bucket:
            import boto3

            s3 = boto3.client("s3", region_name=self.settings.aws_region)
            s3.put_object(
                Bucket=self.settings.s3_media_bucket,
                Key=key,
                Body=data,
                ContentType=content_type,
            )
            return key

        target = self.settings.local_data_dir / "uploads" / key
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return f"local://{key}"

    def load_sample_bytes(self, filename: str) -> bytes | None:
        path = self.settings.sample_assets_dir / Path(filename).name
        if path.exists():
            return path.read_bytes()
        return None

    def resolve_preview_url(self, s3_key: str) -> str | None:
        """Resolve a stable, flicker-free preview URL for stored prescription or box images."""
        key = (s3_key or "").strip()
        if not key or key in ("manual-input", "local-camera"):
            return None

        # Match synthetic sample assets stored with random prefix e.g. '<uuid>-caja-losartan.png'
        basename = Path(key.removeprefix("local://")).name
        for known in KNOWN_SAMPLE_FILES:
            if basename == known or basename.endswith(f"-{known}"):
                return f"/samples/{known}"

        if key.startswith("local://"):
            cached_uri = self._local_data_uri_cache.get(key)
            if cached_uri:
                return cached_uri
            rel = key.removeprefix("local://").lstrip("/")
            path = self.settings.local_data_dir / "uploads" / rel
            if path.exists() and path.is_file() and path.stat().st_size <= 850_000:
                mime, _ = mimetypes.guess_type(path.name)
                mime_type = mime or "image/png"
                encoded = base64.b64encode(path.read_bytes()).decode("ascii")
                data_uri = f"data:{mime_type};base64,{encoded}"
                self._local_data_uri_cache[key] = data_uri
                return data_uri
            return None

        if self.settings.is_aws and self.settings.s3_media_bucket:
            now = time.monotonic()
            cached = self._presigned_cache.get(key)
            if cached and now < cached[0]:
                return cached[1]
            try:
                import boto3

                s3 = boto3.client("s3", region_name=self.settings.aws_region)
                url = s3.generate_presigned_url(
                    "get_object",
                    Params={"Bucket": self.settings.s3_media_bucket, "Key": key},
                    ExpiresIn=3600,
                )
                # Cache for 45 minutes so polling never mutates URL and forces image reloads
                self._presigned_cache[key] = (now + 2700.0, url)
                return url
            except Exception:
                return None

        return None
