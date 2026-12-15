"""AWS Lambda handler for API Gateway HTTP API v2."""

from __future__ import annotations

import base64
import json
from typing import Any

from ..api_core import TomasitaApp

_APP: TomasitaApp | None = None


def get_app() -> TomasitaApp:
    global _APP
    if _APP is None:
        _APP = TomasitaApp()
    return _APP


def _cors_headers() -> dict[str, str]:
    return {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type,Authorization",
        "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
    }


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    http_ctx = event.get("requestContext", {}).get("http", {})
    method = (http_ctx.get("method") or event.get("httpMethod") or "GET").upper()
    path = event.get("rawPath") or http_ctx.get("path") or event.get("path") or "/api/health"

    if method == "OPTIONS":
        return {"statusCode": 204, "headers": _cors_headers(), "body": ""}

    body_data: dict[str, Any] = {}
    raw_body = event.get("body")
    if raw_body:
        if event.get("isBase64Encoded"):
            raw_body = base64.b64decode(raw_body).decode("utf-8")
        try:
            parsed = json.loads(raw_body)
            if isinstance(parsed, dict):
                body_data = parsed
        except json.JSONDecodeError:
            return {
                "statusCode": 400,
                "headers": _cors_headers(),
                "body": json.dumps({"error": "JSON inválido en el cuerpo de la solicitud."}, ensure_ascii=False),
            }

    app = get_app()
    status_code, response_payload = app.handle_request(method=method, path=path, body=body_data)

    return {
        "statusCode": status_code,
        "headers": _cors_headers(),
        "body": json.dumps(response_payload, ensure_ascii=False),
    }
