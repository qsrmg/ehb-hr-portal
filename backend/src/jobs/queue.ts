import { PgBoss } from "pg-boss";
import { env } from "../config/env.js";
import { deliverEmail, type EmailMessage } from "../lib/mailer.js";
import { sendDueExitClearanceReminders, sendDueReminders } from "./reminders.js";
import { yearEndCarryForward } from "../services/leave.js";
import { deactivateDueExits } from "../services/exits.js";
import { notifyProbationDue } from "../services/probation.js";
import { notifyAssetVerificationDue } from "../services/assets.js";
import { cleanupOldActivity } from "../services/activity.js";
import { sendOverdueDigest } from "../services/tasks.js";
import { notifyRelativesDeclarationDue } from "../services/relatives.js";

// Background jobs run on pg-boss, which keeps its queue in the same PostgreSQL database (schema "pgboss").
const EMAIL_QUEUE = "email";
const REMINDER_QUEUE = "approval-reminders";
export const CARRY_FORWARD_QUEUE = "leave-carry-forward";
const EXIT_DEACTIVATION_QUEUE = "exit-deactivation";
const PROBATION_DUE_QUEUE = "probation-due";
const ASSET_VERIFICATION_QUEUE = "asset-verification-due";
const ACTIVITY_CLEANUP_QUEUE = "activity-cleanup";
const TASKS_OVERDUE_DIGEST_QUEUE = "tasks-overdue-digest";
const RELATIVES_DECLARATION_DUE_QUEUE = "relatives-declaration-due";
/** 00:05 on 1 January, company time. */
export const CARRY_FORWARD_CRON = "5 0 1 1 *";

let boss: PgBoss | null = null;

export type QueueOptions = {
  /** First retry delay for a failed email; doubles on each attempt. */
  retryDelaySeconds?: number;
  pollingIntervalSeconds?: number;
  /** Register the scheduled jobs (reminders, year-end carry forward). Off in most tests, which call them directly. */
  schedules?: boolean;
};

export async function startQueue(opts: QueueOptions = {}) {
  if (boss) return;
  const url = new URL(env.DATABASE_URL);
  url.search = ""; // drop Prisma-only parameters such as ?schema=public
  const instance = new PgBoss({ connectionString: url.toString(), schema: "pgboss", application_name: "hr-portal" });
  instance.on("error", (err: Error) => console.error("[queue]", err.message));
  await instance.start();

  await instance.createQueue(EMAIL_QUEUE, { retryLimit: 5, retryDelay: opts.retryDelaySeconds ?? 30, retryBackoff: true });
  await instance.work<EmailMessage>(EMAIL_QUEUE, { pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 2 }, async (jobs) => {
    for (const job of jobs) await deliverEmail(job.data);
  });

  if (opts.schedules !== false) {
    // Checks every 10 minutes; sendDueReminders itself enforces office hours and the 3-hour interval.
    await instance.createQueue(REMINDER_QUEUE);
    await instance.schedule(REMINDER_QUEUE, "*/10 * * * *", null, { tz: env.APP_TIMEZONE });
    await instance.work(REMINDER_QUEUE, async () => {
      const sent = await sendDueReminders();
      if (sent) console.log(`[reminders] queued ${sent} reminder(s)`);
      const exitSent = await sendDueExitClearanceReminders();
      if (exitSent) console.log(`[exits] queued ${exitSent} clearance reminder(s)`);
    });

    // If the server was down at midnight on 1 January, "once" runs the missed carry forward when it is back.
    await instance.createQueue(CARRY_FORWARD_QUEUE, { retryLimit: 3, retryDelay: 300 });
    await instance.schedule(CARRY_FORWARD_QUEUE, CARRY_FORWARD_CRON, null, { tz: env.APP_TIMEZONE, missed: "once" });
    await instance.work(CARRY_FORWARD_QUEUE, async () => {
      const { fromYear, updated } = await yearEndCarryForward();
      console.log(`[carry-forward] carried ${fromYear} into ${fromYear + 1}: ${updated} balances`);
    });

    // Every hour: logins of leavers whose last working day has ended are switched off.
    await instance.createQueue(EXIT_DEACTIVATION_QUEUE);
    await instance.schedule(EXIT_DEACTIVATION_QUEUE, "5 * * * *", null, { tz: env.APP_TIMEZONE });
    await instance.work(EXIT_DEACTIVATION_QUEUE, async () => {
      const count = await deactivateDueExits();
      if (count) console.log(`[exits] deactivated ${count} account(s) after their last working day`);
    });

    // Daily: the Line Manager (or HR) is told once per employee whose probation has just become due.
    await instance.createQueue(PROBATION_DUE_QUEUE, { retryLimit: 3, retryDelay: 300 });
    await instance.schedule(PROBATION_DUE_QUEUE, "10 0 * * *", null, { tz: env.APP_TIMEZONE, missed: "once" });
    await instance.work(PROBATION_DUE_QUEUE, async () => {
      const count = await notifyProbationDue();
      if (count) console.log(`[probation] notified for ${count} confirmation(s) due`);
    });

    // Daily: Admin is reminded to start an asset verification round (assets.auditReminderMonths setting).
    await instance.createQueue(ASSET_VERIFICATION_QUEUE, { retryLimit: 3, retryDelay: 300 });
    await instance.schedule(ASSET_VERIFICATION_QUEUE, "15 0 * * *", null, { tz: env.APP_TIMEZONE, missed: "once" });
    await instance.work(ASSET_VERIFICATION_QUEUE, async () => {
      const count = await notifyAssetVerificationDue();
      if (count) console.log("[assets] asset verification round reminder sent");
    });

    // Daily: daily activity-monitoring totals older than activity.retentionDays are deleted.
    await instance.createQueue(ACTIVITY_CLEANUP_QUEUE, { retryLimit: 3, retryDelay: 300 });
    await instance.schedule(ACTIVITY_CLEANUP_QUEUE, "20 0 * * *", null, { tz: env.APP_TIMEZONE, missed: "once" });
    await instance.work(ACTIVITY_CLEANUP_QUEUE, async () => {
      const count = await cleanupOldActivity();
      if (count) console.log(`[activity] deleted ${count} daily summary row(s) past retention`);
    });

    // Once per working day at 08:30 (sendOverdueDigest itself skips weekends and holidays, Pakistan time).
    await instance.createQueue(TASKS_OVERDUE_DIGEST_QUEUE, { retryLimit: 3, retryDelay: 300 });
    await instance.schedule(TASKS_OVERDUE_DIGEST_QUEUE, "30 8 * * *", null, { tz: env.APP_TIMEZONE, missed: "once" });
    await instance.work(TASKS_OVERDUE_DIGEST_QUEUE, async () => {
      const count = await sendOverdueDigest();
      if (count) console.log(`[tasks] overdue digest sent to ${count} assignee(s)`);
    });

    // Daily, off by default (relatives.reminderEnabled): nudges employees who have not yet declared a
    // relative or confirmed they have none (Code of Conduct §19).
    await instance.createQueue(RELATIVES_DECLARATION_DUE_QUEUE, { retryLimit: 3, retryDelay: 300 });
    await instance.schedule(RELATIVES_DECLARATION_DUE_QUEUE, "25 0 * * *", null, { tz: env.APP_TIMEZONE, missed: "once" });
    await instance.work(RELATIVES_DECLARATION_DUE_QUEUE, async () => {
      const count = await notifyRelativesDeclarationDue();
      if (count) console.log(`[relatives] declaration reminder sent to ${count} employee(s)`);
    });
  }
  boss = instance;
}

export async function stopQueue() {
  if (!boss) return;
  const instance = boss;
  boss = null;
  await instance.stop({ graceful: true, timeout: 5000 });
}

/**
 * Puts an email on the queue. Scripts that run without the queue (seed, one-off tools) send it directly.
 */
export async function enqueueEmail(msg: EmailMessage) {
  if (boss) {
    await boss.send(EMAIL_QUEUE, msg);
    return;
  }
  try {
    await deliverEmail(msg);
  } catch (err) {
    console.error(`[email] failed to send to ${msg.to}: ${(err as Error).message}`);
  }
}
