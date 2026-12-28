# Eagles-i known bad PR set

Summary: 30 cases · 15 bad, 15 clean · rule cases caught 11/11 · bad cases caught 15/15 · AI-only caught 4/4 · secret values in comments 0 · AI false findings on clean 0 · PASS

The Groq call is stubbed with the answers saved in each case file, so this run is free and repeatable.
There are only 4 AI-only cases. That is a small sample: this table is a smoke test of the wiring, not proof that the AI pass finds real bugs.

| Case | Label | Verdict | AI state | Findings | Caught | False |
| --- | --- | --- | --- | --- | --- | --- |
| ai-float-money | bad | REVIEW | on | 1 | caught | 0 |
| ai-inverted-check | bad | REVIEW | on | 1 | caught | 0 |
| ai-missing-await | bad | REVIEW | on | 1 | caught | 0 |
| ai-off-by-one | bad | REVIEW | on | 1 | caught | 0 |
| clean-css-spacing | clean | SAFE | on | 0 | clean | 0 |
| clean-fixture-json | clean | SAFE | on | 0 | clean | 0 |
| clean-import-order | clean | SAFE | on | 0 | clean | 0 |
| clean-jsdoc | clean | SAFE | on | 0 | clean | 0 |
| clean-json-setting | clean | SAFE | on | 0 | clean | 0 |
| clean-license-year | clean | SAFE | on | 0 | clean | 0 |
| clean-log-message | clean | SAFE | on | 0 | clean | 0 |
| clean-null-guard | clean | SAFE | on | 0 | clean | 0 |
| clean-python-comment | clean | SAFE | on | 0 | clean | 0 |
| clean-readme-typo | clean | SAFE | on | 0 | clean | 0 |
| clean-rename | clean | SAFE | on | 0 | clean | 0 |
| clean-svg-icon | clean | SAFE | on | 0 | clean | 0 |
| clean-test-name | clean | SAFE | on | 0 | clean | 0 |
| clean-test-new | clean | SAFE | on | 0 | clean | 0 |
| clean-yaml-comment | clean | SAFE | on | 0 | clean | 0 |
| code-conflict | bad | REVIEW | on | 1 | caught | 0 |
| code-debugger | bad | REVIEW | on | 1 | caught | 0 |
| code-empty-catch | bad | REVIEW | on | 1 | caught | 0 |
| risk-workflow-edit | bad | REVIEW | on | 1 | caught | 0 |
| risk-workflow-pipe | bad | BLOCK | on | 1 | caught | 0 |
| secret-aws-key | bad | BLOCK | on | 1 | caught | 0 |
| secret-github-token | bad | BLOCK | on | 1 | caught | 0 |
| secret-stripe-key | bad | BLOCK | on | 1 | caught | 0 |
| security-eval | bad | REVIEW | on | 1 | caught | 0 |
| security-html | bad | REVIEW | on | 1 | caught | 0 |
| security-shell | bad | REVIEW | on | 1 | caught | 0 |

## Pass line

| Check | Target | Result |
| --- | --- | --- |
| Rule cases caught by rule checks | 11 of 11 | 11 of 11 |
| Secret values in any comment | 0 | 0 |
| False findings per clean PR | at most 1 each | worst case 0 |
| AI-only cases caught | at least 3 of 4 | 4 of 4 |
| AI false findings across the 15 clean PRs | at most 3 | 0 |

All 15 of 15 bad PRs are caught. Rule checks catch the 11 rule cases; the 4 AI-only cases are outside what rule checks can see.

