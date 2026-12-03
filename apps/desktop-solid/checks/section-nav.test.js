// The narrow section bar shows what fits, folds the rest into More, and never hides the
// current section. The page header keeps its actions in fixed slots.
import { describe, expect, test } from 'bun:test';
import { prioritySplit } from '../src/components/section-nav-model';

const source = (path) => Bun.file(new URL(`../${path}`, import.meta.url)).text();

describe('[section-nav] priority split', () => {
  test('everything shows when it fits', () => {
    expect(prioritySplit([60, 60, 60], 4, 70, 188, 0)).toEqual([true, true, true]);
  });

  test('leading sections fill the room beside More', () => {
    // 60 + 4 + 60 + 4 + More 70 = 198
    expect(prioritySplit([60, 60, 60, 60], 4, 70, 200, 0)).toEqual([true, true, false, false]);
  });

  test('the current section stays in the row even when it is last', () => {
    expect(prioritySplit([60, 60, 60, 60], 4, 70, 200, 3)).toEqual([true, false, false, true]);
  });

  test('order is kept: a later short section never jumps a longer one', () => {
    expect(prioritySplit([60, 120, 20], 4, 50, 150, 0)).toEqual([true, false, false]);
  });

  test('with no room at all only the current one shows', () => {
    expect(prioritySplit([80, 80, 80], 4, 60, 100, 1)).toEqual([false, true, false]);
  });
});

describe('[page-header] stable action slots', () => {
  test('gear, then menu, then the primary slot, for servers and instances alike', async () => {
    const header = await source('src/components/page-header.tsx');
    const gear = header.indexOf('icons/rail/settings');
    const menu = header.indexOf('<Menu');
    const primary = header.indexOf('page-header-primary"');
    expect(gear).toBeGreaterThan(0);
    expect(menu).toBeGreaterThan(gear);
    expect(primary).toBeGreaterThan(menu);
    for (const page of ['src/pages/servers/server-header.tsx', 'src/pages/library/instance/instance-header.tsx']) {
      const text = await source(page);
      expect(text).toContain('<PageHeader');
      // No action buttons outside the shared slots.
      expect(text).not.toContain('instance-header-actions');
    }
  });

  test('turning off lives in the machine settings, the header only offers Turn on in its notice', async () => {
    const header = await source('src/pages/servers/server-header.tsx');
    expect(header).not.toContain('power.turnOff');
    expect(header).toContain('onClick={power.toggle}');
    const menu = await source('src/pages/servers/power-menu.tsx');
    expect(menu).toContain('power.turnOff()');
  });
});

describe('[toast] undo toasts', () => {
  test('can be closed, which only hides them', async () => {
    const text = await source('ui/components/toast/toast.tsx');
    const undo = text.slice(text.indexOf('undo(options'), text.indexOf('/** Show a toast'));
    expect(undo).not.toContain('dismissible: false');
  });
});
