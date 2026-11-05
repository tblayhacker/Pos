import { and, eq, gt, isNull } from "drizzle-orm";
import { accountCredentials, users } from "../../drizzle/schema";
import { accountDatabase, audit } from "../account/store";
import { sha256 } from "../account/crypto";
import { AccountError } from "../account/security";
import { issueSession } from "../account/sessions";
import { sanitizeUser } from "../account/policy";
import { googleAccounts, googleLoginFlows } from "./schema";
import {
  GOOGLE_FLOW_MS,
  randomFlowSecret,
  type GoogleIdentity,
} from "./provider";

export async function createGoogleFlow(browserToken: string) {
  const state = randomFlowSecret();
  const nonce = randomFlowSecret();
  const codeVerifier = randomFlowSecret();
  const db = await accountDatabase();
  await db
    .insert(googleLoginFlows)
    .values({
      stateHash: sha256(state),
      browserHash: sha256(browserToken),
      nonce,
      codeVerifier,
      expiresAt: new Date(Date.now() + GOOGLE_FLOW_MS),
    });
  return { state, nonce, codeVerifier };
}
export async function consumeGoogleFlow(state: string, browserToken: string) {
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(state) ||
    !/^[A-Za-z0-9_-]{43}$/.test(browserToken)
  )
    throw new AccountError(403, "انتهى تحقق Google؛ ابدأ الدخول مجدداً");
  const db = await accountDatabase();
  return db.transaction(async tx => {
    const [flow] = await tx
      .select()
      .from(googleLoginFlows)
      .where(
        and(
          eq(googleLoginFlows.stateHash, sha256(state)),
          eq(googleLoginFlows.browserHash, sha256(browserToken)),
          isNull(googleLoginFlows.consumedAt),
          gt(googleLoginFlows.expiresAt, new Date())
        )
      )
      .limit(1)
      .for("update");
    if (
      !flow ||
      flow.consumedAt ||
      flow.expiresAt.getTime() <= Date.now() ||
      flow.stateHash !== sha256(state) ||
      flow.browserHash !== sha256(browserToken)
    )
      throw new AccountError(403, "انتهى تحقق Google؛ ابدأ الدخول مجدداً");
    await tx
      .update(googleLoginFlows)
      .set({ consumedAt: new Date(), codeVerifier: "consumed" })
      .where(eq(googleLoginFlows.stateHash, flow.stateHash));
    return { nonce: flow.nonce, codeVerifier: flow.codeVerifier };
  });
}
export function mayLinkGoogle(
  credentials:
    | { email: string; emailVerifiedAt: Date | null; accountStatus: string }
    | undefined,
  identity: GoogleIdentity,
  existingSubject?: string
): boolean {
  return Boolean(
    credentials &&
      credentials.accountStatus === "active" &&
      credentials.emailVerifiedAt &&
      credentials.email.toLowerCase() === identity.email &&
      (!existingSubject || existingSubject === identity.subject)
  );
}
export async function loginExistingGoogleAccount(identity: GoogleIdentity) {
  const db = await accountDatabase();
  return db.transaction(async tx => {
    const [credentials] = await tx
      .select()
      .from(accountCredentials)
      .where(eq(accountCredentials.email, identity.email))
      .limit(1)
      .for("update");
    if (!credentials || !mayLinkGoogle(credentials, identity))
      throw new AccountError(
        403,
        "دخول Google متاح لحساب POS موجود ونشط وبريد موثق مطابق فقط"
      );
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, credentials.userId))
      .limit(1);
    if (!user) throw new AccountError(403, "تعذر الدخول إلى حساب POS");
    const [link] = await tx
      .select()
      .from(googleAccounts)
      .where(eq(googleAccounts.userId, user.id))
      .limit(1)
      .for("update");
    if (!mayLinkGoogle(credentials, identity, link?.subject))
      throw new AccountError(403, "حساب Google لا يطابق الربط المعتمد");
    if (!link) {
      const [other] = await tx
        .select()
        .from(googleAccounts)
        .where(eq(googleAccounts.subject, identity.subject))
        .limit(1);
      if (other) throw new AccountError(403, "تعذر ربط حساب Google");
      await tx
        .insert(googleAccounts)
        .values({
          userId: user.id,
          subject: identity.subject,
          emailAtLink: identity.email,
        });
      await audit(tx, user.id, user.id, "google_account_linked");
    }
    const session = await issueSession(tx, user.id);
    await tx
      .update(users)
      .set({ lastSignedIn: new Date() })
      .where(eq(users.id, user.id));
    await audit(tx, user.id, user.id, "google_session_logged_in");
    return { user: sanitizeUser(user, credentials), ...session };
  });
}
