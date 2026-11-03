import { isIP } from "node:net";
import { and, eq } from "drizzle-orm";
import { accountCredentials } from "../drizzle/schema";
import { accountDatabase } from "../server/account/store";
import { issueChallenge } from "../server/account/service";
import { OWNER_EMAIL } from "../server/account/validation";

/** Operator utility: does not create senders, buy credits, activate plans,
 * print provider bodies, expose codes, or mark email verified. */
async function main() {
  const key = process.env.BREVO_API_KEY?.trim();
  const sender = process.env.ATPOS_MAIL_FROM?.trim().toLowerCase();
  if (!key || !sender || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender)) {
    console.log(JSON.stringify({ mailReady: false, reason: "missing_or_invalid_configuration" }));
    return false;
  }
  const headers = { "api-key": key, Accept: "application/json" };
  const [accountResponse, senderResponse] = await Promise.all([
    fetch("https://api.brevo.com/v3/account", { headers, signal: AbortSignal.timeout(15_000) }),
    fetch("https://api.brevo.com/v3/senders", { headers, signal: AbortSignal.timeout(15_000) }),
  ]);
  if (!accountResponse.ok || !senderResponse.ok) {
    const body = await accountResponse.json().catch(() => null) as { message?: unknown } | null;
    const message = typeof body?.message === "string" ? body.message : "";
    const ipBlocked = /ip address|unrecogni[sz]ed ip|ip.{0,30}(?:allow|authori|white)/i.test(message);
    const smtpKey = /^xsmtpsib-/i.test(key);
    const reason = ipBlocked ? "provider_ip_restriction" : smtpKey ? "smtp_key_instead_of_api_key" : "provider_validation_rejected";
    const blockedServerIpAddresses = ipBlocked ? [...new Set((message.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? []).filter(value => isIP(value) === 4))] : [];
    console.log(JSON.stringify({ mailReady: false, accountHttpStatus: accountResponse.status, sendersHttpStatus: senderResponse.status, reason, blockedServerIpAddresses, ownerCodeSent: false }));
    await senderResponse.body?.cancel();
    return false;
  }
  const account = await accountResponse.json() as { plan?: { type?: string }[]; relay?: { enabled?: boolean } };
  const response = await senderResponse.json() as { senders?: { email?: string; active?: boolean }[] };
  const plans = account.plan ?? [];
  const freePlanConfirmed = plans.some(plan => plan.type === "free") && !plans.some(plan => ["subscription", "payAsYouGo", "paid"].includes(plan.type ?? ""));
  const senderRecord = response.senders?.find(item => item.email?.trim().toLowerCase() === sender);
  const senderVerified = senderRecord?.active === true;
  const transactionalMailEnabled = account.relay?.enabled === true;
  const mailReady = freePlanConfirmed && senderVerified && transactionalMailEnabled;
  console.log(JSON.stringify({ mailReady, apiAuthenticated: true, freePlanConfirmed, senderListed: Boolean(senderRecord), senderVerified, transactionalMailEnabled }));
  if (!mailReady) return false;
  if (process.argv.includes("--send-owner-code")) {
    const db = await accountDatabase();
    const owners = await db.select({ userId: accountCredentials.userId, emailVerifiedAt: accountCredentials.emailVerifiedAt }).from(accountCredentials)
      .where(and(eq(accountCredentials.email, OWNER_EMAIL), eq(accountCredentials.accountRole, "owner"), eq(accountCredentials.accountStatus, "active"))).limit(2);
    if (owners.length !== 1) throw new Error("owner_not_unique");
    if (owners[0]!.emailVerifiedAt) {
      console.log(JSON.stringify({ ownerEmailAlreadyVerified: true, ownerCodeRequested: false }));
    } else {
      await issueChallenge(owners[0]!.userId, "verify_email");
      console.log(JSON.stringify({ ownerCodeAcceptedByProvider: true, inboxDeliveryConfirmed: false, ownerMustConfirmCodeInApplication: true }));
    }
  }
  return true;
}
main().then(ok => process.exit(ok ? 0 : 2)).catch(() => {
  // Driver/provider errors may contain secret headers or email codes: never dump them.
  console.error(JSON.stringify({ mailReady: false, reason: "verification_or_send_failed", inboxDeliveryConfirmed: false }));
  process.exit(1);
});
