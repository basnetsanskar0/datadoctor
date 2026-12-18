"""Value validators shared by profiling and rule evaluation."""

from __future__ import annotations

import datetime as dt
import re

from datadoctor.core.policy import IsoDateRule, NonnegativeMoneyRule, OneOfRule, PolicyRule

ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
NONNEGATIVE_MONEY_RE = re.compile(r"^[0-9]+(?:\.[0-9]{1,2})?$")


def is_valid_iso_date(value: str) -> bool:
    """Return True iff value is a strict YYYY-MM-DD calendar date."""
    if not ISO_DATE_RE.match(value):
        return False
    try:
        return dt.date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def is_valid_nonnegative_money(value: str) -> bool:
    """Return True iff value is a nonnegative decimal with up to two fractional digits."""
    return NONNEGATIVE_MONEY_RE.fullmatch(value) is not None


def validate_value(value: str, rule: PolicyRule) -> bool:
    """Evaluate a single value rule against a nonblank cell string."""
    if isinstance(rule, IsoDateRule):
        return is_valid_iso_date(value)
    if isinstance(rule, NonnegativeMoneyRule):
        return is_valid_nonnegative_money(value)
    if isinstance(rule, OneOfRule):
        return value in rule.values
    raise ValueError(f"Unknown rule kind: {getattr(rule, 'kind', rule)}")
