/** The optional OpenHack account, as the dashboard sees it. The sign-in token never leaves the local server. */
export interface AccountView {
  signedIn: boolean;
  /** The OpenHack app this install signs in to. */
  appUrl: string;
  email?: string;
  name?: string;
  /** The organization the sign-in was approved for. */
  organization?: string;
  /** A sign-in waiting for approval in the browser. */
  pending?: { userCode: string; verificationUrl: string; expiresAt: string };
  /** Why the last sign-in did not finish. */
  error?: string;
}
export interface AccountResponse { account: AccountView }
