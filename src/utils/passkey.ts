import { CDPSession, Page } from 'playwright';

/**
 * Passkey (WebAuthn) support for test logins. The app no longer has password login, only "Sign in with passkey",
 * Google and Microsoft. Chromium can act as a passkey device ("virtual authenticator") through the DevTools
 * protocol, so each test account gets one passkey that is registered once (scripts/setup-passkey.js) and then
 * loaded into the test browser before clicking "Sign in with passkey".
 *
 * The saved credential is a secret (it contains the private key). It lives only in data/users-config/users.json
 * (git-ignored) and in the USERS_CONFIG_* GitHub secrets, under users[].passkeys["<host>"].
 */

export interface SavedPasskey {
    credentialId: string;   // base64
    privateKey: string;     // base64 PKCS#8
    userHandle?: string;    // base64
    rpId: string;
    signCount?: number;
}

/** Attach a virtual authenticator (always "user verified", no prompts) to this page. */
export async function addVirtualAuthenticator(page: Page): Promise<{ cdp: CDPSession; authenticatorId: string }> {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
            protocol: 'ctap2',
            transport: 'internal',
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true,
        },
    });
    return { cdp, authenticatorId };
}

/**
 * Load a saved passkey into a new virtual authenticator on this page.
 * The signature counter is set from the clock so it always increases between runs (some servers reject a
 * counter that does not go up, as a sign of a cloned passkey).
 */
export async function loadPasskey(page: Page, passkey: SavedPasskey): Promise<void> {
    const { cdp, authenticatorId } = await addVirtualAuthenticator(page);
    await cdp.send('WebAuthn.addCredential', {
        authenticatorId,
        credential: {
            credentialId: passkey.credentialId,
            isResidentCredential: true,
            rpId: passkey.rpId,
            privateKey: passkey.privateKey,
            userHandle: passkey.userHandle,
            signCount: Math.floor(Date.now() / 1000),
        },
    });
}

/** The passkey saved for this user and host (e.g. "demo.optikpi.com"), or undefined. */
export function getSavedPasskey(user: { passkeys?: Record<string, SavedPasskey> }, host: string): SavedPasskey | undefined {
    return user?.passkeys?.[host];
}
