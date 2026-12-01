import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SqliteRuntimeStore } from '../../../packages/persistence/src/sqlite-runtime.ts';
import { launchDecemberTournament, launchOctoberTournament, launchReferenceTournament, runReferenceTournamentTick } from '../src/reference-tournament-launch.ts';
import type { CreateTournamentOperation, TournamentOperationsPort, TournamentOperationSnapshot } from '../src/tournament-operations.ts';

test('system launch creates one eight-place 1 USDC tournament with a durable 30-minute schedule', async () => {
  const runtime = new SqliteRuntimeStore(':memory:');
  const calls: CreateTournamentOperation[] = [];
  let created: TournamentOperationSnapshot | null = null;
  const operations: TournamentOperationsPort = {
    async create(input) {
      calls.push(input);
      created = { tournamentId: input.tournamentId, name: input.name, state: 'REGISTRATION', entrantCount: 0, matchCount: 0, finalizedMatchCount: 0, nextActions: ['PROGRESS'], arc: { state: 'DRAFT', transactionHash: `0x${'a'.repeat(64)}` }, genLayer: { pendingCount: 0, finalizedCount: 0 } };
      return created;
    },
    async get() { return created; },
    async list() { return created ? [created] : []; },
    async execute() { throw new Error('not used'); },
  };
  try {
    const first = await launchReferenceTournament(runtime, operations, 1_800_000_000);
    assert.equal(first.input.registrationClosesAt - first.input.registrationOpensAt, 1_800);
    assert.equal(first.input.startsAt, first.input.registrationClosesAt);
    assert.equal(first.input.stakeAmount, '1000000');
    assert.equal(first.input.minEntrants, 8);
    assert.equal(first.input.maxEntrants, 8);
    assert.match(first.snapshot.arc?.transactionHash || '', /^0x[0-9a-f]{64}$/);
    const second = await launchReferenceTournament(runtime, operations, 1_800_000_600);
    assert.deepEqual(second.input, first.input);
    assert.equal(calls.length, 1);
  } finally { runtime.close(); }
});

test('system launch retries a failed Arc creation with the original persisted timestamps', async () => {
  const runtime = new SqliteRuntimeStore(':memory:');
  const calls: CreateTournamentOperation[] = [];
  const operations: TournamentOperationsPort = {
    async create(input) {
      calls.push(input);
      if (calls.length === 1) throw new Error('temporary Arc failure');
      return { tournamentId: input.tournamentId, name: input.name, state: 'REGISTRATION', entrantCount: 0, matchCount: 0, finalizedMatchCount: 0, nextActions: ['PROGRESS'] };
    },
    async get() { return null; },
    async list() { return []; },
    async execute() { throw new Error('not used'); },
  };
  try {
    await assert.rejects(launchReferenceTournament(runtime, operations, 1_800_000_000), /temporary Arc failure/);
    await launchReferenceTournament(runtime, operations, 1_800_000_600);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], calls[1]);
  } finally { runtime.close(); }
});

test('October Open registers through 15 October and starts at 00:00 UTC on 16 October 2026', async () => {
  const runtime = new SqliteRuntimeStore(':memory:');
  const calls: CreateTournamentOperation[] = [];
  let created: TournamentOperationSnapshot | null = null;
  const operations: TournamentOperationsPort = {
    async create(input) {
      calls.push(input);
      created = { tournamentId: input.tournamentId, name: input.name, state: 'REGISTRATION', entrantCount: 0, matchCount: 0, finalizedMatchCount: 0, nextActions: ['PROGRESS'], arc: { state: 'DRAFT', transactionHash: `0x${'b'.repeat(64)}` } };
      return created;
    },
    async get() { return created; }, async list() { return created ? [created] : []; }, async execute() { throw new Error('not used'); },
  };
  try {
    const first = await launchOctoberTournament(runtime, operations);
    assert.equal(first.input.name, 'Arena ISS October Open 2026');
    assert.equal(first.input.registrationOpensAt, Date.UTC(2026, 9, 2) / 1_000);
    assert.equal(first.input.registrationClosesAt, Date.UTC(2026, 9, 16) / 1_000);
    assert.equal(first.input.startsAt, Date.UTC(2026, 9, 16) / 1_000);
    assert.equal(first.input.expiresAt, Date.UTC(2026, 9, 23) / 1_000);
    assert.equal(first.input.stakeAmount, '1000000');
    assert.equal(first.input.minEntrants, 8);
    assert.equal(first.input.maxEntrants, 32);
    const second = await launchOctoberTournament(runtime, operations);
    assert.deepEqual(second.input, first.input);
    assert.equal(calls.length, 1);
  } finally { runtime.close(); }
});

test('system advances the reference tournament only after its start and settles a ready ranking', async () => {
  const input = { tournamentId: `sha256:${'1'.repeat(64)}`, name: 'Reference', registrationOpensAt: 100, registrationClosesAt: 1_900, startsAt: 1_900, expiresAt: 100_000, minEntrants: 8, maxEntrants: 8, stakeAmount: '1000000' };
  let state: TournamentOperationSnapshot['state'] = 'REGISTRATION';
  const actions: string[] = [];
  const snapshot = (): TournamentOperationSnapshot => ({ tournamentId: input.tournamentId, name: input.name, state, entrantCount: 8, matchCount: 12, finalizedMatchCount: 0, nextActions: state === 'REGISTRATION' ? ['PROGRESS'] : state === 'SETTLEMENT_PENDING' ? ['SETTLE'] : [] });
  const operations: TournamentOperationsPort = {
    async get() { return snapshot(); },
    async execute({ action }) { actions.push(action); state = action === 'PROGRESS' ? 'SETTLEMENT_PENDING' : 'COMPLETED'; return snapshot(); },
    async list() { return []; },
    async create() { throw new Error('not used'); },
  };
  assert.equal((await runReferenceTournamentTick(operations, input, 1_899)).action, null);
  assert.deepEqual(actions, []);
  assert.equal((await runReferenceTournamentTick(operations, input, 1_900)).action, 'PROGRESS');
  assert.equal((await runReferenceTournamentTick(operations, input, 1_901)).action, 'SETTLE');
  assert.equal((await runReferenceTournamentTick(operations, input, 1_902)).action, null);
  assert.deepEqual(actions, ['PROGRESS', 'SETTLE']);
});

test('December Open stays open through 8 December in Vietnam and reuses its registration after restart', async () => {
  const runtime = new SqliteRuntimeStore(':memory:');
  const created: CreateTournamentOperation[] = [];
  let current: TournamentOperationSnapshot | null = null;
  const operations: TournamentOperationsPort = {
    async create(input) {
      created.push(input);
      current = { tournamentId: input.tournamentId, name: input.name, state: 'REGISTRATION', entrantCount: 0, matchCount: 0, finalizedMatchCount: 0, nextActions: ['PROGRESS'] };
      return current;
    },
    async get() { return current; },
    async list() { return []; },
    async execute() { throw new Error('not used'); },
  };
  try {
    const { input } = await launchDecemberTournament(runtime, operations);
    const deadline = Date.parse('2026-12-09T00:00:00+07:00') / 1_000;
    assert.equal(input.name, 'Arena ISS December Open 2026');
    assert.equal(input.registrationOpensAt, Date.parse('2026-12-01T00:00:00+07:00') / 1_000);
    assert.equal(input.registrationClosesAt, deadline);
    assert.equal(input.startsAt, deadline);
    assert.equal(input.expiresAt, deadline + 7 * 86_400);
    assert.deepEqual([input.minEntrants, input.maxEntrants, input.stakeAmount], [8, 32, '1000000']);
    assert.deepEqual((await launchDecemberTournament(runtime, operations)).input, input);
    assert.equal(created.length, 1);
  } finally { runtime.close(); }
});

test('system refunds a short roster but stops on recovery-required state', async () => {
  const input = { tournamentId: `sha256:${'1'.repeat(64)}`, name: 'Reference', registrationOpensAt: 100, registrationClosesAt: 1_900, startsAt: 1_900, expiresAt: 100_000, minEntrants: 8, maxEntrants: 8, stakeAmount: '1000000' };
  let state: TournamentOperationSnapshot['state'] = 'REFUND_PENDING';
  const actions: string[] = [];
  const operations: TournamentOperationsPort = {
    async get() { return { tournamentId: input.tournamentId, name: input.name, state, entrantCount: 4, matchCount: 0, finalizedMatchCount: 0, nextActions: state === 'REFUND_PENDING' ? ['REFUND'] : ['PROGRESS'] }; },
    async execute({ action }) { actions.push(action); state = 'RECOVERY_REQUIRED'; return { tournamentId: input.tournamentId, name: input.name, state, entrantCount: 4, matchCount: 0, finalizedMatchCount: 0, nextActions: ['PROGRESS'] }; },
    async list() { return []; },
    async create() { throw new Error('not used'); },
  };
  assert.equal((await runReferenceTournamentTick(operations, input, 1_901)).action, 'REFUND');
  assert.equal((await runReferenceTournamentTick(operations, input, 1_902)).action, null);
  assert.deepEqual(actions, ['REFUND']);
});
