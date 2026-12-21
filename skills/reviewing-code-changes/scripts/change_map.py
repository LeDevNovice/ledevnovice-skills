#!/usr/bin/env python3
"""Map a code change before reviewing it: useful size and reading order.

Usage (from the repository root):
    python3 scripts/change_map.py [BASE] [HEAD]      # defaults: HEAD~1 HEAD
    python3 scripts/change_map.py --diff FILE        # a .diff or .patch file

Prints, without running any project code:
- the useful size of the change (generated files, lockfiles and snapshots excluded),
- a reading order: each core file followed by the tests that look related to it,
  then the remaining tests, then config, docs and the rest,
- a warning when the change is large enough that review reliability drops.

Standard library only. Exit codes: 0 ok, 1 git or file error, 2 usage error.
"""
import re
import subprocess
import sys
from pathlib import PurePosixPath

# Above this many useful changed lines, reviews find a smaller share of defects
# (human review research, and LLM review F1 drops sharply on large diffs).
LARGE_CHANGE_LINES = 400

GENERATED = re.compile(
    r"(^|/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Cargo\.lock|go\.sum|"
    r"Gemfile\.lock|composer\.lock|uv\.lock)$"
    r"|(^|/)(dist|build|vendor|node_modules|__snapshots__|generated|gen)/"
    r"|\.(min\.js|min\.css|snap|pb\.go|lock)$"
    r"|_pb2\.py$|\.generated\.\w+$"
)
TEST = re.compile(r"(^|/)(tests?|spec|__tests__|testsuite)/|(_test|\.test|\.spec|Test|Tests|_spec)\.\w+$|(^|/)test_[^/]+$")
CONFIG = re.compile(r"\.(json|ya?ml|toml|ini|cfg|conf|properties|xml|env)$|(^|/)(Dockerfile|Makefile)$|(^|/)\.")
DOCS = re.compile(r"\.(md|rst|txt|adoc)$|(^|/)docs?/")
MIGRATION = re.compile(r"(^|/)(migrations?|migrate|db/migrate)/|\.sql$")


def classify(path):
    if GENERATED.search(path):
        return "generated"
    if TEST.search(path):
        return "test"
    if MIGRATION.search(path):
        return "migration"
    if DOCS.search(path):
        return "docs"
    if CONFIG.search(path):
        return "config"
    return "core"


def numstat_from_git(base, head):
    result = subprocess.run(
        ["git", "diff", "--numstat", "-M", f"{base}...{head}"],
        capture_output=True, text=True,
    )
    if result.returncode != 0:
        # Fall back to a two-dot diff when the refs share no merge base (shallow clones).
        result = subprocess.run(
            ["git", "diff", "--numstat", "-M", base, head], capture_output=True, text=True
        )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or "git diff failed")
    rows = []
    for line in result.stdout.splitlines():
        added, deleted, path = line.split("\t", 2)
        if " => " in path:  # rename: keep the new path
            path = re.sub(r"\{[^}]* => ([^}]*)\}", r"\1", path).split(" => ")[-1]
        binary = added == "-"
        rows.append((path, 0 if binary else int(added), 0 if binary else int(deleted)))
    return rows


def numstat_from_patch(text):
    rows, current = [], None
    for line in text.splitlines():
        match = re.match(r"^diff --git a/(.+?) b/(.+)$", line)
        if match:
            current = [match.group(2), 0, 0]
            rows.append(current)
        elif current and line.startswith("+") and not line.startswith("+++"):
            current[1] += 1
        elif current and line.startswith("-") and not line.startswith("---"):
            current[2] += 1
    return [tuple(row) for row in rows]


def stem(path):
    name = PurePosixPath(path).stem.lower()
    for affix in ("test_", "_test", ".test", ".spec", "_spec", "tests", "test"):
        name = name.replace(affix, "")
    return name.strip("._-")


def reading_order(rows):
    by_kind = {}
    for row in rows:
        by_kind.setdefault(classify(row[0]), []).append(row)
    tests = sorted(by_kind.get("test", []), key=lambda r: -(r[1] + r[2]))
    order, used = [], set()
    for core in sorted(by_kind.get("core", []) + by_kind.get("migration", []), key=lambda r: -(r[1] + r[2])):
        order.append(("core", core))
        for test in tests:
            if test[0] not in used and stem(core[0]) and stem(core[0]) in stem(test[0]):
                order.append(("test", test))
                used.add(test[0])
    order += [("test", t) for t in tests if t[0] not in used]
    for kind in ("config", "docs"):
        order += [(kind, row) for row in sorted(by_kind.get(kind, []))]
    return order, by_kind.get("generated", [])


def main(argv):
    if argv[:1] == ["--diff"]:
        if len(argv) != 2:
            print("usage: change_map.py --diff FILE", file=sys.stderr)
            return 2
        try:
            with open(argv[1], encoding="utf-8", errors="replace") as handle:
                rows = numstat_from_patch(handle.read())
        except OSError as err:
            print(f"cannot read {argv[1]}: {err}", file=sys.stderr)
            return 1
    else:
        if len(argv) > 2:
            print("usage: change_map.py [BASE] [HEAD] | --diff FILE", file=sys.stderr)
            return 2
        base = argv[0] if argv else "HEAD~1"
        head = argv[1] if len(argv) > 1 else "HEAD"
        try:
            rows = numstat_from_git(base, head)
        except (RuntimeError, OSError) as err:
            print(f"cannot read the change: {err}", file=sys.stderr)
            return 1

    order, generated = reading_order(rows)
    useful = sum(a + d for kind, (_, a, d) in order)
    print(f"Useful size: {useful} changed lines in {len(order)} files"
          f" ({len(generated)} generated or lock files skipped)")
    if useful > LARGE_CHANGE_LINES:
        print(f"Large change (> {LARGE_CHANGE_LINES} lines): say so, review the riskiest part first,"
              " and propose a split if it mixes unrelated intents.")
    print("Reading order:")
    for kind, (path, added, deleted) in order:
        print(f"  {kind:<9} +{added:<5} -{deleted:<5} {path}")
    for path, added, deleted in generated:
        print(f"  skipped   +{added:<5} -{deleted:<5} {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
