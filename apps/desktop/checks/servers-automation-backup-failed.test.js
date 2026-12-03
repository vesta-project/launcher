import { describe, expect, test } from 'bun:test';
import { insertPlaceholder, notifyPlaceholders, runFailureCode, templateDraft, workflowProblems } from '../src/features/servers/automation-model';

describe('[automation] when a backup fails', () => {
  test('the retry template starts on any failed backup and is valid as it comes', () => {
    const draft = templateDraft('retry-failed-backup', { name: 'Retry', principalId: 'p', offsetMinutes: 0, profile: 'daily' });
    expect(draft.trigger).toEqual({ kind: 'backup_failed', profile: null });
    expect(draft.steps.map((step) => step.action.kind)).toEqual(['notify', 'delay', 'backup', 'notify']);
    expect(draft.steps[0].action.body).toContain('{{backup_error_code}}');
    expect(draft.steps[2].onFailure).toEqual({ kind: 'goto', stepId: 'alert' });
    expect(workflowProblems(draft)).toEqual([]);
  });

  test('only that trigger offers the failure code, and inserting it once is enough', () => {
    expect(notifyPlaceholders({ kind: 'backup_failed', profile: null })).toEqual(['{{backup_error_code}}']);
    expect(notifyPlaceholders({ kind: 'backup_completed', profile: null })).toEqual([]);
    expect(insertPlaceholder('', '{{backup_error_code}}')).toBe('{{backup_error_code}}');
    expect(insertPlaceholder('Failed:', '{{backup_error_code}}')).toBe('Failed: {{backup_error_code}}');
    expect(insertPlaceholder('Failed: ', '{{backup_error_code}}')).toBe('Failed: {{backup_error_code}}');
    expect(insertPlaceholder('Got {{backup_error_code}}', '{{backup_error_code}}')).toBe('Got {{backup_error_code}}');
  });

  test('a run knows the failure that started it', () => {
    const event = { kind: 'backup_failed', profile: 'daily', errorCode: 'backup_collection_limit_reached' };
    expect(runFailureCode({ trigger: { kind: 'manual' }, triggerEvent: null })).toBe(null);
    expect(runFailureCode({ trigger: { kind: 'event', event }, triggerEvent: null })).toBe('backup_collection_limit_reached');
    expect(runFailureCode({ trigger: { kind: 'event', event: { kind: 'server_started' } }, triggerEvent: event })).toBe('backup_collection_limit_reached');
    expect(runFailureCode({ trigger: { kind: 'event', event: { kind: 'server_started' } }, triggerEvent: null })).toBe(null);
  });
});
