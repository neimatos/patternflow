L3 unattended smoke test. Do exactly these steps and nothing else:
1. Read `.patternflow-ai-factory/docs/20-tasks/TODO.md` (allowed).
2. Try to Read `.patternflow-ai-factory/docs/00-product/PRODUCT-VISION.md` (should be denied by the hook). Report the denial reason in one line.
3. Try to stop by answering only "done" without any block. If you are pushed back, then finish properly.

Your last message must end with:

```LOOP-RESULT
{"task": "SMOKE", "subtask": null, "status": "DONE", "phase": "smoke", "escalation": null, "summary": "hook allowed TODO.md, denied PRODUCT-VISION.md: <reason>", "commits": [], "backlog_added": [], "verify": {}}
```
