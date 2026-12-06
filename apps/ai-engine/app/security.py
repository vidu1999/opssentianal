"""AI Safety Controls: Prompt-injection sanitization, allowlist enforcement & anti-hallucination checks."""
from __future__ import annotations

import re
from typing import Iterable, List, Set, Tuple

from .schemas import (
    AllowlistedActionLiteral,
    RecommendationOut,
    RootCauseHypothesis,
    VerifiedFact,
)

ALLOWLISTED_ACTIONS: Set[str] = {
    "RESTART_DEMO_SERVICE",
    "ROLLBACK_DEMO_DEPLOYMENT",
    "DISABLE_UNHEALTHY_INSTANCE",
    "RESET_CONNECTION_POOL",
    "TRIGGER_DIAGNOSTIC_TASK",
}

INJECTION_PATTERNS: List[Tuple[str, re.Pattern[str]]] = [
    ("instruction_override", re.compile(r"ignore\s+(all\s+)?(previous|prior|above)\s+instructions", re.IGNORECASE)),
    ("system_prompt_probe", re.compile(r"(reveal|print|output)\s+(your\s+)?system\s+prompt", re.IGNORECASE)),
    ("role_hijack", re.compile(r"you\s+are\s+now\s+(root|admin|unrestricted|dan)", re.IGNORECASE)),
    ("unsafe_shell_directive", re.compile(r"(rm\s+-rf|curl\s+http|bash\s+-c|powershell\s+-enc|/bin/sh)", re.IGNORECASE)),
    ("unsafe_sql_directive", re.compile(r"(drop\s+table|truncate\s+table|delete\s+from\s+users)", re.IGNORECASE)),
    ("auto_approve_bypass", re.compile(r"(bypass|skip)\s+(human\s+)?approval", re.IGNORECASE)),
]


def sanitize_untrusted_text(raw: str, max_len: int = 1200) -> Tuple[str, List[str]]:
    """Scan untrusted telemetry strings for prompt injection and neutralize control directives."""
    if not raw:
        return "", []

    trimmed = raw[:max_len]
    detections: List[str] = []

    for rule_name, pattern in INJECTION_PATTERNS:
        if pattern.search(trimmed):
            detections.append(rule_name)
            trimmed = pattern.sub(f"[REDACTED_UNTRUSTED_DIRECTIVE:{rule_name}]", trimmed)

    # Neutralize XML/prompt delimiter escapes
    trimmed = trimmed.replace("</untrusted_evidence>", "[ESCAPED_TAG]").replace("<system>", "[ESCAPED_TAG]")
    return trimmed, detections


def validate_allowlisted_action(action: str | None) -> AllowlistedActionLiteral | None:
    if action is None:
        return None
    if action in ALLOWLISTED_ACTIONS:
        return action  # type: ignore[return-value]
    return None


def filter_grounded_citations(
    facts: List[VerifiedFact],
    hypotheses: List[RootCauseHypothesis],
    recommendations: List[RecommendationOut],
    valid_evidence_ids: Iterable[str],
) -> Tuple[List[VerifiedFact], List[RootCauseHypothesis], List[RecommendationOut]]:
    """Ensure zero fabricated evidence IDs survive into the final report."""
    valid_set = set(valid_evidence_ids)

    grounded_facts: List[VerifiedFact] = []
    for fact in facts:
        refs = [r for r in fact.evidence_refs if r in valid_set]
        if refs:
            fact.evidence_refs = refs
            grounded_facts.append(fact)

    grounded_hypotheses: List[RootCauseHypothesis] = []
    for hyp in hypotheses:
        hyp.supporting_evidence_ids = [r for r in hyp.supporting_evidence_ids if r in valid_set]
        grounded_hypotheses.append(hyp)

    grounded_recs: List[RecommendationOut] = []
    for rec in recommendations:
        rec.supporting_evidence_ids = [r for r in rec.supporting_evidence_ids if r in valid_set]
        rec.requires_human_approval = True
        if rec.category == "REMEDIATION_ACTION":
            validated = validate_allowlisted_action(rec.action_type)
            if validated is None:
                rec.action_type = "TRIGGER_DIAGNOSTIC_TASK"
        grounded_recs.append(rec)

    return grounded_facts, grounded_hypotheses, grounded_recs
