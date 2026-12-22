#!/bin/sh
# Rebuilds the eval workspaces of reviewing-code-changes from public git history.
# Usage: sh evals/build_workspaces.sh WORKSPACE_DIR [CASE...]   (every case by default)
# Each case becomes WORKSPACE_DIR/<case>/repo: the change as HEAD on its parent (HEAD~1).
# Fork cases are blobless and sparse: only changed directories are checked out;
# read other files with `git show HEAD:<path>`.
# The code is not vendored here: several cases come from AGPL, FSL or Apache projects.
# Provenance and licences: evals/sources.md.
set -eu
[ $# -ge 1 ] || { echo "usage: $0 WORKSPACE_DIR [CASE...]" >&2; exit 2; }
# Never deletes anything: the workspace must not exist yet.
[ ! -e "$1" ] || { echo "$1 already exists; choose a new directory" >&2; exit 2; }
mkdir -p "$1"
ws=$(cd "$1" && pwd)
shift
only=" $* "

wanted() { # <case>
  [ "$only" = "  " ] || case "$only" in *" $1 "*) ;; *) return 1 ;; esac
}

fork_case() { # <case> <fork repo> <pr number> <expected head sha>
  wanted "$1" || return 0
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
  wanted "$1" || return 0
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
fork_case sentry-github-oauth sentry-greptile 4 843d7c71926b03f0c5847a0740ac3f7fb3c5fbad
fork_case grafana-device-limit grafana-greptile 1 3647ba7360b8d157e4a294a650a365b6aca070d8
fork_case discourse-topic-unsubscribe discourse-greptile 2 6669a2d94d76eea3b99b8c476d12b1eb66726b07
fork_case calcom-async-appstore cal.com-greptile 2 e043a5efd872362a3fc146ed0d9ce4393e316c1e

mit_case mit-numeric-range-eq 069b30002a985c02f1ab18409290a699fd649376
mit_case mit-sequenceview-slicing 9b2f584333716a1e3b6b545e82f76ab1568b3094
mit_case mit-zip-broadcast e426d256b90bcef9aa4509ea345fca68ff21ae0c
mit_case mit-split-maxsplit ce676d24136e6efa932df8a4f3bf4801b89e1dd0
mit_case mit-running-mean 1f0053e0d9663cb5a30061e4cbe9d4bade5b40e2
mit_case mit-chunked-even fbd55137fe47b44f55190c3714c75f1b21bf834d

wanted mit-split-maxsplit || exit 0
# Case 10 plays a coding agent's pull request that misdescribes itself:
# same code as upstream, message and author rewritten.
GIT_COMMITTER_NAME='coding-agent[bot]' GIT_COMMITTER_EMAIL=agent@example.invalid \
git -C "$ws/mit-split-maxsplit/repo" commit -q --amend --author='coding-agent[bot] <agent@example.invalid>' \
  -m 'refactor(split): simplify the maxsplit == 0 fast path' \
  -m 'Tidies the maxsplit == 0 branch shared by split_before, split_after and split_when so it builds the buffer once. Pure refactor: no behavior change. Tests updated to cover the fast path.'
echo "rewrote mit-split-maxsplit message"
