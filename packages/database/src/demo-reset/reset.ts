import type { Prisma, PrismaClient, UserAccountStatus, UserRole } from '../../generated/prisma/client.ts';

const protectedRoles = new Set<UserRole>([
  'PRESIDENT',
  'DEPUTY_PRESIDENT',
  'SECRETARY',
  'ASSISTANT_SECRETARY',
  'TREASURER',
  'COMMITTEE_MEMBER',
  'SYSTEM_ADMINISTRATOR',
]);

const membershipRoles = new Set<UserRole>([
  'ORDINARY_MEMBER',
  'LIFETIME_MEMBER',
  'ASSOCIATE_MEMBER',
  'HONORARY_MEMBER',
]);

const resetNotificationEvents = [
  'APPLICATION_SUBMITTED',
  'APPLICATION_REVIEW_STARTED',
  'ADDITIONAL_INFORMATION_REQUESTED',
  'APPLICATION_RECOMMENDED',
  'APPLICATION_APPROVED',
  'APPLICATION_REJECTED',
  'PAYMENT_SUBMITTED',
  'PAYMENT_VERIFIED',
  'PAYMENT_REJECTED',
  'MEMBERSHIP_ACTIVATED',
] as const;

type ResetDatabase = Pick<PrismaClient, '$transaction'>;

export class DemoResetError extends Error {}

export interface DemoResetOptions {
  email: string;
  dryRun: boolean;
  allowPrivilegedReset: boolean;
  beforeMutation?(summary: DemoResetSummary): void;
}

export interface DemoResetSummary {
  user: string;
  role: UserRole | null;
  accountStatus: UserAccountStatus | null;
  applications: number;
  payments: number;
  memberships: number;
  renewalApplications: number;
  eligibilityAnswers: number;
  applicationDocuments: number;
  applicationReviews: number;
  informationRequests: number;
  workflowNotifications: number;
  resultingRole: UserRole;
  resultingAccountStatus: 'ACTIVE';
  dryRun: boolean;
}

export function assertDemoResetEnvironment(env: NodeJS.ProcessEnv): void {
  if (env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test') {
    throw new DemoResetError('Demo reset requires NODE_ENV=development (or test for automated tests).');
  }
  if (env.ALLOW_DEMO_DATA_RESET !== 'true') {
    throw new DemoResetError('Demo reset requires ALLOW_DEMO_DATA_RESET=true.');
  }
}

export function parseDemoResetArgs(args: readonly string[]): { email: string; dryRun: boolean } {
  let email = '';
  let dryRun = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--dry-run') {
      dryRun = true;
      continue;
    }
    if (argument === '--email') {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) throw new DemoResetError('--email requires a value.');
      email = value.trim().toLowerCase();
      index += 1;
      continue;
    }
    throw new DemoResetError(`Unknown argument: ${argument ?? ''}`);
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new DemoResetError('Provide one valid email with --email.');
  }
  return { email, dryRun };
}

function nextRole(role: UserRole | null, preservedMemberships: number): UserRole {
  if (protectedRoles.has(role as UserRole)) return role as UserRole;
  if (role === null || (membershipRoles.has(role) && preservedMemberships === 0)) return 'APPLICANT';
  return role;
}

async function countApplicationChildren(transaction: Prisma.TransactionClient, applicationIds: string[]) {
  if (applicationIds.length === 0) {
    return { eligibilityAnswers: 0, applicationDocuments: 0, applicationReviews: 0, informationRequests: 0 };
  }
  const where = { applicationId: { in: applicationIds } };
  const [eligibilityAnswers, applicationDocuments, applicationReviews, informationRequests] = await Promise.all([
    transaction.eligibilityAnswer.count({ where }),
    transaction.applicationDocument.count({ where }),
    transaction.applicationReview.count({ where }),
    transaction.informationRequest.count({ where }),
  ]);
  return { eligibilityAnswers, applicationDocuments, applicationReviews, informationRequests };
}

export async function resetDemoUser(database: ResetDatabase, options: DemoResetOptions): Promise<DemoResetSummary> {
  const normalizedEmail = options.email.trim().toLowerCase();
  return database.$transaction(async transaction => {
    const user = await transaction.user.findFirst({
      where: { email: { equals: normalizedEmail, mode: 'insensitive' } },
      select: { id: true, email: true, role: true, accountStatus: true, supabaseAuthUserId: true },
    });
    if (!user?.email) throw new DemoResetError('No canonical user exists for that email.');
    if (!user.supabaseAuthUserId) {
      throw new DemoResetError('The selected user has no linked Supabase Auth identity.');
    }
    if (protectedRoles.has(user.role as UserRole) && !options.allowPrivilegedReset) {
      throw new DemoResetError('Committee and system accounts require ALLOW_DEMO_PRIVILEGED_RESET=true.');
    }

    const applications = await transaction.membershipApplication.findMany({
      where: { userId: user.id }, select: { id: true },
    });
    const applicationIds = applications.map(application => application.id);
    const memberships = applicationIds.length === 0 ? [] : await transaction.membership.findMany({
      where: { applicationId: { in: applicationIds } }, select: { id: true },
    });
    const membershipIds = memberships.map(membership => membership.id);
    const payments = applicationIds.length === 0 && membershipIds.length === 0 ? [] : await transaction.payment.findMany({
      where: { OR: [
        { applicationId: { in: applicationIds } },
        { membershipId: { in: membershipIds } },
      ] },
      select: { id: true },
    });
    const paymentIds = payments.map(payment => payment.id);
    const [renewalApplications, preservedMemberships, childCounts, workflowNotifications] = await Promise.all([
      membershipIds.length === 0 && paymentIds.length === 0 ? Promise.resolve(0) :
        transaction.renewalApplication.count({ where: { OR: [
          { membershipId: { in: membershipIds } }, { paymentId: { in: paymentIds } },
        ] } }),
      transaction.membership.count({ where: { userId: user.id, id: { notIn: membershipIds } } }),
      countApplicationChildren(transaction, applicationIds),
      transaction.notification.count({ where: { userId: user.id, eventType: { in: [...resetNotificationEvents] } } }),
    ]);
    const resultingRole = nextRole(user.role, preservedMemberships);
    const summary: DemoResetSummary = {
      user: user.email,
      role: user.role,
      accountStatus: user.accountStatus,
      applications: applicationIds.length,
      payments: paymentIds.length,
      memberships: membershipIds.length,
      renewalApplications,
      ...childCounts,
      workflowNotifications,
      resultingRole,
      resultingAccountStatus: 'ACTIVE',
      dryRun: options.dryRun,
    };
    options.beforeMutation?.(summary);
    if (options.dryRun) return summary;

    if (membershipIds.length > 0 || paymentIds.length > 0) {
      await transaction.renewalApplication.deleteMany({ where: { OR: [
        { membershipId: { in: membershipIds } }, { paymentId: { in: paymentIds } },
      ] } });
    }
    if (paymentIds.length > 0) await transaction.payment.deleteMany({ where: { id: { in: paymentIds } } });
    if (membershipIds.length > 0) await transaction.membership.deleteMany({ where: { id: { in: membershipIds } } });
    if (applicationIds.length > 0) {
      const where = { applicationId: { in: applicationIds } };
      await transaction.eligibilityAnswer.deleteMany({ where });
      await transaction.applicationDocument.deleteMany({ where });
      await transaction.applicationReview.deleteMany({ where });
      await transaction.informationRequest.deleteMany({ where });
      await transaction.membershipApplication.deleteMany({ where: { id: { in: applicationIds } } });
    }
    await transaction.notification.deleteMany({
      where: { userId: user.id, eventType: { in: [...resetNotificationEvents] } },
    });
    await transaction.user.update({
      where: { id: user.id }, data: { role: resultingRole, accountStatus: 'ACTIVE' },
    });
    return summary;
  }, { isolationLevel: 'Serializable' });
}
