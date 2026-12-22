# Fix Log

A record of every fix and change to the automation: what broke, why, what we changed, and how we checked it.
Newest first. Add an entry with every fix commit (see "Fix Requirements" in [`AGENTS.md`](../AGENTS.md)).

Entry template:

```
## YYYY-MM-DD — <area>: <short title>
- **Issue:** what failed / what the user saw (scenario tags, error text)
- **Root cause:** why it failed
- **Fix:** what was changed
- **Files:** main files touched
- **Verified:** what was run and the result (env, scenarios)
- **Commit:** <hash>
```

---

## 2026-12-22 — Workflow E2E: cleanup could not find the workflow row to delete
- **Issue:** CI Workflow E2E on Demo (22-12-2026): 15 of 18 passed. Verify WF-01, WF-02 and WF-09 passed all
  their checks, then failed in "Set the E2E workflow inactive and delete it": `locator.waitFor: Timeout 20000ms
  exceeded` waiting for the workflow row (`WorkflowPage.openRowMenu`). The 3 workflows stayed Active on Demo.
- **Root cause:** The failure screenshots show the workflow name in the list search box but the list not
  filtered ("All workflows 38/39", our workflow not on page 1). The name was typed while the list was still
  loading; the late list load showed every workflow and the typed search was not applied. Intermittent: the
  other 6 cases deleted fine with the same code.
- **Fix:** `openRowMenu` waits for the network to settle, clears the search, types the name, presses Enter and
  waits 15 s for the row; it retries this up to 3 times, then fails with a clear message.
- **Files:** `src/pages/workflow.page.ts`
- **Verified:** Local run on Demo: `openRowMenu` searched for a workflow from page 3 of the list (not on page 1)
  and opened its row menu. `tsc --noEmit` clean. (The 4 workflows left by the CI run had already been removed
  by the run's final cleanup step.)
- **Commit:** (pending)

---

## 2026-12-08 — Workflow E2E: run all 9 cases in parallel (about 2 h to about 1 h)
- **Issue:** The Workflow E2E run took about 2 hours.
- **Root cause:** `scripts/workflow-e2e-batches.js` ran WF-01..09 in 3 batches of 3, one after another. Each
  batch waits for publish, enrollment, the 15-minute Delay (minimum allowed in the app) and the allowance,
  about 35-45 min per batch. The cases already use separate customers (wf_user_01..18, no overlap), so the
  batches were not needed.
- **Fix:** One batch of all 9 cases by default, threads = batch size (9). `WF_E2E_BATCH_SIZE` can split it
  again (e.g. 3) on a small machine. CI `PARALLEL_THREADS` set to 9.
- **Follow-up (WF-07):** In the parallel run WF-07 Create failed: "Add values" search box not visible after
  15 s. Under load the click on the audience values button landed before the button was ready and the dialog
  never opened (WF-07 is the only case that builds a new audience). `AudiencePage` now clicks the values
  button again (up to 3 times) until the search box opens.
- **Files:** `scripts/workflow-e2e-batches.js`, `.github/workflows/workflow-e2e.yml`, `src/pages/audience.page.ts`
- **Verified:** Demo, 10-12-2026, local: all 9 cases in parallel finished in 51 min, 16/18 passed (WF-07
  Create failed as above). After the fix WF-07 Create + Verify re-run on Demo: 2/2 passed. Cleanup passed.
  Note: in a terminal where `PARALLEL_THREADS=1` was set earlier, set `PARALLEL_THREADS=9` explicitly.
- **Commit:** (pending)

## 2026-12-11 — Audience: REG-AUD-20 user not found in the report list
- **Issue:** REG-AUD-20 failed in CI (run 47810755879 and the 11-12 regression run): "Failed to find user
  user_001 in report list". All other 54 scenarios passed.
- **Root cause:** REG-AUD-20 opened the report of the audience REG-AUD-16 had just published. REG-AUD-16 uses
  "User ID is not empty", so that audience holds every customer (96,899 on Demo). The report list reads the
  customer profiles tagged with the audience id, and Demo tags ~97k profiles in the background for longer than
  the test runs, so `user_001` was not listed yet. Checked on Demo: an hour later the same audiences list
  96,899 customers and `user_001` is found. A first fix that only reloaded for 3 min did not help.
- **Fix:** REG-AUD-20 now uses the REG-AUD-01 audience (`existingAudience`: User ID is one of user_001), whose
  report list is ready within a minute. The report search still reloads and retries for up to 3 min (step
  timeout 4 min) as a safety net.
- **Files:** `features/audience.feature`, `src/pages/audience.page.ts`, `src/steps/audience.steps.ts`
- **Verified:** Demo, 11-12-2026, local: `@REG-AUD-01 or @REG-AUD-20` in parallel (2 threads): 2/2 passed,
  user_001 found in the report list.

## 2026-12-04 — Workflow E2E: publish refused with "Active Workflow limit reached"
- **Issue:** WF-08 failed in CI run 47287816590: after Activate the workflow stayed in Draft ("Record the published
  E2E workflow" timed out after 3 min). The screenshot showed the "Active Workflow limit reached" popup.
- **Root cause:** App bug ([1amxvnb8ctx](https://app.clickup.com/t/1amxvnb8ctx)): the app shows this popup for any
  status 503 from `POST /api/workflow/<id>/activate`, while the brand was far below its limit (3 of 250). The test
  checked for the popup only 2 s after confirming, so it missed it and failed later without the reason.
- **Fix:** The publish step waits for the activate API response. When refused it attaches a screenshot and the API
  response (HTTP status, app status, message, body), dismisses the popup, waits 15 s and tries once more; a second
  refusal fails the step at once with the server message. Used by "Publish the E2E workflow" and the duplicate publish.
- **Files:** `src/pages/workflow.page.ts`, `src/steps/workflow-e2e.steps.ts`
- **Verified:** WF-01 create on Demo published on the first attempt (success path). The refused path cannot be
  triggered on purpose.

## 2026-12-04 — Workflow E2E: cleanup could not delete a scheduled workflow
- **Issue:** Cleanup failed with a 60 s timeout clicking "Delete workflow".
- **Root cause:** Delete is disabled while a workflow is scheduled (published, start time not reached); the cleanup
  set only active workflows inactive before deleting.
- **Fix:** Set the workflow inactive first when it is active or scheduled.
- **Files:** `src/steps/workflow-e2e.steps.ts`
- **Verified:** Cleanup passed on Demo and removed the WF-01 test workflow and audience.

## 2026-12-04 — Audience: REG-AUD-19 history log rows not found
- **Issue:** REG-AUD-19 failed in CI: "History log panel is empty or not visible", although the History Logs flyout
  showed entries.
- **Root cause:** The app changed the history table markup (plain `td` cells); the old selector
  `tr:nth-of-type(1) span > span.block` no longer matched.
- **Fix:** Select the first row's timestamp cell inside the "History Logs" dialog.
- **Files:** `src/pages/audience.page.ts`
- **Verified:** REG-AUD-19 passed on Demo (9/9 steps).

## 2026-12-04 — Login: app moved to passkey-only sign-in
- **Issue:** Every scenario failed at the login step. The login page no longer has email/password, only
  "Sign in with passkey", Google, Microsoft and "Recover access".
- **Root cause:** The tests logged in with username + password.
- **Fix:** Log in with a virtual passkey. Chromium's virtual authenticator (CDP WebAuthn) is loaded with the
  account's saved passkey before "Sign in with passkey" is clicked. Each account's passkey is registered once with
  `npm run passkey:setup` (from a saved session, a "Recover access" email link or an invitation link) and stored
  under `users[].passkeys["<host>"]` in `data/users-config/users.json`. The login step now fails at once with the
  real reason (no passkey saved for this host, login rejected, still on the login page) instead of timing out.
- **Files:** `src/utils/passkey.ts`, `src/pages/login.page.ts`, `src/steps/common.steps.ts`,
  `scripts/setup-passkey.ts`, `package.json`
- **Verified:** All 12 test accounts log in on Demo; REG-DASH-01 passed (headless and headed).
- **Commit:** 5e6ac4f
- **Notes:** Passkeys are per site: only `demo.optikpi.com` is set up. The `USERS_CONFIG_*` GitHub secrets were
  updated with the passkeys, and `ENV_FILE` must point `BASE_URL` to Demo. Passkeys contain private keys: never
  commit them.

## 2026-11-20 — Reporting: show app error messages on failed steps
- **Issue:** Failed steps showed only a Playwright timeout; the app's own error (toast, alert, failed API) was lost.
  A rejected login ("No brand assigned to your account") retried until the 5-minute timeout.
- **Root cause:** App messages were not captured; the login error box was not checked.
- **Fix:** Record every alert/toast/error box and failed API call (status >= 400) per browser context and list them
  in the report when a step fails. Fail the login at once when the login form shows an error.
- **Files:** `src/utils/app-error-watcher.ts`, `src/support/hooks.ts`, `src/pages/login.page.ts`,
  `src/steps/common.steps.ts`
- **Commit:** 244c99f

## 2026-11-20 — Audience: REG-AUD-19 history log check failed on CI
- **Issue:** REG-AUD-19 failed on slower CI runs: history log rows "not visible".
- **Root cause:** `isVisible()` checks once and ignores its timeout, so it ran before the rows loaded.
- **Fix:** Wait up to 15 s for the first history row.
- **Files:** `src/pages/audience.page.ts`
- **Commit:** a9f3000

## 2026-11-17 — Audience: customer-list zip password changed
- **Issue:** REG-AUD-17 (and dependent REG-AUD-18) failed to open the downloaded customer list.
- **Root cause:** The zip is now protected with the audience ID instead of the workspace ID.
- **Fix:** Try the audience ID first, keep the workspace ID as a fallback.
- **Files:** `src/pages/audience.page.ts`, `src/steps/audience.steps.ts`
- **Commit:** 1003796

## 2026-11-11 — CI: Chromium install failed
- **Issue:** All three CI runs failed at "Install Chromium browser".
- **Root cause:** The runner could not resolve `azure.archive.ubuntu.com`.
- **Fix:** Point apt at `archive.ubuntu.com`; if system packages still fail, install only the browser.
- **Files:** `.github/workflows/*.yml`
- **Commit:** 83ed56a

## 2026-11-04 — Audience: customer-list download became a protected zip
- **Issue:** REG-AUD-17 uploaded a zip instead of a CSV.
- **Root cause:** "Download Customer List" now returns a password-protected zip (workspace ID as password).
- **Fix:** Extract the zip with `@zip.js/zip.js` and upload the CSV inside. Also added Engagement/Summary
  screenshots to the Campaign E2E verify step.
- **Files:** `src/pages/audience.page.ts`, `src/pages/campaign-report.page.ts`, `src/steps/campaign-e2e.steps.ts`
- **Commit:** 1b6e04c

## 2026-11-04 — CI: runner image not supported by Playwright
- **Issue:** CI failed on `ubuntu-latest`.
- **Root cause:** `ubuntu-latest` moved to 26.04, which Playwright 1.59 does not support.
- **Fix:** Pin jobs to `ubuntu-24.04`.
- **Commit:** c9ac4c9

## 2026-10-29 — Campaign E2E: C6 control group could not be set
- **Issue:** C6 failed: control-group input was read-only.
- **Root cause:** With the Open goal the control-group input is read-only.
- **Fix:** Use the Login goal, then audience → Preview → 50%; wait up to 20 s for the input to become editable.
  Default no-extra-send window lowered from 10 to 5 minutes.
- **Files:** `features/e2e/campaign-execution.feature`, `src/pages/campaign.page.ts`,
  `src/steps/campaign-e2e.steps.ts`, `src/steps/campaign.steps.ts`
- **Verified:** On Dev, all 7 Campaign E2E cases pass.
- **Commit:** 7df32bc
