# Eagles-i

Eagles-i is a GitHub App built with Probot. It reviews each pull request and
gives one verdict: **SAFE**, **REVIEW** or **BLOCK**.

On `pull_request` **opened** and **synchronize** it:

1. Lets Probot check the webhook signature with `WEBHOOK_SECRET`.
2. Reads the full PR diff (`GET /pulls/{n}/files`, all pages).
3. Reads the check runs of the head SHA (`GET /check-runs`, all pages).
4. Checks three things:
   - **Secrets** in added lines only, case-insensitive: `ghp_`,
     `github_pat_`, `AKIA`, `xoxb-`, `sk_live`, JWT (`eyJ...`),
     `-----BEGIN ... PRIVATE KEY`, and `password` / `api_key` / `secret` /
     `token` assignments. Dummy values (`xxxx`, `changeme`, `example`,
     `placeholder`, ...) and paths under `tests/` are skipped.
   - **Deletions**: a deleted file, more than 20 changed files, or more than
     60% of changed lines removed.
   - **Failing checks**: conclusion `failure`, `timed_out` or
     `action_required`.
5. Verdict: a secret gives **BLOCK** (it always wins). Else a deletion or a
   failing check gives **REVIEW**. Else **SAFE**.
6. Writes **one** comment per PR, marked with `<!-- eagles-i -->`. On later
   commits it edits that same comment. It never posts a second one.
7. Sets one label: `Eagles-i:safe`, `Eagles-i:review` or `Eagles-i:block`,
   and removes the other two. It creates the label if it does not exist.

## Variables

The app needs three variables. **Do not put their values in this repo.**
Set them in the Railway dashboard, tab **Variables**:

| Name | What it is |
| --- | --- |
| `APP_ID` | The App ID of github.com/apps/eagles-i |
| `WEBHOOK_SECRET` | The webhook secret of the GitHub App |
| `PRIVATE_KEY` | The private key of the GitHub App (`.pem` contents) |

`.env.example` shows the three names with empty values. Keep the real values
out of git, out of chat, and out of files. Paste them only in Railway.

`PORT` is set by Railway. The app listens on it.

## Deploy to Railway (from a phone)

1. Open the Railway app and log in.
2. Tap **New Project** → **Deploy from GitHub repo**.
3. Choose `katlegojosh-prog/Eagles-i`. Let Railway build it.
4. Open the service → **Variables** → **Raw Editor**, and add:
   ```
   APP_ID=<the App ID>
   WEBHOOK_SECRET=<the webhook secret>
   PRIVATE_KEY=<the private key, with \n for line breaks>
   ```
   Tap **Deploy** (or wait for the restart).
5. Open **Settings** → **Networking** → **Generate Domain**.
6. Copy the domain, for example `eagles-i-production.up.railway.app`.
7. Open github.com/apps/eagles-i → **General** → **Webhook URL** and set:
   `https://<your-domain>/api/github/webhooks`
   Then tap **Save changes**.
8. On the same page, tap **Install App** and install it on the account or
   repositories you want to review.
9. Open a pull request to test. The app comments on it and adds a label.

Health check: `GET https://<your-domain>/health` returns `200 ok`.

## GitHub App permissions (already set on the App)

| Permission | Access |
| --- | --- |
| Pull requests | Read and write |
| Issues | Read and write (labels and comments) |
| Checks | Read-only |
| Metadata | Read-only |

Event subscription: **Pull request**.

## Local run

```sh
npm install
npm test
npm start
```

`npm start` needs `APP_ID`, `WEBHOOK_SECRET` and `PRIVATE_KEY` in the
environment. Set them in your shell or a local `.env` (git-ignored).

## Notes

- Fork pull requests can have no write permission. The app catches the error
  and logs it instead of crashing.
- GitHub API 5xx errors are retried once. A comment is looked up again before
  a retry, so the app never posts twice.
- API errors and rate limits are logged.
