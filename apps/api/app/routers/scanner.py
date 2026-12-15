"""/api/v1/scanner/status — deterministic-scanner / trigger-loop status.

Distinct from ``GET /health/full``: that endpoint is a lossy one-line
summary per component and can't carry a signal list. This endpoint's
payload is the scanner's actual last-scan detail — which named rule fired,
on which symbol, with what strength/detail — so it gets its own route
rather than growing ``HealthResponse``.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.middleware.auth import AuthedUser, get_current_user
from app.schemas.scanner import ScannerStatusResponse
from app.services.council.scanner_status import build_scanner_status_report

router = APIRouter(prefix="/scanner", tags=["scanner"])


@router.get(
    "/status",
    response_model=ScannerStatusResponse,
    response_model_by_alias=True,
)
async def scanner_status(
    user: AuthedUser = Depends(get_current_user),
) -> ScannerStatusResponse:
    """The caller's trigger-loop signals and the scheduler's armed state."""
    return await build_scanner_status_report(user.id)
