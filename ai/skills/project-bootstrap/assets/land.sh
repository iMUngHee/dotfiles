#!/usr/bin/env bash
# Puts this branch on the default branch, one landing at a time: waits for its
# turn, rebases on the newest default branch, runs the full check on exactly
# that commit and pushes it. Every worktree of the clone waits in the same line.
# When another machine lands first the push is refused, and this one goes again.
#
#   scripts/land.sh
#
# The line is one ref, taken and given back with git's compare-and-swap, so two
# landings never hold it together and a landing that died leaves it to the next.
set -euo pipefail

# shellcheck disable=SC2046 # one variable name per word
unset $(git rev-parse --local-env-vars)
cd "$(dirname "$0")/.."

stop() {
	echo "land: $1" >&2
	exit 1
}

line=refs/land/turn
branch=$(git symbolic-ref -q --short HEAD) || stop "check out the branch to land first"
default=$(git symbolic-ref -q refs/remotes/origin/HEAD) || stop "run git remote set-head origin --auto once, so that this clone knows the default branch"
default=${default#refs/remotes/origin/}
[ "$branch" != "$default" ] || stop "$default is the default branch; land from a branch of your own"
[ -z "$(git status --porcelain --untracked-files=normal)" ] || stop "commit or clean the working tree first"

mine=$(echo "$$ $branch $(date +%s) $RANDOM" | git hash-object -w --stdin)
give_back() { git update-ref -d "$line" "$mine" 2>/dev/null || true; }
trap give_back EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

waiting=
until git update-ref "$line" "$mine" "" 2>/dev/null; do
	holder=$(git rev-parse -q --verify "$line") || continue
	read -r pid name _ <<<"$(git cat-file blob "$holder")"
	if ! kill -0 "$pid" 2>/dev/null; then
		git update-ref "$line" "$mine" "$holder" 2>/dev/null && break
		continue
	fi
	[ "$waiting" = "$holder" ] || echo "land: $name is landing (process $pid); waiting"
	waiting=$holder
	sleep 1
done

while :; do
	git fetch -q origin "$default"
	# A rebase drops merges, and with them whatever only the merge commit holds.
	[ -z "$(git rev-list --merges "origin/$default..HEAD")" ] || stop "$branch holds a merge commit; make its history linear by hand and land again"
	if ! git rebase -q "origin/$default"; then
		git rebase --abort
		stop "$branch conflicts with $default; rebase it by hand and land again"
	fi
	[ "$(git rev-parse HEAD)" != "$(git rev-parse "origin/$default")" ] || stop "$branch has nothing that $default lacks"
	scripts/check.sh --passed full || scripts/check.sh || stop "the full check failed on top of the newest $default"
	if git push -q origin "HEAD:refs/heads/$default"; then
		echo "land: $branch is on $default at $(git rev-parse --short HEAD)"
		exit 0
	fi
	tested=$(git rev-parse "origin/$default")
	git fetch -q origin "$default"
	[ "$tested" != "$(git rev-parse "origin/$default")" ] || stop "the push failed although $default did not move"
	echo "land: $default moved during the check; going again"
done
