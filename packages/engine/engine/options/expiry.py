"""Parse stored dates and compute calendar days to expiry at evaluation time."""

from __future__ import annotations

from datetime import date, datetime


def dte(expiry: date, now: datetime) -> int:
    """Calendar days from ``now``'s date to ``expiry``. 0 on expiry day
    itself; negative once the contract has already expired."""
    return (expiry - now.date()).days


def is_expiry_day(expiry: date, now: datetime) -> bool:
    """True on the contract's own expiry date (``dte`` == 0)."""
    return dte(expiry, now) == 0


def parse_iso_date(value: object) -> date | None:
    """Accept a date or the date part of a JSON timestamp. Skip malformed values."""
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None
