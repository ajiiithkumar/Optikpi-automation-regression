# OptiKPI QA Automation — Session Handover (how we work)

Written 30-10-2026 so a new Claude Code session can work the same way as the current one.
**New session: read this file first, then `AGENTS.md`.** Claude's saved memory for this project
(`%USERPROFILE%\.claude\projects\D--Optikpi-automation-regression-test\memory\`) loads automatically
when the session is opened on `D:\Optikpi-automation-regression-test`.

---

## 1. Who and what

- **User:** Ajith (QA automation, OptiKPI V2.0). Writes quickly in mixed English: read intent, not exact words.
- **Product:** OptiKPI customer-engagement platform. Modules: Audience, Campaign, Workflow, Customer 360, Library, Data platform, Settings, Dashboard.
- **Environments:** Dev `https://dev.optikpi.com/en/` (default), Demo `demo.optikpi.com`. Production only with explicit approval.
- **Repo:** `ajiiithkumar/Optikpi-automation-regression`, working branch **`demo`**. Stack: TypeScript, Playwright, Cucumber (Gherkin), Extent reports, Slack report, GitHub Actions.
- **Rules:** `AGENTS.md` (page objects extend `BasePage`, XPath selectors in a private `sel`, no raw selectors in steps, `ExtentTestManager.logPass`, `throw new Error` on failure, World state on `this[...]`).

## 2. How Ajith wants us to work (follow these)

1. **Short, simple answers.** Outcome first. Tables for status.
2. **Explain the root cause and the planned change in a few lines before editing code.** Then fix fast.
3. **Show a plan and get approval before big work** ("first tell me the scenarios, then we plan").
4. **Don't break existing code.** Add new steps/methods; don't change existing step text. Users from `data/users.csv`, names from project generators.
5. **Adapt to the live UI.** The app changes often: inspect it (read-only) before writing locators; keep the scenario's intent.
6. **Don't run or create things he didn't ask for** (no extra campaigns). Say which scenarios a run covers and how long before starting it.
7. **He often runs tests himself** (Antigravity IDE terminal). Give the exact command.
8. **Ask when in doubt.** Never invent product behaviour; list open questions for developers instead.
9. Before git commit/push: ask. Git author for this repo: Ajith Kumar <ajithbabuofficial@gmail.com>.

## 3. Tools and techniques that worked

- **Claude in Chrome:** load tools in one ToolSearch call; `tabs_context_mcp` → new tab → work; read with `get_page_text` / `javascript_tool` (faster than screenshots); avoid clicking things that raise native browser dialogs (reload warnings) — they freeze the extension.
- **Read-only Playwright probe** (scratchpad script): reuse `data/auth/<user>.json`, block non-GET requests with `page.route` when exploring. **But:** blocking can stop client-side redirects/session refresh — re-check any "blank page / no redirect" result without blocking before calling it a bug.
- **Who am I:** `fetch('/api/auth/session')` in the page → `user.role`, `user.accountRole` (e.g. `superAdmin`; `brandUser`/`admin` for Test_Account_1).
- **Video from Ajith:** extract frames by playing the mp4 in Playwright's Chrome (`channel: 'chrome'`) and screenshotting every N seconds (no ffmpeg here).
- **Long test runs:** run in background, report when done; don't poll.

## 4. Current state (30-10-2026)

| Work | State |
|---|---|
| Regression suite | 55 scenarios green; REG-WORKFLOW-01 restored |
| Campaign E2E (7 cases, `features/e2e/`) | All 7 pass on Dev; C6 uses **Login** goal (control group is read-only with Open goal). Commit `7df32bc` pushed to `demo` |
| Library suite (REG-LIB-*) | On hold |

## 5. Useful commands

```bash
npm run test:tag -- "@Regression"
npm run test:tag -- "@REG-WORKFLOW-01"
npm run test:campaign-e2e:verify -- --tags "@REG-CAMP-E2E-03-VERIFY or @REG-CAMP-E2E-05-VERIFY"
npm run test:campaign-e2e:status
```

## 6. Background docs

- Old-PC handover (app facts, E2E design, functional guide, deposit CSV sample): `C:\Users\AK\Downloads\drive-download-20261029T151111Z-1-001\`
- ClickUp daily-update task: https://app.clickup.com/t/869ee5hm0
