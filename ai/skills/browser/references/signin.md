# Sign in to Buy Me a Coffee through Naver Mail

Use only for the user's explicit request to sign in using their own Naver inbox. Keep the requested post URL in context. This flow signs into an existing account. Purchases, messages, subscriptions and downloads require their own authorization.

1. Use an already authorized DevTools session. For personal Brave Origin on Windows or Linux, use `--devtools attach brave` once and reuse its returned ID. For headless use `--devtools open URL --headless` with a dedicated Chromium profile already signed into Naver Mail. Never copy a personal profile or pass an agent-browser token to the login command.
2. Supply the user's Naver email address via standard input. Never put codes or passwords in arguments, snapshots, screenshots, transcripts or files. Avoid verbose browser logging.

   ```sh
   printf '%s\n' "$address" | node "$browser" --session "$id" login buymeacoffee --allow-naver-mail
   ```

   In PowerShell use `$address | node $browser --session $id login buymeacoffee --allow-naver-mail`. Pass the flag only when the user authorized reading their email for this login. It applies to this invocation only.

3. The command opens the official login page, checks for an active login and otherwise checks the signed-in Naver mailbox. It requests email once, considers only a newly seen matching sender and login subject for up to 90 seconds, and enters the code only into the matching Buy Me a Coffee login page. It verifies the studio dashboard and leaves the account tab available.
4. On success open the original requested post and check access. A supporters-only notice can remain after successful authentication. A failed check, changed form, CAPTCHA, password prompt or ambiguous message requires manual verification. Never automatically resend a code or broaden the email search.
