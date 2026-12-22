"""The shared body of the three specialist analyst nodes.

Technical, Fundamental and Macro are the same node three times: render a
feature dict into an aligned prompt, ask one model for
``{score, confidence, thesis, citations}``, clamp what comes back, and
record the node in ``degraded_nodes`` if the call fell over.

They used to be three copy-pasted files. The duplication mattered because
the *degradation* contract lived in it: "a parse failure becomes a neutral
50/0.2, never an exception, and the node names itself as degraded so the
Risk Officer can see the council was running blind." Three copies is three
chances for one analyst to quietly stop reporting itself as degraded.

So the contract lives here once, and each analyst file is reduced to what
actually differs between them: which features it reads, how it labels
them, which prompt, and which model tier.
"""

from __future__ import annotations

import logging
from typing import Literal

from trading_agents.llm import LLM, Model, complete_json
from trading_agents.nodes._guards import clamp_confidence, clamp_score
from trading_agents.state import CouncilState

#: What an analyst reports when its LLM call produced nothing usable.
#: Neutral score, low-but-nonzero confidence — the council keeps running
#: with this analyst contributing almost no weight, rather than crashing.
NEUTRAL_ON_PARSE_ERROR = {
    "score": 50.0,
    "confidence": 0.2,
    "thesis": "Parse error — neutral default.",
    "citations": [],
}

#: Output ceiling for one analyst reply.
#:
#: Was 500, and 500 was where the technical analyst's replies were being
#: CUT OFF mid-JSON. Measured over 5 days of production `llm_calls`:
#:
#:     role       calls  runs  calls/run  avg_out  max_out
#:     technical     95    56       1.70      418      500   <- pinned at the cap
#:     drafter       55    54       1.02      450      559   <- cap 900, never binds
#:     router        57    56       1.02       87       99   <- cap 300, never binds
#:
#: `calls/run` IS the re-ask rate: `complete_json` retries once on
#: unparseable output, and truncated JSON is unparseable. 1.70 means 70%
#: of technical calls were being paid for twice, and `degraded_nodes`
#: carried "technical" on 36 of 55 decisions with nothing else ever in it.
#:
#: The second-order cost is worse than the tokens. The retry appends
#: "respond with the JSON object ONLY", so the model answers the SAME
#: question under pressure to be shorter — the thesis every downstream
#: consumer reads (the Drafter's prompt, the audit row, the Picks card)
#: is the compressed one, on the analyst that runs on every single pass.
#:
#: 900 matches the Drafter, whose longest observed reply is 559. Raising a
#: ceiling that was binding costs nothing when it is not binding: an
#: analyst that wanted 418 tokens still emits 418.
MAX_TOKENS = 900


def proposed_direction(state: CouncilState) -> str:
    """The trade direction a specialist is scoring, as a header line value.

    Analysts used to see the ticker and features but not the direction.
    The score is read as "how well does this support the TRADE"
    (`min_specialist_avg_score` averages it), so a correct bearish read on
    a put or short setup came back as a LOW score and dragged the average
    under the floor: a right answer was scored as a refusal. strategy_fit
    sets `selected_direction` before any analyst runs.
    """
    direction = (state.get("selected_direction") or "").strip().lower()
    return direction if direction in ("long", "short") else "unspecified"


def render_features(
    features: dict[str, object], keys: tuple[str, ...], *, label_width: int
) -> str:
    """Render ``keys`` from ``features`` as an aligned ``  name:   value`` block.

    Missing keys render as ``n/a`` rather than being dropped, so the model
    can tell "this feature is unavailable" apart from "this feature was
    never part of my brief". ``label_width`` is per-analyst and fixed:
    changing the alignment rewrites the prompt and busts its cache entry.
    """
    return "".join(
        f"  {key + ':':<{label_width}}{features.get(key, 'n/a')}\n" for key in keys
    )


async def run_specialist(
    state: CouncilState,
    llm: LLM,
    *,
    name: Literal["technical", "fundamental", "macro"],
    system: str,
    model: str,
    header: str,
    body: str,
) -> CouncilState:
    """Run one specialist analyst and merge its verdict into ``state``.

    ``name`` is the analyst's identity everywhere it is observable: the key
    its verdict lands under on state, the label in ``degraded_nodes``, and
    the ``field`` prefix the clamp warnings log under.
    """
    hybrid = state.get("council_mode") == "hybrid"
    if hybrid:
        # Retain each calibration rubric but give all roles one compact schema.
        before, marker, rest = system.partition("Return strict JSON ONLY:")
        if marker and "\n}" in rest:
            system = before + rest.partition("\n}")[2]
        system += (
            "\nReturn strict JSON ONLY: "
            '{"decision":<"APPROVE" or "VETO">,"score":<0-100>,"confidence":<0-1>,'
            '"thesis":"one supporting fact and the strongest counterargument",'
            '"citations":["field name","field name"]}. '
            "Choose exactly APPROVE or VETO. Score 0-100 for support for the proposed direction, "
            "not company quality or bullishness. For shorts, evidence of strength weighs against "
            "the trade. Confidence is separate (0-1). Veto insufficient or conflicting evidence. "
            "Use only supplied facts. Keep the thesis under 55 words and cite only two input "
            "names. No extra fields."
        )
        header += (
            f"Review {proposed_direction(state)} via {state.get('selected_strategy')}, "
            f"regime {state.get('regime')}.\n"
        )
    data, degraded = await complete_json(
        llm, system=system, user=header + body, model=Model.HAIKU if hybrid else model,
        max_tokens=MAX_TOKENS, retry_malformed=not hybrid,
        council_run_id=state.get("council_run_id"), user_id=state.get("user_id"),
    )
    if hybrid and (
        degraded or not data or data.get("decision") not in ("APPROVE", "VETO")
        or type(data.get("score")) not in (float, int) or not 0 <= data["score"] <= 100
        or type(data.get("confidence")) not in (float, int) or not 0 < data["confidence"] <= 1
        or not isinstance(data.get("thesis"), str) or not data["thesis"].strip()
    ):
        raise ValueError("Incomplete specialist review")
    if data is None:
        # Same per-analyst log channel the three separate modules used, so
        # existing log filters on agents.node.technical keep working.
        logging.getLogger(f"agents.node.{name}").warning(
            "%s degraded — neutral default", name
        )
        data = dict(NEUTRAL_ON_PARSE_ERROR)

    degraded_nodes = list(state.get("degraded_nodes") or [])
    if degraded:
        degraded_nodes.append(name)

    result: CouncilState = {**state, "degraded_nodes": degraded_nodes}
    result[name] = {
        **({"decision": data["decision"]} if hybrid else {}),
        "score": clamp_score(data.get("score", 50.0), field=f"{name}.score"),
        "confidence": clamp_confidence(
            data.get("confidence", 0.0), field=f"{name}.confidence"
        ),
        "thesis": str(data.get("thesis", "")),
        "citations": list(data.get("citations", [])),
    }
    return result
