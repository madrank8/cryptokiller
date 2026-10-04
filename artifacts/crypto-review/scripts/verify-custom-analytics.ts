import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { trackEvent } from "../src/lib/analytics";

trackEvent("scam_report_submitted", undefined); // SSR
const calls: unknown[] = [];
Object.assign(globalThis, { window: {} });
trackEvent("scam_report_submitted", undefined); // absent tracker
Object.assign(window, { umami: { track: (...args: unknown[]) => { calls.push(args); } } });
trackEvent("platform_search", { matched: false });
trackEvent("featured_investigation_clicked", { slug: "quantum-ai" });
trackEvent("ad_source_clicked", { evidence_id: "public-id" });
trackEvent("investigation_copy_succeeded", { format: "link" });
trackEvent("scam_report_submitted", undefined);
assert.equal(calls.length, 5);
assert.deepEqual(calls[0], ["platform_search", { matched: false }]);
assert.deepEqual(calls[4], ["scam_report_submitted", undefined]);
window.umami = { track() { throw new Error("tracker failure"); } };
assert.doesNotThrow(() => trackEvent("scam_report_submitted", undefined));
window.umami = { track() { return Promise.reject(new Error("async failure")); } };
trackEvent("scam_report_submitted", undefined);
await new Promise(resolve => setTimeout(resolve, 0));
const report = await readFile(new URL("../src/pages/ReportPage.tsx", import.meta.url), "utf8");
assert.match(report, /await submitReport\(\{ data: form \}\);\s+trackEvent\("scam_report_submitted", undefined\)/);
const review = await readFile(new URL("../src/pages/ReviewPage.tsx", import.meta.url), "utf8");
assert.match(review, /await navigator\.clipboard\.writeText\(text\);[\s\S]*?trackEvent\("investigation_copy_succeeded", \{ format: label \}\)/);
console.log("Custom analytics: five events, SSR/absent tracker, sync/async failure isolation, and successful-outcome placement passed.");