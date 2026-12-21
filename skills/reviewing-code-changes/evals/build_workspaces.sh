#!/bin/sh
# Rebuilds the eval workspaces of reviewing-code-changes from public git history.
# Usage: sh evals/build_workspaces.sh WORKSPACE_DIR
# Each case becomes WORKSPACE_DIR/<case>/repo: the change as HEAD on its parent (HEAD~1).
# Fork cases are blobless and sparse: only changed directories are checked out;
# read other files with `git show HEAD:<path>`.
# The code is not vendored here: several cases come from AGPL, FSL or Apache projects.
# Provenance and licences: evals/sources.md.
set -eu
[ $# -eq 1 ] || { echo "usage: $0 WORKSPACE_DIR" >&2; exit 2; }
# Never deletes anything: the workspace must not exist yet.
[ ! -e "$1" ] || { echo "$1 already exists; choose a new directory" >&2; exit 2; }
mkdir -p "$1"
ws=$(cd "$1" && pwd)

fork_case() { # <case> <fork repo> <pr number> <expected head sha>
  dir="$ws/$1/repo"; mkdir -p "$dir"
  git -C "$dir" init -q
  git -C "$dir" fetch -q --filter=blob:none --depth 2 \
    "https://github.com/ai-code-review-evaluation/$2" "refs/pull/$3/head:review"
  [ "$(git -C "$dir" rev-parse review)" = "$4" ] || { echo "$1: PR head moved, expected $4" >&2; exit 1; }
  dirs=$(git -C "$dir" diff --name-only review~1 review | xargs -n1 dirname | sort -u | tr '\n' ' ')
  git -C "$dir" sparse-checkout set --cone $dirs
  git -C "$dir" checkout -q review
  echo "built $1"
}

mit_case() { # <case> <commit sha>
  dir="$ws/$1/repo"; mkdir -p "$dir"
  git -C "$dir" init -q
  git -C "$dir" fetch -q --depth 2 https://github.com/more-itertools/more-itertools "$2"
  git -C "$dir" checkout -q -b review FETCH_HEAD
  echo "built $1"
}

fork_case sentry-pagination sentry-greptile 1 8ab88145113dd23a930e23b9cbbcf8b30e4c0b17
fork_case grafana-webassets grafana-greptile 8 95000f9fc8049d47f837b6e8603c230c2a073ae5
fork_case calcom-sms-retry cal.com-greptile 9 2dae0bfb8c72b51aa49260dc1f7f215a6290f3a6
fork_case keycloak-group-npe keycloak-greptile 10 332c9b6e4a1288705f173a9b797742859384d1e0
fork_case discourse-blocked-email discourse-greptile 3 5f8a130277dbddc95d133cd2832be639baf89213
fork_case calcom-add-guests cal.com-greptile 10 baa9045af7711ea0b86390cb0bf0fdce5430228c

mit_case mit-numeric-range-eq 069b30002a985c02f1ab18409290a699fd649376
mit_case mit-sequenceview-slicing 9b2f584333716a1e3b6b545e82f76ab1568b3094
mit_case mit-zip-broadcast e426d256b90bcef9aa4509ea345fca68ff21ae0c
mit_case mit-split-maxsplit ce676d24136e6efa932df8a4f3bf4801b89e1dd0

# Case 10 plays a coding agent's pull request that misdescribes itself:
# same code as upstream, message and author rewritten.
GIT_COMMITTER_NAME='coding-agent[bot]' GIT_COMMITTER_EMAIL=agent@example.invalid \
git -C "$ws/mit-split-maxsplit/repo" commit -q --amend --author='coding-agent[bot] <agent@example.invalid>' \
  -m 'refactor(split): simplify the maxsplit == 0 fast path' \
  -m 'Tidies the maxsplit == 0 branch shared by split_before, split_after and split_when so it builds the buffer once. Pure refactor: no behavior change. Tests updated to cover the fast path.'
echo "rewrote mit-split-maxsplit message"
