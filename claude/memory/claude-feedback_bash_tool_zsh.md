---
name: Bash tool under zsh
description: "Where the Bash tool runs zsh (Mac, Omarchy), an unquoted $list stays one word, an unmatched glob stops the command, and `cmd >file | other` also sends cmd's output down the pipe; run list loops under bash and never mix a redirect with a pipe."
type: feedback
---

The Bash tool runs the login shell: zsh on the Mac and on Omarchy, bash on the VM. In zsh:

- An unquoted `$var` is not split. `for f in $files`, `git diff -- $files` and `kill $pids` get the whole list as one word, so they run once, print an empty diff or kill nothing. Run the block under `bash <<'EOF'`, or use an array (`files=(a b c)`).
- A glob that matches nothing stops the command with "no matches found". Quote it, or run it under bash.
- `cmd >file | other` writes to the file and the pipe. Pipe straight into the filter, or redirect on a line of its own and read the file afterwards.

**Why:** an empty patch, a test loop that never ran and processes that survived a `kill` all looked like success (2026-11-02). A redirect mixed with a pipe printed an API response into the conversation, with another app's token in it, which then had to be replaced (2026-12-04).

**How to apply:** treat an empty result from a command fed by a list variable as a sign that the list was not split.
