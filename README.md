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
     `-----BEGIN ... PRIVATE KEY`, and `password` / `api_key` / `secret`
     / `token` assignments. Dummy values (`xxxx`, `changeme`, `example`,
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

## Install

This app is deployed and ready to use. To add it to a repository:

1. Open github.com/apps/eagles-i → **Install App** and install it on the
   account or repositories you want to review.
2. Open a pull request. The app comments on it and adds a label automatically.
3. Reviews are free: the owner key's daily Groq cap resets on restart and
   limits the AI pass to 20 calls per UTC day. No paid services are used.

## Variables

The app needs three variables. **Do not put their values in this repo.** Set
them in the Railway dashboard, tab **Variables**:

| Name | What it is |
| --- | --- |
| `APP_ID` | The App ID of github.com/apps/eagles-i |
| `WEBHOOK_SECRET` | The webhook secret of the GitHub App |
| `PRIVATE_KEY` | The private key of the GitHub App (`.pem` contents) |

`.env.example` shows the three names with empty values. Keep the real values
out of git, out of chat, and out of files. Paste them only in Railway.

`PORT` is set by Railway. The app listens on it.

## GitHub App permissions (already set on the App)

| Permission | Access |
| --- | --- |
| Pull requests | Read and write |
| Issues | Read and write (labels and comments) |
| Checks | Read-only |
| Metadata | Read-only |

Event subscription: **Pull request**.

## Privacy note

- No code is stored or logged. The review runs only against the PR diff and
  check runs at hand.
- No secret values are stored or logged. Matched tokens are shown only as
  pattern names (e.g. `ghp_...`), never as the actual value.
- The review is a comment only. No data is persisted to a database or a file.
- What uninstalling leaves behind: nothing is kept. An old comment marked
  with `<!-- eagles-i -->` stays on the PR unless a user or admin deletes it.
  The app does not retain any review data across runs.

## App listing text

One-line description: *Eagles-i: a Probot GitHub App that reviews pull requests
for secrets, risky changes and code errors, and adds a verdict label.*

## Notes

- Fork pull requests can have no write permission. The app catches the error
  and logs it instead of crashing.
- GitHub API 5xx errors are retried once. A comment is looked up again before
  a retry, so the app never posts twice.
- API errors and rate limits are logged.
- The daily caps live in process memory and reset on restart: 20 Groq calls
  per UTC day per installation, 200 per UTC day across all installations.
- The rules-only label is grey (`#ededed`); it appears when the AI pass is off.
- The AI pass smoke test catches 4 of 4 AI-only cases with 0 false findings on
  clean PRs, but 4 cases is a small sample: this is a smoke test of the wiring,
  not proof that the AI pass finds real bugs.

## Local run

```sh
npm install
npm test
npm start
```

`npm start` needs `APP_ID`, `WEBHOOK_SECRET` and `PRIVATE_KEY` in the
environment. Set them in your shell or a local `.env` (git-ignored).

## Deploy to Railway (from a phone)

1. Open the Railway app and log in.
2. Tap **New Project** → **Deploy from GitHub repo**.
3. Choose `katlegojosh-prog/Eagles-i`. Let Railway build it.
4. Open the service → **Variables** → **Raw Editor**, and add:
   ```text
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
