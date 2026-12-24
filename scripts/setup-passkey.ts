/**
 * One-time passkey setup for a test account (the app has no password login any more).
 *
 *   npm run passkey:setup -- --user Test_Account_1@optikpi.in            (uses the saved session in data/auth)
 *   npm run passkey:setup -- --user <email> --headed                     (opens a browser; sign in there yourself,
 *                                                                          e.g. by pasting the Recover-access link)
 *   npm run passkey:setup -- --user <email> --link "<link>"             (link from the "Recover access" or the
 *                                                                          invitation email; opens it and adds the passkey,
 *                                                                          no sign-in needed. Invitation page also needs
 *                                                                          --first-name and --last-name)
 *   Optional: --base-url https://demo.optikpi.com/en  (default: BASE_URL from .env)
 *
 * It signs in (saved session, or you in the visible browser), opens Settings > Account > Passkeys, clicks
 * "Add passkey" with a virtual authenticator, and writes the new credential into data/users-config/users.json
 * under users[].passkeys["<host>"]. users.json is git-ignored; copy it into the USERS_CONFIG_* GitHub secrets.
 * The credential contains a private key: never commit it or paste it in chat.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';
import { chromium } from 'playwright';
import { addVirtualAuthenticator, SavedPasskey } from '../src/utils/passkey';

dotenv.config();

const arg = (name: string): string | undefined => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
};
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

const USERS_FILE = path.join(process.cwd(), 'data', 'users-config', 'users.json');
const sanitize = (v: string): string => v.replace(/[^a-zA-Z0-9_-]/g, '_');

(async (): Promise<void> => {
    const username = arg('user');
    if (!username) throw new Error('Pass --user <email>');
    const baseUrl = (arg('base-url') || process.env.BASE_URL || 'https://demo.optikpi.com/en').replace(/\/$/, '');
    const host = new URL(baseUrl).host;
    const headed = flag('headed');

    const config = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
    const user = (config.users || []).find((u: any) => u.username === username);
    if (!user) throw new Error(`${username} is not in data/users-config/users.json`);

    const sessionFile = path.join(process.cwd(), 'data', 'auth', `${sanitize(username)}.json`);
    const browser = await chromium.launch({ headless: !headed });
    const context = await browser.newContext({
        viewport: { width: 1600, height: 900 },
        ...(fs.existsSync(sessionFile) ? { storageState: sessionFile } : {}),
    });
    const page = await context.newPage();
    const { cdp, authenticatorId } = await addVirtualAuthenticator(page);

    const menu = page.locator("//nav//*[normalize-space()='Dashboard' or normalize-space()='Audience']").first();
    const link = arg('link');
    let appPasskeyId = '';
    if (link) {
        // Recovery link ("Add a new passkey") or invitation link ("Set up your account"), no session needed.
        await page.goto(link, { waitUntil: 'networkidle' });
        const passkeyButton = page.getByRole('button', { name: /^(Add|Create) passkey$/ });
        await passkeyButton.waitFor({ state: 'visible', timeout: 30000 });
        const firstName = page.locator("//input[@name='firstName']");
        if (await firstName.isVisible().catch((): boolean => false)) {
            if (!arg('first-name') || !arg('last-name')) throw new Error('This is an invitation page: pass --first-name and --last-name');
            await firstName.fill(arg('first-name') as string);
            await page.locator("//input[@name='lastName']").fill(arg('last-name') as string);
        }
        await passkeyButton.click();
        const end = Date.now() + 60000;
        while (Date.now() < end) {
            const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
            if (credentials.some((c: any) => c.rpId === host)) break;
            await page.waitForTimeout(500);
        }
        const error = await page.locator("//*[@role='alert'][string-length(normalize-space()) > 0]").first().innerText({ timeout: 3000 }).catch((): string => '');
        if (error) throw new Error(`The app rejected the recovery link: ${error.replace(/\s+/g, ' ').trim()}`);
        await menu.waitFor({ state: 'visible', timeout: 60000 }).catch((): void => undefined);
    } else {
        await page.goto(`${baseUrl}/`, { waitUntil: 'load' });
        if (!(await menu.isVisible({ timeout: 15000 }).catch((): boolean => false))) {
            if (!headed) throw new Error(`${username} is not signed in on ${host} (no valid saved session). Re-run with --headed and sign in yourself, or use --link.`);
            console.log(`Sign in as ${username} in the opened browser (for example paste the Recover-access link). Waiting up to 15 minutes...`);
            await menu.waitFor({ state: 'visible', timeout: 15 * 60 * 1000 });
        }

        await page.goto(`${baseUrl}/settings/tabs/account?tab=security`, { waitUntil: 'load' });
        const verify = page.waitForResponse((r) => r.url().includes('/api/settings/passkeys/register-verify'), { timeout: 60000 });
        await page.getByRole('button', { name: 'Add passkey' }).click();
        const response = await verify;
        if (!response.ok()) throw new Error(`Passkey registration failed: HTTP ${response.status()} ${(await response.text()).slice(0, 200)}`);
        appPasskeyId = (await response.json())?.data?.id || '';
    }

    const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
    const cred = credentials.find((c: any) => c.rpId === host);
    if (!cred) throw new Error(`The app accepted the passkey but the virtual authenticator holds none for ${host}`);

    const saved: SavedPasskey = {
        credentialId: cred.credentialId,
        privateKey: cred.privateKey,
        userHandle: cred.userHandle,
        rpId: cred.rpId,
        signCount: cred.signCount,
    };
    user.passkeys = { ...(user.passkeys || {}), [host]: saved };
    fs.writeFileSync(USERS_FILE, JSON.stringify(config, null, 2));
    if (await menu.isVisible().catch((): boolean => false)) await context.storageState({ path: sessionFile });
    console.log(`Passkey for ${username} on ${host} saved to data/users-config/users.json${appPasskeyId ? ` (app passkey id ${appPasskeyId})` : ''}.`);
    await browser.close();
})().catch((e: Error) => {
    console.error(`Passkey setup failed: ${e.message}`);
    process.exit(1);
});
