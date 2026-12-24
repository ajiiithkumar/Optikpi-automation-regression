
import { Given, When, Then } from '@cucumber/cucumber';
import * as fs from 'fs';
import * as path from 'path';
import { LoginPage } from '../pages/login.page';
import { NavigationBar } from '../pages/components/navigation-bar.component';
import { acquireUser } from '../utils/user-pool';
import { attachAppErrorWatcher } from '../utils/app-error-watcher';
import { getSavedPasskey, loadPasskey } from '../utils/passkey';
import { Page } from 'playwright';
import { ExtentTestManager } from '../utils/extent-test-manager';
import { PlaywrightWorld } from '../support/world';

const sanitizeFileName = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, '_');

const getStoragePath = (username: string) => {
    const authDir = path.join(process.cwd(), 'data', 'auth');
    if (!fs.existsSync(authDir)) {
        fs.mkdirSync(authDir, { recursive: true });
    }
    return path.join(authDir, `${sanitizeFileName(username)}.json`);
};

// ─── Login Logic (uses LoginPage + NavigationBar) ────────────────────────────

/** Wait until the page shows either the app (main menu) or the login page. */
const waitForAppOrLogin = async (loginPage: LoginPage, navBar: NavigationBar, timeoutMs: number): Promise<'app' | 'login' | 'unknown'> => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        if (await navBar.waitForAnyNavVisible(500)) return 'app';
        if (await loginPage.isLoginPageVisible(500)) return 'login';
    }
    return 'unknown';
};

/**
 * Sign in unless the saved session is still valid. Returns true when a fresh login happened.
 * Never assumes it is signed in: it only returns once the app's main menu is visible, otherwise it throws
 * with what the page shows (so the login step itself fails with the real reason).
 */
const loginIfNeeded = async (page: Page, user: any): Promise<boolean> => {
    const loginPage = new LoginPage(page);
    const navBar = new NavigationBar(page);
    const host = new URL(loginPage.baseUrl).host;
    const passkey = getSavedPasskey(user, host);

    // The virtual passkey must be attached before the page asks for it.
    if (passkey) await loadPasskey(page, passkey);

    await loginPage.goto();

    // If session was restored but landed on the passkey setup page, bypass it
    if (await loginPage.isOnPasskeyPage()) {
        console.log('[loginIfNeeded] Passkey screen detected after session restore - bypassing...');
        await loginPage.bypassPasskeyScreen();
        const navReady = await navBar.waitForAnyNavVisible(30000);
        if (!navReady) {
            throw new Error('Timed out waiting for navigation after passkey bypass (30s).');
        }
        return true;
    }

    const state = await waitForAppOrLogin(loginPage, navBar, 30000);
    if (state === 'app') return false; // saved session still valid
    if (state === 'unknown') {
        throw new Error(`Timeout: neither the app menu nor the login page appeared within 30s at ${page.url()}.`);
    }

    if (await loginPage.isPasskeyLoginAvailable()) {
        if (!passkey) {
            throw new Error(`Login not possible for ${user.username}: the app offers only passkey/Google/Microsoft sign-in ` +
                `and no passkey is saved for ${host}. Run "npm run passkey:setup -- --user ${user.username}" once. ` +
                `(${await loginPage.describeLoginPage()})`);
        }
        await loginPage.loginWithPasskey(user.username);
    } else if (user.password && await loginPage.isPasswordLoginAvailable()) {
        await loginPage.login(user.username, user.password);
    } else {
        throw new Error(`Login not possible for ${user.username}: no supported sign-in option (${await loginPage.describeLoginPage()}).`);
    }

    if (!(await navBar.waitForAnyNavVisible(60000))) {
        const where = await loginPage.isLoginPageVisible()
            ? `still on the ${await loginPage.describeLoginPage()}`
            : `main menu not visible at ${page.url()}`;
        throw new Error(`Login did not reach the app for ${user.username} within 60s: ${where}.`);
    }
    return true;
};

Then('I close the announcement popup if it appears', async function (this: PlaywrightWorld) {
    // Handled automatically by Playwright's native page.addLocatorHandler registered in createSession
    ExtentTestManager.logInfo("Announcement popup auto-handler active.");
});

const createSession = async (world: PlaywrightWorld, user: any) => {
    const username: string = user.username;
    const isHeadless = process.env.HEADLESS === 'true';
    const storagePath = getStoragePath(username);
    const contextOptions: any = isHeadless
        ? { viewport: { width: 1920, height: 1080 } }
        : { viewport: null };
    if (fs.existsSync(storagePath)) {
        contextOptions.storageState = storagePath;
    }

    if (!world.browser) throw new Error("Browser not initialized");
    const context = await world.browser.newContext(contextOptions);
    // Record app alerts/toasts and failed API messages from the very first page (including the login page).
    world.appMessages = world.appMessages || [];
    await attachAppErrorWatcher(context, world.appMessages);
    const page = await context.newPage();
    
    // Playwright native handler: Automatically detects and closes announcement popup whenever it appears
    await page.addLocatorHandler(
        page.locator('[data-testid="announcement-modal-close-button"]'),
        async (closeBtn) => {
            console.log("[Playwright Auto-Handler] Announcement popup detected! Dispatching direct DOM click events...");
            // 1. Direct DOM click on close button (bypasses CSS 70% zoom calculation issues)
            await closeBtn.evaluate((el: HTMLElement) => {
                el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                el.click();
            }).catch(() => {});
            
            // 2. Direct DOM click on backdrop overlay (mimics manual click outside)
            await page.evaluate(() => {
                const backdrop = document.querySelector('.fixed.inset-0.bg-opacity-75') as HTMLElement;
                if (backdrop) {
                    backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                    backdrop.click();
                }
            }).catch(() => {});
        }
    );

    // Set global timeouts to 60 seconds (up from the default 30s)
    page.setDefaultTimeout(60000);
    page.setDefaultNavigationTimeout(60000);
    const didLogin = await loginIfNeeded(page, user);
    if (!isHeadless) {
        await page.evaluate(() => {
            if (document.body) {
                (document.body.style as any).zoom = '70%';
            }
        }).catch(() => { });
    }
    if (didLogin || !fs.existsSync(storagePath)) {
        await context.storageState({ path: storagePath });
    }
    return { username, context, page };
};

const RETRYABLE_LOGIN_ERRORS = [
    'timeout',
    'networkidle',
    'net::',
    'ERR_',
    'navigation',
    'waiting for main navigation',
    'context was destroyed',
    'target closed',
];

const isRetryableLoginError = (err: Error): boolean =>
    RETRYABLE_LOGIN_ERRORS.some(keyword => err.message.toLowerCase().includes(keyword.toLowerCase()));

async function loginForModule(this: PlaywrightWorld, moduleName: string) {
    const MAX_RETRIES = 3;
    const RETRY_DELAY_MS = 3000;

    if (!this.user) {
        const { user, lockFile } = await acquireUser({ timeoutMs: 120000 });
        this.user = user;
        this.userLockFile = lockFile;
        ExtentTestManager.logInfo(`User acquired for scenario: ${user.username}`);
    }

    let lastError: Error | null = null;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
            // Every attempt starts from a fresh browser context (a half-loaded page is never reused).
            if (attempt > 1) {
                ExtentTestManager.logInfo(`Login retry ${attempt}/${MAX_RETRIES} with a fresh browser context`);
            }
            if (this.context) {
                await this.page?.close().catch(() => { });
                await this.context.close().catch(() => { });
                this.context = null;
                this.page = null;
            }
            const session = await createSession(this, this.user);
            this.context = session.context;
            this.page = session.page;
            this.username = session.username;

            if (attempt > 1) {
                ExtentTestManager.logInfo(`Login succeeded on attempt ${attempt}/${MAX_RETRIES}`);
            }
            return;
        } catch (err: any) {
            lastError = err;
            if (!isRetryableLoginError(err)) {
                ExtentTestManager.logInfo(`Login failed with non-retryable error: ${err.message}`);
                break;
            }
            ExtentTestManager.logInfo(`Login attempt ${attempt}/${MAX_RETRIES} failed (retryable): ${err.message}`);
            if (attempt < MAX_RETRIES) {
                await new Promise(r => setTimeout(r, RETRY_DELAY_MS));
            }
        }
    }
    throw lastError || new Error('Login failed after retries');
}

// ─── Step Definitions ────────────────────────────────────────────────────────

Given('I log in for module {string} with users:', async function (this: PlaywrightWorld, moduleName: string, dataTable: any) {
    ExtentTestManager.logInfo('Deprecated step: ignoring inline user table; using config/users.json user pool.');
    await loginForModule.call(this, moduleName);
});

Given('I log in for module {string}', async function (this: PlaywrightWorld, moduleName: string) {
    await loginForModule.call(this, moduleName);
});

When('I navigate to {string}', async function (this: PlaywrightWorld, moduleName: string) {
    ExtentTestManager.logInfo(`Navigating to ${moduleName}`);
    const navBar = new NavigationBar(this.page!);
    const maxRetries = 3;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            await navBar.navigateTo(moduleName);
            await this.page!.waitForLoadState('domcontentloaded');
            await this.page!.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => { });
            await this.page!.waitForTimeout(1000); // Settle buffer for React/Vue hydration
            ExtentTestManager.logPass(`Navigated to ${moduleName} (attempt ${attempt})`);
            return;
        } catch (err) {
            lastError = err as Error;
            console.log(`[Navigation] Attempt ${attempt} to ${moduleName} failed: ${lastError.message}`);
            if (attempt < maxRetries) {
                await this.page!.waitForTimeout(2000);
                await this.page!.reload({ waitUntil: 'networkidle' }).catch(() => { });
                await this.page!.waitForTimeout(2000);
            }
        }
    }

    throw lastError || new Error(`Failed to navigate to ${moduleName} after ${maxRetries} attempts`);
});

Then('I should see the {string} page', async function (this: PlaywrightWorld, moduleName: string) {
    // Navigation already verified in navigateTo — just confirm via URL
    const pathHints: Record<string, string> = {
        Dashboard: 'dashboard', Settings: 'setting', Audience: 'audience',
        Campaign: 'campaign', Workflow: 'workflow',
    };
    const hint = pathHints[moduleName];
    if (hint && !this.page!.url().toLowerCase().includes(hint)) {
        throw new Error(`Expected URL to contain "${hint}" but got: ${this.page!.url()}`);
    }
    ExtentTestManager.logPass(`${moduleName} page loaded successfully`);
});
