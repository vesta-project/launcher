import { expect, test } from 'bun:test';
import { InstallationStartError, queueInstallation } from '../src/features/installation/install-flow';

const instance = { name: 'Test instance' };

test('a failed queue keeps the saved instance recoverable and refreshes the library', async () => {
  const calls = [];
  const host = {
    async createInstance(draft) { calls.push(['create', draft]); return 42; },
    async queueInstance(id) { calls.push(['queue', id]); throw new Error('queue failed'); },
    async refreshInstances() { calls.push(['refresh']); },
  };

  const result = queueInstallation(host, instance);
  await expect(result).rejects.toBeInstanceOf(InstallationStartError);
  await expect(result).rejects.toMatchObject({ instanceId: 42 });
  expect(calls).toEqual([['create', instance], ['queue', 42], ['refresh']]);
});

test('the archive installer owns instance creation and receives the inspected metadata', async () => {
  const source = { kind: 'file', value: 'pack.mrpack' };
  const metadata = { manifest: 'test' };
  const calls = [];
  const host = {
    async installArchive(...args) { calls.push(['archive', ...args]); return 42; },
    async refreshInstances() { calls.push(['refresh']); },
  };

  await expect(queueInstallation(host, instance, source, metadata)).resolves.toBe(42);
  expect(calls).toEqual([['archive', source, instance, metadata], ['refresh']]);
});
