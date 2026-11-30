import assert from 'node:assert/strict';
import test from 'node:test';
import type { Prisma } from '../../generated/prisma/client.ts';
import {
  assertDemoResetEnvironment,
  DemoResetError,
  parseDemoResetArgs,
  resetDemoUser,
} from './reset.ts';

interface Row { id: string }
interface UserRow extends Row {
  email: string;
  role: 'APPLICANT' | 'ORDINARY_MEMBER' | 'PRESIDENT' | 'SYSTEM_ADMINISTRATOR';
  accountStatus: 'ACTIVE' | 'SUSPENDED';
  supabaseAuthUserId: string;
}

function fixture(role: UserRow['role'] = 'ORDINARY_MEMBER') {
  const state = {
    users: [{ id: 'user-1', email: 'dummy@example.com', role, accountStatus: 'SUSPENDED',
      supabaseAuthUserId: 'auth-user-1' }] as UserRow[],
    profiles: [{ id: 'profile-1', userId: 'user-1', profilePhotoObjectKey: 'profile-photo-kept' }],
    applications: [{ id: 'app-1', userId: 'user-1', status: 'ACTIVE' },
      { id: 'other-app', userId: 'other-user', status: 'UNDER_REVIEW' }],
    eligibilityAnswers: [{ id: 'answer-1', applicationId: 'app-1' }],
    documents: [{ id: 'document-1', applicationId: 'app-1' }],
    reviews: [{ id: 'review-1', applicationId: 'app-1', reviewerUserId: 'reviewer-user' },
      { id: 'foreign-review', applicationId: 'other-app', reviewerUserId: 'user-1' }],
    informationRequests: [{ id: 'request-1', applicationId: 'app-1' },
      { id: 'foreign-request', applicationId: 'other-app', requestedByUserId: 'user-1' }],
    memberships: [{ id: 'membership-1', userId: 'user-1', applicationId: 'app-1' }],
    payments: [{ id: 'payment-1', userId: 'user-1', applicationId: 'app-1', membershipId: 'membership-1' }],
    renewals: [{ id: 'renewal-1', userId: 'user-1', membershipId: 'membership-1', paymentId: 'payment-1' }],
    notifications: [{ id: 'notification-1', userId: 'user-1', eventType: 'MEMBERSHIP_ACTIVATED' },
      { id: 'event-notification', userId: 'user-1', eventType: 'EVENT_REGISTRATION_CONFIRMED' }],
    eventRegistrations: [{ id: 'registration-1', userId: 'user-1' }],
    audits: [{ id: 'audit-1', actorUserId: 'user-1' }],
  };

  const applicationIds = (where: { applicationId: { in: string[] } }) => new Set(where.applicationId.in);
  const store = {
    user: {
      findFirst: async () => state.users[0] ?? null,
      update: async ({ data }: { data: { role: UserRow['role']; accountStatus: 'ACTIVE' } }) => {
        const user = state.users[0];
        if (!user) throw new Error('missing fixture user');
        user.role = data.role;
        user.accountStatus = data.accountStatus;
        return user;
      },
    },
    membershipApplication: {
      findMany: async () => state.applications.filter(row => row.userId === 'user-1').map(({ id }) => ({ id })),
      deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        const ids = new Set(where.id.in); const before = state.applications.length;
        state.applications = state.applications.filter(row => !ids.has(row.id));
        return { count: before - state.applications.length };
      },
    },
    membership: {
      findMany: async () => state.memberships.filter(row => row.userId === 'user-1' && row.applicationId === 'app-1')
        .map(({ id }) => ({ id })),
      count: async () => state.memberships.filter(row => row.userId === 'user-1' && row.applicationId !== 'app-1').length,
      deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        const ids = new Set(where.id.in); const before = state.memberships.length;
        state.memberships = state.memberships.filter(row => !ids.has(row.id));
        return { count: before - state.memberships.length };
      },
    },
    payment: {
      findMany: async () => state.payments.filter(row => row.userId === 'user-1' && row.applicationId === 'app-1')
        .map(({ id }) => ({ id })),
      deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        const ids = new Set(where.id.in); const before = state.payments.length;
        state.payments = state.payments.filter(row => !ids.has(row.id));
        return { count: before - state.payments.length };
      },
    },
    renewalApplication: {
      count: async () => state.renewals.length,
      deleteMany: async () => { const count = state.renewals.length; state.renewals = []; return { count }; },
    },
    eligibilityAnswer: {
      count: async () => state.eligibilityAnswers.length,
      deleteMany: async ({ where }: { where: { applicationId: { in: string[] } } }) => {
        const ids = applicationIds(where); const before = state.eligibilityAnswers.length;
        state.eligibilityAnswers = state.eligibilityAnswers.filter(row => !ids.has(row.applicationId));
        return { count: before - state.eligibilityAnswers.length };
      },
    },
    applicationDocument: {
      count: async () => state.documents.length,
      deleteMany: async ({ where }: { where: { applicationId: { in: string[] } } }) => {
        const ids = applicationIds(where); const before = state.documents.length;
        state.documents = state.documents.filter(row => !ids.has(row.applicationId));
        return { count: before - state.documents.length };
      },
    },
    applicationReview: {
      count: async () => state.reviews.filter(row => row.applicationId === 'app-1').length,
      deleteMany: async ({ where }: { where: { applicationId: { in: string[] } } }) => {
        const ids = applicationIds(where); const before = state.reviews.length;
        state.reviews = state.reviews.filter(row => !ids.has(row.applicationId));
        return { count: before - state.reviews.length };
      },
    },
    informationRequest: {
      count: async () => state.informationRequests.filter(row => row.applicationId === 'app-1').length,
      deleteMany: async ({ where }: { where: { applicationId: { in: string[] } } }) => {
        const ids = applicationIds(where); const before = state.informationRequests.length;
        state.informationRequests = state.informationRequests.filter(row => !ids.has(row.applicationId));
        return { count: before - state.informationRequests.length };
      },
    },
    notification: {
      count: async () => state.notifications.filter(row => row.userId === 'user-1' &&
        !row.eventType.startsWith('EVENT_')).length,
      deleteMany: async () => {
        const before = state.notifications.length;
        state.notifications = state.notifications.filter(row => row.userId !== 'user-1' || row.eventType.startsWith('EVENT_'));
        return { count: before - state.notifications.length };
      },
    },
  };
  const database = {
    $transaction: async <T>(work: (transaction: Prisma.TransactionClient) => Promise<T>) =>
      work(store as unknown as Prisma.TransactionClient),
  } as unknown as Parameters<typeof resetDemoUser>[0];
  return { state, database };
}

test('reset preserves auth, User, MemberProfile and unrelated data while clearing the owned membership flow', async () => {
  const { state, database } = fixture();
  const originalAuthId = state.users[0]?.supabaseAuthUserId;
  const summary = await resetDemoUser(database, { email: 'DUMMY@example.com', dryRun: false,
    allowPrivilegedReset: false });

  assert.equal(summary.applications, 1);
  assert.equal(state.users.length, 1);
  assert.equal(state.users[0]?.supabaseAuthUserId, originalAuthId);
  assert.equal(state.users[0]?.role, 'APPLICANT');
  assert.equal(state.users[0]?.accountStatus, 'ACTIVE');
  assert.equal(state.profiles.length, 1);
  assert.equal(state.profiles[0]?.profilePhotoObjectKey, 'profile-photo-kept');
  assert.deepEqual(state.applications.map(row => row.id), ['other-app']);
  assert.equal(state.eligibilityAnswers.length, 0);
  assert.equal(state.documents.length, 0);
  assert.equal(state.memberships.length, 0);
  assert.equal(state.payments.length, 0);
  assert.equal(state.renewals.length, 0);
  assert.deepEqual(state.reviews.map(row => row.id), ['foreign-review']);
  assert.deepEqual(state.informationRequests.map(row => row.id), ['foreign-request']);
  assert.deepEqual(state.notifications.map(row => row.id), ['event-notification']);
  assert.equal(state.eventRegistrations.length, 1);
  assert.equal(state.audits.length, 1);

  const canCreateDraft = state.users[0]?.role === 'APPLICANT' && state.users[0].accountStatus === 'ACTIVE' &&
    !state.applications.some(row => row.userId === 'user-1');
  assert.equal(canCreateDraft, true);
  state.applications.push({ id: 'new-draft', userId: 'user-1', status: 'DRAFT' });
  assert.equal(state.applications.some(row => row.id === 'new-draft' && row.status === 'DRAFT'), true);
});

test('dry run reports the plan without changing records', async () => {
  const { state, database } = fixture('APPLICANT');
  const before = structuredClone(state);
  const summary = await resetDemoUser(database, { email: 'dummy@example.com', dryRun: true,
    allowPrivilegedReset: false });
  assert.equal(summary.dryRun, true);
  assert.deepEqual(state, before);
});

test('privileged accounts require the explicit development override', async () => {
  for (const role of ['PRESIDENT', 'SYSTEM_ADMINISTRATOR'] as const) {
    const { database } = fixture(role);
    await assert.rejects(resetDemoUser(database, { email: 'dummy@example.com', dryRun: false,
      allowPrivilegedReset: false }), DemoResetError);
  }
});

test('CLI guards and argument parsing are explicit', () => {
  assert.throws(() => assertDemoResetEnvironment({ NODE_ENV: 'production', ALLOW_DEMO_DATA_RESET: 'true' }),
    DemoResetError);
  assert.throws(() => assertDemoResetEnvironment({ NODE_ENV: 'development' }), DemoResetError);
  assert.doesNotThrow(() => assertDemoResetEnvironment({ NODE_ENV: 'development', ALLOW_DEMO_DATA_RESET: 'true' }));
  assert.deepEqual(parseDemoResetArgs(['--email', 'Dummy@Example.com', '--dry-run']),
    { email: 'dummy@example.com', dryRun: true });
});
