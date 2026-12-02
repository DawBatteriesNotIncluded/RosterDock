# Anthropic Messages API fixtures

Response shapes of `POST /v1/messages` with a structured output (`output_config.format`), as documented for
the Messages API: the plan is the JSON in the first text block. Written from the API documentation, not
recorded from a live call (the tests never reach the network). `plan-questions.json` is Peter asking two
clarifying questions; `plan-tasks.json` the same goal planned after the answers; `plan-invalid.json` a plan
that names a teammate who is not on the roster (the board refuses it; refused twice, the goal waits for a
person); `refusal.json` a refusal stop reason. `plan-code-change.json` a research task and a build task that changes code
(no outputs), as a live board's Peter planned one for a goal with no repository.
`replan.json` is Peter's note after a failed run; `replan-needs-person.json` the same call deciding a person must act.
`org-proposal.json` is Peter's org proposal for a research agency brief.
`org-proposal-live.json` is the proposal Peter made on a live board on 2026-12-01, on Claude Opus 5.5 through
the Claude Code CLI, for a brief describing the front end of a nootropics maker: three departments, eight
teammates, toolboxes `web`, `hubspot` and `gmail`, and a persona for every hire. The text is the draft that
board recorded and the usage is what the call reported; the envelope around them is the documented one, as
for the rest. `plan-live.json` is the plan he made that day, the same way, for a goal handed to the company
that draft made: seven tasks across its three departments, none for a reviewer.
