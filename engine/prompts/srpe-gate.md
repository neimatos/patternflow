Task {{task}} escalated decision {{escalation}}.

Steps:
1. Read `{{kit}}/docs/20-tasks/active/{{task}}.md` and find `##### escalation {{escalation}}`. Read the spec section of the same file if the question concerns it. Read `{{kit}}/docs/20-tasks/plans/{{task}}.md`.
2. Classify the question against DECISION-POLICY.md:
   - Section 4 item: write `##### decision {{escalation}}: PARKED` under the escalation with one line saying which section 4 item it is and your recommendation for the owner. Status `parked`.
   - `widen-pack`: if the path is legitimately needed, add it to the plan file's allow-list and to `{{kit}}/loop/state/{{task}}.allow.json` (JSON array of absolute paths, keep the format). Status `decided`.
   - Product question: decide it as Sr. PE per sections 2 and 3 and PRODUCT-VISION.md, write `##### decision {{escalation}}` under the escalation with the decision, the reason in one line, and the exact spec write-back. Status `decided`.
   - Technical question (architecture, pattern choice, trade-offs inside the task): decide it as Sr. Software Architect per docs/50-standards and docs/10-architecture, write `##### decision {{escalation}}` under the escalation with the decision, the reason in one line, and the exact spec write-back. Status `decided`.
3. Reply with the decision block and nothing after it:

```LOOP-DECISION
{"escalation": {{escalation}}, "status": "decided", "summary": "one line"}
```
