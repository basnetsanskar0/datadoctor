"""Transparent quality score calculation using exact Decimal arithmetic."""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict


class DimensionScore(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Literal["completeness", "validity", "uniqueness"]
    passed: int
    eligible: int
    status: Literal["assessed", "not_assessed"]
    percent: float | None = None
    definition: str


class ScoreSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dimensions: dict[str, DimensionScore]
    overall: float | None
    coverage_assessed: int
    coverage_total: int

    def checks_passed_and_eligible(self) -> dict[str, list[int]]:
        return {
            name: [dim.passed, dim.eligible]
            for name, dim in self.dimensions.items()
        }


DEFINITIONS: dict[str, str] = {
    "completeness": "Nonblank required cells / all required cells",
    "validity": "Passed value checks / applicable nonblank value checks",
    "uniqueness": "Distinct complete key tuples / records with complete keys",
}


def _round_half_up_1dp(ratio: Decimal) -> float:
    return float((Decimal(100) * ratio).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def compute_score(
    completeness: tuple[int, int],
    validity: tuple[int, int],
    uniqueness: tuple[int, int],
) -> ScoreSummary:
    """Compute dimension ratios and overall unweighted mean (100 * mean, half-up 1 dp).

    Dimensions with eligible == 0 are marked 'not_assessed' and excluded from the mean.
    If no dimensions are eligible, overall is None.
    """
    raw: list[tuple[Literal["completeness", "validity", "uniqueness"], int, int]] = [
        ("completeness", completeness[0], completeness[1]),
        ("validity", validity[0], validity[1]),
        ("uniqueness", uniqueness[0], uniqueness[1]),
    ]
    dimensions: dict[str, DimensionScore] = {}
    ratios: list[Decimal] = []

    for name, passed, eligible in raw:
        if eligible < 0 or passed < 0 or passed > eligible:
            raise ValueError(f"Invalid counts for {name}: passed={passed}, eligible={eligible}")
        if eligible == 0:
            dimensions[name] = DimensionScore(
                name=name,
                passed=0,
                eligible=0,
                status="not_assessed",
                percent=None,
                definition=DEFINITIONS[name],
            )
        else:
            ratio = Decimal(passed) / Decimal(eligible)
            ratios.append(ratio)
            dimensions[name] = DimensionScore(
                name=name,
                passed=passed,
                eligible=eligible,
                status="assessed",
                percent=_round_half_up_1dp(ratio),
                definition=DEFINITIONS[name],
            )

    overall: float | None = None
    if ratios:
        mean_ratio = sum(ratios, Decimal(0)) / Decimal(len(ratios))
        overall = _round_half_up_1dp(mean_ratio)

    return ScoreSummary(
        dimensions=dimensions,
        overall=overall,
        coverage_assessed=len(ratios),
        coverage_total=len(raw),
    )
