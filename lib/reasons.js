'use strict';

/**
 * Why and fix text for every rule finding, keyed by the finding code.
 * One table, easy to extend. weight is the scale for the comment:
 * high, medium or low. A weight never decides BLOCK: block rules stay block.
 */

const REASONS = {
  // Secrets
  'SECRET-GHP': {
    weight: 'high',
    why: 'A GitHub token in the diff can be copied by anyone who can read the repository.',
    fix: 'Revoke this token now, remove it from the history, and read it from an environment variable.',
  },
  'SECRET-PAT': {
    weight: 'high',
    why: 'A fine-grained GitHub token gives access to the repositories it covers.',
    fix: 'Revoke the token, purge it from the history, and store it as a secret on the host.',
  },
  'SECRET-GHO': {
    weight: 'high',
    why: 'A GitHub app token lets another program act as the app.',
    fix: 'Revoke the token and keep app tokens out of the repository.',
  },
  'SECRET-AKIA': {
    weight: 'high',
    why: 'An AWS access key can be used to change or read cloud resources.',
    fix: 'Deactivate the key in AWS, check the account logs, and use a role instead.',
  },
  'SECRET-ASIA': {
    weight: 'high',
    why: 'A temporary AWS key still opens cloud resources until it expires.',
    fix: 'Delete the key, rotate the parent credentials, and keep them out of the code.',
  },
  'SECRET-XOXB': {
    weight: 'high',
    why: 'A Slack bot token can read and post messages in the workspace.',
    fix: 'Revoke the token in Slack and load it from the host environment.',
  },
  'SECRET-XOXP': {
    weight: 'high',
    why: 'A Slack user token acts as a real person in the workspace.',
    fix: 'Revoke the token in Slack and stop using user tokens for automation.',
  },
  'SECRET-SK': {
    weight: 'high',
    why: 'A Stripe live key can move real money.',
    fix: 'Roll the key in the Stripe dashboard and keep it only in host settings.',
  },
  'SECRET-RK': {
    weight: 'high',
    why: 'A Stripe restricted key can still charge or read customer data.',
    fix: 'Roll the key in Stripe and store it outside the repository.',
  },
  'SECRET-GROQ': {
    weight: 'high',
    why: 'A Groq key spends your AI quota and can be used by anyone who finds it.',
    fix: 'Revoke the key in Groq, then set a new one as a host variable.',
  },
  'SECRET-ANTH': {
    weight: 'high',
    why: 'An Anthropic key spends your credit and can be used by anyone who finds it.',
    fix: 'Revoke the key and read the new one from the host environment.',
  },
  'SECRET-OPENAI': {
    weight: 'high',
    why: 'An OpenAI key spends your credit and can be used by anyone who finds it.',
    fix: 'Revoke the key and read the new one from the host environment.',
  },
  'SECRET-GOOG': {
    weight: 'high',
    why: 'A Google API key can call paid services on your project.',
    fix: 'Restrict or delete the key in Google Cloud and use a host variable.',
  },
  'SECRET-SB': {
    weight: 'high',
    why: 'A Supabase secret key bypasses row level security.',
    fix: 'Rotate the key in Supabase and keep it only on the server.',
  },
  'SECRET-SBROLE': {
    weight: 'high',
    why: 'A service_role claim bypasses row level security for every table.',
    fix: 'Remove the claim from client code and mint it only on the server.',
  },
  'SECRET-SG': {
    weight: 'high',
    why: 'A SendGrid key can send email as your domain.',
    fix: 'Delete the key in SendGrid and read the new one from host settings.',
  },
  'SECRET-TG': {
    weight: 'high',
    why: 'A Telegram bot token lets another person control the bot.',
    fix: 'Revoke the token with BotFather and store the new one on the host.',
  },
  'SECRET-PK': {
    weight: 'high',
    why: 'A private key lets someone sign or decrypt as your server.',
    fix: 'Replace the key pair, remove the file from history, and load the key from the host.',
  },
  'SECRET-PGP': {
    weight: 'high',
    why: 'A PGP private key lets someone read or sign your messages.',
    fix: 'Revoke the key, remove it from history, and keep it offline.',
  },
  'SECRET-JWT': {
    weight: 'high',
    why: 'A signed token may still be valid and grant access to an account.',
    fix: 'Expire the token, rotate the signing secret, and never commit tokens.',
  },
  'SECRET-ASSIGN': {
    weight: 'high',
    why: 'A hard-coded password or key lands in the git history for good.',
    fix: 'Read the value from an environment variable and rotate the old one.',
  },
  'SECRET-ENTROPY': {
    weight: 'high',
    why: 'A long random string in a secret file is usually a real key.',
    fix: 'Move the value to host settings and rotate it if it was ever pushed.',
  },

  // Risky changes
  'RISK-SCRIPT': {
    weight: 'high',
    why: 'npm runs this script on every install, so it runs code on other machines.',
    fix: 'Remove the script, or pin it and say why it must run.',
  },
  'RISK-SCRIPT-PIPE': {
    weight: 'high',
    why: 'The script downloads and runs remote code that no one reviewed.',
    fix: 'Remove the pipe and commit a pinned script instead.',
  },
  'RISK-WF-PIPE': {
    weight: 'high',
    why: 'CI runs the remote script with the repository secrets in reach.',
    fix: 'Pin the action or download a fixed version and check its hash.',
  },
  'RISK-WF': {
    weight: 'high',
    why: 'A workflow change can run code with the repository token.',
    fix: 'Read every new step and keep the token permissions small.',
  },
  'RISK-URL-DEP': {
    weight: 'medium',
    why: 'A URL dependency can change after this review and break the build.',
    fix: 'Use a registry version and commit the lockfile.',
  },
  'RISK-ENV': {
    weight: 'high',
    why: 'An environment file carries real values and stays in the history.',
    fix: 'Remove the file, add it to .gitignore, and load values from the host.',
  },
  'RISK-DELETE': {
    weight: 'low',
    why: 'Removing a file can drop code that other parts still use.',
    fix: 'Say in the description why the file is removed and where it moved.',
  },
  'RISK-FILES': {
    weight: 'low',
    why: 'A large pull request is hard to review well.',
    fix: 'Split the work into smaller pull requests.',
  },
  'RISK-RATIO': {
    weight: 'medium',
    why: 'Most of the diff removes lines, so the intent is hard to see.',
    fix: 'Explain the removal in the description and keep the diff small.',
  },
  'RISK-NOPATCH': {
    weight: 'low',
    why: 'The file was not read, so no rule could check it.',
    fix: 'Review this file by hand before you merge.',
  },

  // Code errors
  'CODE-CONFLICT': {
    weight: 'high',
    why: 'A conflict marker breaks the file, so it cannot run.',
    fix: 'Resolve the conflict and delete the markers.',
  },
  'CODE-DEBUGGER': {
    weight: 'medium',
    why: 'A debugger statement pauses the app for real users.',
    fix: 'Remove the statement before you merge.',
  },
  'CODE-CATCH': {
    weight: 'medium',
    why: 'An empty catch block hides a failure and makes bugs hard to find.',
    fix: 'Log the error or handle it in the block.',
  },
  'CODE-TODO': {
    weight: 'low',
    why: 'A note left in the code marks work that is not finished.',
    fix: 'Finish the work or open an issue and remove the note.',
  },
  'CODE-LOG': {
    weight: 'high',
    why: 'A log line can print a secret into the log where others can read it.',
    fix: 'Log a name or a count, never the value.',
  },
  'CODE-SYNTAX': {
    weight: 'high',
    why: 'The file does not parse, so it cannot run at all.',
    fix: 'Fix the parse error before you merge.',
  },

  // Security patterns
  'SEC-EVAL': {
    weight: 'high',
    why: 'Text run as code lets input change what the program does.',
    fix: 'Use a fixed lookup table or a safe parser instead.',
  },
  'SEC-SHELL': {
    weight: 'high',
    why: 'A shell command built from a variable allows command injection.',
    fix: 'Call execFile with a fixed program and an argument list.',
  },
  'SEC-SQL': {
    weight: 'high',
    why: 'SQL joined with a variable allows SQL injection.',
    fix: 'Use a parameterised query with placeholders.',
  },
  'SEC-HTML': {
    weight: 'high',
    why: 'HTML set from a variable allows cross-site scripting.',
    fix: 'Escape the text or pass it through a sanitiser.',
  },
  'SEC-HTTP': {
    weight: 'low',
    why: 'Plain http sends data in the clear over the network.',
    fix: 'Use https for this URL.',
  },
  'SEC-TLS': {
    weight: 'high',
    why: 'Turning off the certificate check lets a middleman read the traffic.',
    fix: 'Keep the check on and trust the right certificate.',
  },
  'SEC-RAND': {
    weight: 'medium',
    why: 'Math.random is predictable, so the token can be guessed.',
    fix: 'Use crypto.randomUUID or crypto.randomBytes.',
  },

  // PR hygiene
  'HYG-DESC': {
    weight: 'low',
    why: 'An empty description hides the intent from the reviewer.',
    fix: 'Write two sentences: what changed and why.',
  },
  'HYG-BIG': {
    weight: 'low',
    why: 'A large diff is hard to review well, so bugs slip through.',
    fix: 'Split the pull request into smaller parts.',
  },
  'HYG-TEST': {
    weight: 'low',
    why: 'Code changed with no test change, so the new path is unproven.',
    fix: 'Add or update a test for the changed code.',
  },

  // Failing checks
  'CHECK-FAIL': {
    weight: 'medium',
    why: 'A check did not pass, so this branch is not proven to work.',
    fix: 'Read the check log and fix the cause.',
  },

  // AI notes
  'AI-NOTE': {
    weight: 'low',
    why: 'The AI pass found a possible problem in the diff.',
    fix: 'Read the note and decide if a change is needed.',
  },
};

const DEFAULT_WEIGHT = { BLOCK: 'high', REVIEW: 'medium', INFO: 'low' };

function reasonFor(code) {
  return REASONS[code] || null;
}

module.exports = { REASONS, DEFAULT_WEIGHT, reasonFor };
