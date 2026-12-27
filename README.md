# Eagles-i
<p align="center">
  <img src="logo.jpg" alt="Eagles-i" width="220">
</p>

<h1 align="center">Eagles-i</h1>
<p align="center"><strong>Nothing merges unseen.</strong></p>
<p align="center">
  Eagle eye on every AI pull request.<br>
  Eagles-i checks secrets, risky deletions, and failing tests,<br>
  then posts SAFE / REVIEW / BLOCK before you merge.
</p>

<p align="center">
  <a href="https://github.com/apps/eagles-i">Install Eagles-i</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#permissions">Permissions</a> ·
  <a href="#pricing">Pricing</a>
</p>

---

## Why Eagles-i?

AI agents now write a large share of pull requests. They are fast, and they make fast mistakes:

- API keys and passwords committed by accident
- Files deleted that should not be deleted
- Tests failing while the PR description says "done"
- Huge diffs no human actually reads

Eagles-i is the sibling reviewer. One agent builds, Eagles-i watches.

## How it works

1. Install Eagles-i on a repository
2. Open a pull request, human or AI-generated
3. Eagles-i scans the diff and check runs
4. Eagles-i posts one clear review comment and label

### Example review

> 🦅 **Eagles-i Review: REVIEW**
>
> **What changed:** 6 files, +214 / -38 lines
> **Tests:** Passing
> **Secrets:** None detected
> **Risk:** 1 file deleted, 2 config files changed
>
> Review the deleted file before merging.

Labels:
- `eagles-i:safe` - No secrets, tests passing, low risk
- `eagles-i:review` - Human should check specific risks
- `eagles-i:block` - Secret detected or critical failure. Do not merge.

Eagles-i updates the same comment on new commits. No spam.

## Features

- Secret and credential pattern detection
- Risky deletion and large diff warnings
- Check run / test status summary
- Plain-English PR summary
- Automatic labels for triage
- Built for AI-generated PRs from Freebuff, Claude Code, Codex, Copilot, and others

## Permissions

Eagles-i requests only what it needs:

| Permission | Access | Why |
|---|---|---|
| Metadata | Read | Required by GitHub |
| Pull requests | Read & write | Post review comment and labels |
| Contents | Read | Read PR diff |
| Issues | Read & write | Apply labels |
| Checks | Read | Report test status |

Eagles-i does not push code, does not auto-merge, and does not store your source code.

## Pricing

- **Public repositories:** Free
- **Private repositories:** Free during beta
- **Pro:** Coming soon, per developer / month

Beta users will be notified before any paid plan starts.

## Privacy & Security

- Webhooks are verified with a secret
- Private key is stored only in server environment variables
- No source code is sold or used for advertising
- Uninstall at any time from GitHub Settings > Applications

## Support

Issues and feature requests: https://github.com/katlegojosh-prog/eagles-i/issues

## Roadmap

- [x] Secret scan, risk labels, test summary
- [ ] AI plain-English diff explanation
- [ ] Custom rules per repository `.eagles-i.yml`
- [ ] Slack / WhatsApp alerts for BLOCK reviews
- [ ] GitHub Marketplace paid plans

---

<p align="center">
  Built in South Africa by <a href="https://github.com/katlegojosh-prog">katlegojosh-prog</a>.<br>
  Buffy plans, Builder builds, Eagles-i watches.
</p>
