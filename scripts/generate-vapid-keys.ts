/**
 * M05/B4: prints a new VAPID key pair for Web Push. Run once per environment and put the values in the deployment
 * secrets (never commit them):
 *   npx tsx scripts/generate-vapid-keys.ts
 * Changing the pair invalidates every existing browser subscription (users re-enable notifications on /field).
 */
import webpush from "web-push";

const { publicKey, privateKey } = webpush.generateVAPIDKeys();
console.log(`NEXT_PUBLIC_VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log("VAPID_SUBJECT=mailto:support@roby.lu");
