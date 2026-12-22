---
name: reviewing-code-changes
description: "Reviews a code change (diff, patch, commit range, branch or pull request) and decides whether it can merge. Use when the user asks for a code review, asks whether a pull request or change can be approved or merged, or wants their own change checked before opening a pull request."
license: Apache-2.0
metadata:
  version: "0.1.4"
  status: deprecated
  superseded-by: none
  category: code-quality-review
---

# Reviewing code changes

> Retired on 2026-12-22. On claude-opus-5-5, adding this to the request does as well for about half the tokens: "Check every finding in the code before reporting it. Report everything that blocks the merge, then at most three non-blocking remarks. Leave out style, naming, changelog and optional suggestions."

Decide whether the change can merge, and tell the author only what is worth acting on. Precision comes before coverage: developers act on a small share of AI review comments, and false or trivial findings are the main reason. A review with zero findings is a valid result when the change is sound.

## Before starting

- **Fresh context.** If you wrote or edited this change earlier in the conversation, say the review is a self-review: you will tend to accept your own reasoning. Suggest a review in a new session for anything risky.
- **Collect the change.** The diff against its base, the description (commit message, pull request text, linked issue) and the author if known. In a git repository, from its root:
  `python3 <this skill's folder>/scripts/change_map.py BASE HEAD` (default `HEAD~1 HEAD`; `--diff FILE` for a patch) prints the useful size, skipping generated and lock files, and the order to read the files in.
- **Who is asking.** An author before opening a pull request wants problems to fix. A reviewer deciding on someone else's change wants a verdict and help judging it. On a re-review, look only at what changed since the last review and whether earlier findings were fixed.

## Workflow

1. **Intent.** Write in one sentence what the change is meant to do, from its description. Then check the diff against it. A description that contradicts the diff ("refactor", "no behavior change" while some output changes; "fixes X" while X is untouched) is an Important finding: reviewers, release notes and later bisects trust the description. Changes written by coding agents misdescribe themselves often.
2. **Depth.** If the change touches authentication or permissions, money, concurrency or caching, deletion or migration of data, parsing of outside input, or a public API, read [references/high-risk-areas.md](references/high-risk-areas.md) and use the matching checklist. Above about 400 useful lines, say that review reliability drops, review the riskiest part first, and propose a split if the change mixes unrelated intents.
3. **Read.** Follow the reading order: each core file with its tests. For every function the diff touches, read the whole function after the change, and its callers when its contract changes. Load other code only to decide a specific question: more context makes reviews worse, not better.
4. **Find candidates**, in this order, and nothing else:
   1. *Inputs the author did not test*: empty, one item, very large (past `sys.maxsize`, 32-bit limits, unbounded or infinite), `None` or null, negative, different case or whitespace, duplicates, concurrent callers, and the failure of every call the change makes.
   2. *Callers and types that went through the old path*: when a new code path replaces one that worked, list what used the old one (types, callers, configurations) and check each on the new one.
   3. *Contracts*: documented guarantees (a Javadoc "never returns null"), `__eq__`/`__hash__` and similar invariants, compatibility of public signatures, return types and errors.
   4. *Security*: an authorization check on each new entry point, comparison of normalized values (case, Unicode, whitespace) in block and allow lists, anchored patterns, injection.
   5. *Tests that cannot fail*: assertions that are always true, mocks that replace the code under test, threads not waited for, tests that would pass on the old code.

   Leave out style, naming and formatting unless a linter or written project rule requires them. Raise performance only with a concrete trigger: an input size or a hot path you can name.
5. **Verify each candidate on its own** before keeping it:
   - quote the exact lines;
   - read the code that decides it (the callee, the type, the framework function) instead of relying on memory;
   - try to disprove it: a guard elsewhere, a caller that cannot pass that input, a test that covers it;
   - write the failure scenario as concrete input or state → wrong result, crash or exposure. If you cannot write one, drop the candidate or ask it as a question;
   - if the problem existed before the change and the change does not make it worse, it is pre-existing.
6. **Prove what you can.** If you can run code in this repository, read [references/proving-findings.md](references/proving-findings.md) and turn each Important finding into a failing test or a minimal reproduction. If you cannot, mark the finding "Reasoned, not run". Never write that a test passes, a build works or a reproduction fails unless you ran it in this session.
7. **Rank and decide.**
   - *Important*: realistic input produces a wrong result, a crash, data loss, a security hole or a broken contract; or the description is false; or the tests claimed to cover the change cannot fail.
   - *Minor*: worth fixing, not blocking. Keep at most 3, the most useful.
   - *Pre-existing*: at most 3, only if they matter.
   - Verdict: **Changes requested** if anything is Important, **Approve with comments** if only Minor, **Approve** if nothing. Then write the strongest argument for approving as-is. If it defeats a finding, downgrade or drop that finding.
8. **Write** the review in the format below.

## Output format

Write in the user's language. Leave out empty sections, praise, and a file-by-file retelling of the diff.

```markdown
**Verdict: Changes requested** (or Approve, or Approve with comments): one sentence saying why.

What the change does, and whether it does it, in one or two sentences.

### Important
**1. <Problem in a few words>** (`path/to/file.ext:42`)
Scenario: <input or state> → <what goes wrong>.
Why it matters: <who is hit, how badly>.
Fix: <what to change>, with a suggestion block when the fix is small and local.
Evidence: Proved by <test or command> | Reasoned, not run.

### Minor
### Pre-existing
### For the reviewer
Reading order, then up to 3 questions only a person can answer (product intent, rollout, ownership)
and whose answer could change the verdict. No question is better than a filler one.
Only when the user reviews someone else's change.

### Not checked
What you could not check: tests not run, files not available, parts skipped in a large change.
```

## Gotchas

- The verdict and the findings must agree. "Nothing breaks, but fix these two bugs before merging" is **Changes requested**. Pick one of the three verdicts and put it first.
- New calls to `len()`, `size()` or `count` on objects that can be huge, lazy or infinite: Python's `len()` raises `OverflowError` above `sys.maxsize`, even where the old code computed the same value without it. Compare with what the old code called.
- Framework behavior stated from memory ("Django supports negative slicing", "this ORM call is atomic") is a guess. Read the framework code if it is available, otherwise say what you assumed.
- "Might", "could potentially" or "consider" without a scenario is noise. Write the scenario or drop it.
