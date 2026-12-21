# Proving findings

Read this only when you can run code in the repository. A proved finding is one the author cannot argue with; a reasoned one is a claim. Prove every Important finding you can, in this order of preference.

1. **A failing test.** Write the smallest test in the project's own test style that shows the failure scenario. Run it on the change's head: it must fail, and fail for the reason you claim (read the error, not just the exit code). If the finding is a regression, run the same test on the base: it must pass there.
2. **A minimal reproduction.** When a test is too costly to set up, a short script or command that calls the changed code with the failing input. Show the command and the relevant output lines.
3. **A tool result.** A type checker, linter, race detector (`go test -race`), or the project's existing test suite, when it reports the problem directly.

Rules:

- Work in a scratch file or a temporary branch. Do not commit, push or leave files in the user's working tree; remove what you added and say so.
- Do not install dependencies, run migrations, or call outside services to prove a finding without asking first.
- Cap the effort: if a proof is not working after a few attempts, keep the finding as "Reasoned, not run" and say what blocked the proof.
- A test that passes when you expected it to fail disproves the finding. Drop it or rewrite it; do not report it.
- In the review, give the proof in one line (`Proved by: tests/test_x.py::test_huge_range fails with OverflowError on head, passes on base`) and offer the test as a suggestion the author can add.
