import { ColourPicker, type ColourPickerPreset } from '@vesta/ui';
import { Row, Stack } from '@workbench/kit';
import type { Story, StoryMeta } from '@workbench/story';
import { createSignal, For } from 'solid-js';

const accentPresets: ColourPickerPreset[] = [
  { value: '#1AA3B8', label: 'Teal' },
  { value: '#3B82F6', label: 'Blue' },
  { value: '#8B5CF6', label: 'Violet' },
  { value: '#EC4899', label: 'Pink' },
  { value: '#F59E0B', label: 'Amber' },
  { value: '#22A55B', label: 'Green' },
  { value: '#E5E7EB', label: 'Silver' },
];

/** A controlled well that logs commits, the way the Appearance page will use it. */
function Well(props: {
  label: string;
  initial: string;
  presets?: ColourPickerPreset[];
  helper?: string;
  defaultOpen?: boolean;
  onCommit?: (hex: string) => void;
}) {
  const [value, setValue] = createSignal(props.initial);
  return (
    <ColourPicker
      label={props.label}
      value={value()}
      onChange={setValue}
      onCommit={props.onCommit}
      presets={props.presets ?? accentPresets}
      helper={props.helper}
      defaultOpen={props.defaultOpen}
      onReset={() => {
        setValue(props.initial);
        props.onCommit?.(props.initial);
      }}
    />
  );
}

const Single: Story = {
  description: 'One well. The value updates live while dragging, and commits on release, Enter or a preset.',
  render: () => {
    const [committed, setCommitted] = createSignal('#1AA3B8');
    return (
      <Stack gap={8}>
        <Well label="Accent" initial="#1AA3B8" helper="Buttons, sliders and links use this." onCommit={setCommitted} />
        <span style={{ color: 'var(--vesta-color-text-muted)', 'font-size': 'var(--vesta-text-sm)' }}>
          Last commit {committed()}
        </span>
      </Stack>
    );
  },
};

const paints = [
  { label: 'Frame', initial: '#0E1A1F', helper: 'The titlebar, rail and the border round the content.' },
  { label: 'Paper', initial: '#15232A', helper: 'Pages, cards and fields start from this.' },
  { label: 'Ink', initial: '#E6EDF0', helper: 'Text and icons.' },
  { label: 'Accent', initial: '#1AA3B8', helper: 'Buttons, sliders and links use this.' },
];

const Paints: Story = {
  description: 'The four paints on the Appearance page. Long labels truncate under the well.',
  render: () => (
    <Stack gap={16}>
      <Row>
        <For each={paints}>{(paint) => <Well label={paint.label} initial={paint.initial} helper={paint.helper} />}</For>
      </Row>
      <Row>
        <Well label="Background gradient start" initial="#4F2159" />
        <Well label="Empty" initial="not a colour" />
      </Row>
    </Stack>
  ),
};

const Open: Story = {
  description: 'The popover open, as in the mockup. Arrow keys move in the square and the strip, Shift moves further.',
  render: () => (
    <div style={{ 'min-block-size': '330px' }}>
      <Row>
        <For each={paints.slice(0, 3)}>{(paint) => <Well label={paint.label} initial={paint.initial} />}</For>
        <Well label="Accent" initial="#1AA3B8" helper="Buttons, sliders and links use this." defaultOpen />
      </Row>
    </div>
  ),
};

export default {
  title: 'Controls/Colour picker',
  stories: { Single, Paints, Open },
} satisfies StoryMeta;
