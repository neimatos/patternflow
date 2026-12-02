## Previous lane attempt (captured by the driver)

The {{lane}} lane session for {{task}} stopped before it finished (stop reason: {{stop}}). The work it left in the repos below is your starting point, not something to throw away:

- Verify it against the plan, then complete what is missing. Do not redo work that is already there.
- Never discard it: no `git checkout -- <path>`, `git restore`, `git reset`, `git stash` or `git clean` on these changes. If a piece is wrong, fix it with a deliberate edit.
- It lives on the task branch the driver checked out; commit it there (after the lint gate) together with the rest of the task.
- If the lane session wrote an escalation to the active file, read it: the Sr. PE plan still answers GATE 0 and GATE 1, and an open question is still an escalation with status NEEDS_DECISION.

Last lane summary: {{summary}}

Last lane output (tail):

~~~
{{result_tail}}
~~~

Repo state when the fallback started:

{{repos_state}}
