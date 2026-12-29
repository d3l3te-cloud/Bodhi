from __future__ import annotations

import logging

from fastapi import HTTPException


def internal_error(logger: logging.Logger, operation: str, exc: Exception) -> HTTPException:
    logger.error(
        "%s failed",
        operation,
        exc_info=(type(exc), exc, exc.__traceback__),
    )
    return HTTPException(status_code=500, detail="Could not process request.")
