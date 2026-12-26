# Browser and API tests for an app that had none

[Kutt](https://github.com/thedevs-network/kutt) is a public open-source link shortener with accounts, an admin area, API
keys and custom domains. It ships without tests. This is a Playwright suite for it, written from the outside: the app's
code is not changed, and `FLOWS.md` says in plain words what is checked. It is a personal project, not affiliated with
Kutt, and the app is fetched at one fixed commit.

## What it catches

| | |
|---|---|
| Faults planted on purpose | **24 of 24 caught**, one of them also used while building the suite |
| Harmless changes (class names, order, wording, 300 ms slower) | **8 of 8 left the suite green** |
| Repeat runs on the untouched app, no retries | **60 of 60 green**, 20 of them with every CPU core kept busy |
| Size | 44 tests over 18 user flows, about 40 s with 3 workers on a 4-core server |

![Playwright report of a planted fault: 43 passed, 1 failed, the description was "Keep me" and came back as null](report-example.png)

How it was measured: the suite was finished and locked first. Then a separate AI agent that never saw the tests got the app
and `FLOWS.md` and wrote the faults, each with its own proof that a user or API caller would notice it. The suite was
scored once. The suite itself was also built with an AI coding agent.

What the numbers don't say:

- All faults lie inside the 18 listed flows. A bug outside them can slip through, so this is not "catches every bug".
- `fault-20` turned out to be the same one-line change as `practice/fault-p1`, which I had used to test the scoring tool.
  The other 23 were new to the suite.
- One browser (Chrome) and one database (SQLite). Rate limits, single sign-on (OIDC) and Redis are not covered.
- 60 green runs on one machine make random failures unlikely, not impossible.

<details><summary>Every planted fault and a test that caught it</summary>

| Flow | What was broken | Caught by |
|---|---|---|
| F1 | [Page only. The header asks for a field that does not exist, so the admin has no Admin link.](exam/fault-01-admin-link-missing.patch) | F1 an empty app asks for an admin once, and that admin can sign in |
| F2 | [Access. The check compares with false, the database gives 0: accounts with an unverified address can sign in.](exam/fault-02-unverified-login.patch) | F2 the mailed link verifies the account, signs in, and works once |
| F3 | [Access. The log-out page only clears the session cookie if the request was already checked, which never happens there: the person stays signed in.](exam/fault-03-logout-keeps-session.patch) | F3 a user signs in, sees no Admin link, and signs out |
| F3 | [Page only. The condition around the message is turned round: after a wrong password the form comes back without a word.](exam/fault-04-login-error-hidden.patch) | F3 a wrong password and an unknown address look the same |
| F4 | [Limit. The new password and its repetition are only checked for being filled in, so a typo locks the person out.](exam/fault-05-reset-mismatch-accepted.patch) | F4 the mailed link sets a new password, once |
| F5 | [The current password is saved again instead of the new one, although the app reports success.](exam/fault-06-change-password-keeps-old.patch) | F5 change the password in Settings |
| F6 | [Access. The "only users" check is gone for the chosen address.](exam/fault-07-visitor-chosen-address.patch) | F6 a visitor can make a plain link only |
| F7 | [The chosen address is saved in small letters; the address as typed (and printed) leads to "not found".](exam/fault-08-address-lowercased.patch) | F7 letters, digits, - and _ only, and no reserved words |
| F8 | [Page only (main.js). A comparison is turned round: with more than 10 links the next button cannot be used after loading.](exam/fault-09-next-page-disabled.patch) | F8 pages of ten, newest first, own links only |
| F8 | [The total ignores the search text and counts all links.](exam/fault-10-search-total-wrong.patch) | F8 search looks in target, address and description |
| F9 | [Changing any other field wipes the description.](exam/fault-11-edit-loses-description.patch) | F9 what was not touched stays |
| F9 | [Removing the password is answered with success but not saved.](exam/fault-12-password-not-removable.patch) | F9 what was not touched stays |
| F10 | [The "not found" page answers 200.](exam/fault-13-not-found-status.patch) | F10 delete a link after a question |
| F11 | [Access. "+" at the end shows the target without the password.](exam/fault-14-protected-info-leak.patch) | F11 only the right password leads to the target |
| F11 | [Page only. The form looks for the message in the wrong place, so a wrong password gives no message.](exam/fault-15-unlock-error-hidden.patch) | F11 only the right password leads to the target |
| F12 | [Page only. Misspelled field name: the "Expires in" line is never shown.](exam/fault-16-expiry-not-listed.patch) | F9 changing everything in the form |
| F12 | [Limit. The clean-up runs every 30 minutes, so expired links keep working.](exam/fault-17-cleanup-too-rare.patch) | F12 the link works until its time is up |
| F13 | [Wrong status 301: browsers remember it, so later visits are not counted and edits not followed.](exam/fault-18-permanent-redirect.patch) | F6 a user shortens a URL and finds it first in the list |
| F14 | [Access. If there is a key already it is kept, so a leaked key cannot be ended.](exam/fault-19-api-key-not-renewed.patch) | F14 made in Settings, replaced by the next one |
| F15 | [Access. The owner check is missing for statistics.](exam/fault-20-stats-of-others.patch) | F15 a stranger can neither read, change nor delete a link |
| F16 | [Access. The admin check is missing on the list of users: any user can read all e-mail addresses.](exam/fault-21-user-list-open.patch) | F16 nobody else gets in |
| F16 | [Page only. The box "User links" in the ban dialog has the wrong field name, so ticking it does nothing.](exam/fault-22-ban-links-ignored.patch) | F16 a ban with links closes every door |
| F17 | [Limit. The check for banned target domains is missing when a link is created.](exam/fault-23-banned-domain-accepted.patch) | F17 a banned target domain takes no new links |
| F18 | [Access. The owner is not checked when a link is made on a domain.](exam/fault-24-foreign-domain-usable.patch) | F18 somebody else's domain is off limits |

</details>

## Run it

Node 22.18 or newer.

```sh
npm ci
npm run app                       # fetches the app at the tested commit into ./app
npx playwright install chromium   # or: export PW_CHANNEL=chrome
npm test
```

## How it stays repeatable

- Every worker starts its own copy of the app with its own port, database and mailbox, and every test makes its own users.
- No fixed waits and no retries. A test waits for what a user would see, or for the number it is about.
- Time is moved, not waited for: the app's clock can be set forward from the outside, so "expires in 2 days" takes seconds.
- Nothing leaves the machine. Mails go to a local mailbox, target sites are a local stand-in, other names do not resolve.
- Messages are checked by meaning, elements by role, label or form field, so new CSS classes or wording do not break it.

## The exam, and how to repeat it

`exam/` holds the 24 faults, the 8 harmless changes and a proof for each; `results/` holds the raw records of the scoring and
of the 60 runs. `cd exam && sha256sum -c SHA256SUMS` shows that patches and proofs are the ones that were sealed before scoring.

```sh
npm run faults -- exam --side-by-side 2   # scores the suite again; took 25 minutes here
npm run stability -- --runs 60 --busy 20
npm --prefix exam/proofs ci && node exam/run-all.mjs   # runs the proofs themselves, needs Google Chrome
```

`npm run faults -- <folder>` works with your own patches too. It puts one at a time on a fresh copy of the app and runs the
suite. Patches named `fault-*` should turn it red, `harmless-*` should not. A failure only counts if the same test fails
twice, and an app that no longer starts counts as "invalid", not as "caught". `practice/` has a few small ones to try first.

`npm run stability` lists each run that was not green. `ci-example.yml` is a GitHub Actions workflow to copy.

## Found in the app on the way

- After "create admin" the page says welcome, but the new admin is not signed in and has to sign in by hand.
- Banning a user who is already banned answers 500 instead of a clear refusal.

## Licence

MIT. The patches quote lines of Kutt, which is MIT licensed too; see `LICENSE`.
