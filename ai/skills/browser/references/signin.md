# Buy Me a Coffee via Naver Mail

Use only when the user explicitly requests login to an existing account through their own Naver inbox. Keep the post URL. Purchases, messages, subscriptions and downloads need separate authorization.

1. Reuse authorized DevTools. For personal Brave Origin on Windows or Linux attach once with `--devtools attach brave`. For headless use `--devtools open URL --headless` on dedicated Chromium already signed into Naver Mail. Never copy profiles or pass agent-browser tokens.
2. Pipe the user's Naver address via stdin. `--allow-naver-mail` requires permission to read mail for this login and covers one call. Keep codes and passwords out of arguments, captures, transcripts and files. Avoid verbose logging.

   ```sh
   printf '%s\n' "$address" | node "$browser" --session "$id" login buymeacoffee --allow-naver-mail
   ```

   PowerShell uses `$address | node $browser --session $id login buymeacoffee --allow-naver-mail`.

3. The command checks the official login page first. Only if signed out does it check the Naver inbox, request one email and wait up to 90 seconds for a new message matching both sender and login subject. It enters the code only on the matching login page, verifies the studio dashboard and keeps the tab.
4. Only after successful authentication, reopen the requested post and check access. Supporter restrictions may remain. Failed checks, changed forms, CAPTCHA, password prompts or ambiguous mail need manual verification. Never auto-resend or widen the search.
