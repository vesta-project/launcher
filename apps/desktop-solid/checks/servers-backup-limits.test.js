import { describe, expect, test } from 'bun:test';
import { draftDiff, profileProblems, sizeBytes, sizeLimitValid, sizeParts, suggestedProfile, usageShare } from '../src/features/servers/backup-setup-model';
import { serverErrorPresentation } from '../src/features/servers/errors';
import { createFixtureServers } from '../src/features/servers/fixtures';

const MB = 1024 ** 2;
const GB = 1024 ** 3;

describe('[backup limits] sizes', () => {
  test('typed sizes become whole bytes, and nothing below zero', () => {
    expect(sizeBytes(2, 'GB')).toBe(2 * GB);
    expect(sizeBytes(1.5, 'GB')).toBe(1.5 * GB);
    expect(sizeBytes(500, 'MB')).toBe(500 * MB);
    expect(sizeBytes(0, 'GB')).toBe(null);
    expect(sizeBytes(-1, 'MB')).toBe(null);
    expect(sizeBytes(Number.NaN, 'MB')).toBe(null);
  });

  test('stored limits read back as the unit they were typed in', () => {
    expect(sizeParts(null)).toBe(null);
    expect(sizeParts(undefined)).toBe(null);
    expect(sizeParts(2 * GB)).toEqual({ value: 2, unit: 'GB' });
    expect(sizeParts(1.5 * GB)).toEqual({ value: 1.5, unit: 'GB' });
    expect(sizeParts(1500 * MB)).toEqual({ value: 1500, unit: 'MB' });
    expect(sizeParts(300 * MB)).toEqual({ value: 300, unit: 'MB' });
  });

  test('unlimited is valid, zero and fractions are not', () => {
    expect([null, undefined, 1, GB].every(sizeLimitValid)).toBe(true);
    expect([0, -5, 1.5].some(sizeLimitValid)).toBe(false);
    expect(profileProblems({ ...suggestedProfile(), maxCollectionBytes: 0 }, [])).toContain('size-limit');
    expect(profileProblems({ ...suggestedProfile(), maxCollectionBytes: GB }, [])).not.toContain('size-limit');
  });

  test('a limit change counts as an edit, unset and null are the same', () => {
    const base = { ...suggestedProfile(), name: 'daily' };
    expect(draftDiff([base], [{ ...base, maxSnapshotBytes: null }]).changed).toEqual([]);
    expect(draftDiff([base], [{ ...base, maxSnapshotBytes: GB }]).changed).toEqual(['daily']);
  });

  test('usage share stays between empty and full', () => {
    expect(usageShare(5, null)).toBe(null);
    expect(usageShare(5, 10)).toBe(0.5);
    expect(usageShare(50, 10)).toBe(1);
  });
});

describe('[backup limits] failures read plainly', () => {
  test('both limit codes have their own words', () => {
    expect(serverErrorPresentation({ code: 'internal', reason: 'backup_snapshot_size_limit_reached' }).message).toBe('servers.backups.error-snapshot-size');
    expect(serverErrorPresentation({ code: 'internal', reason: 'backup_collection_limit_reached' }).message).toBe('servers.backups.error-collection');
  });

  test('preview storage reports each profile with its limits', async () => {
    const client = createFixtureServers({ latencyMs: 0 });
    const storage = await client.backupStorage('fixture-survival', true);
    expect(storage.profiles.length).toBeGreaterThan(0);
    expect(storage.profiles[0]).toMatchObject({ maxSnapshotBytes: null, maxCollectionBytes: null });
    expect(typeof storage.profiles[0].collectionBytes).toBe('number');
  });
});
