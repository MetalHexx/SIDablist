<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, waitFor } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import NumberField from './NumberField.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/NumberField',
    component: NumberField,
    args: { value: 120, min: 20, max: 300, label: 'Amount', onchange: fn() },
  });

  type User = ReturnType<typeof userEvent.setup>;

  /** Presses on the field and moves `up` from there, leaving the button held. */
  async function drag(user: User, field: HTMLElement, up: number) {
    const box = field.getBoundingClientRect();
    const clientX = Math.round(box.x + box.width / 2);
    const clientY = Math.round(box.y + box.height / 2);
    const end = { clientX, clientY: clientY - up };
    await user.pointer([
      { keys: '[MouseLeft>]', target: field, coords: { clientX, clientY } },
      { target: document.body, coords: end },
    ]);
    return end;
  }

  const release = (user: User, coords: { clientX: number; clientY: number }) =>
    user.pointer([{ keys: '[/MouseLeft]', target: document.body, coords }]);

  const reads = (field: HTMLElement, value: string) =>
    waitFor(() => expect(field).toHaveAttribute('aria-valuenow', value));

  const pause = (milliseconds: number) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds));
</script>

<script lang="ts">
  /** What each story's holder has been handed. */
  const values = $state<Record<string, number>>({});
</script>

{#snippet holding(args: ComponentProps<typeof NumberField>, context: { id: string })}
  <NumberField
    {...args}
    value={values[context.id] ?? args.value}
    onchange={(next, final) => {
      values[context.id] = next;
      args.onchange?.(next, final);
    }}
  />
{/snippet}

<!-- A holder that takes a while to hand a value back. -->
{#snippet late(args: ComponentProps<typeof NumberField>, context: { id: string })}
  <NumberField
    {...args}
    value={values[context.id] ?? args.value}
    onchange={(next, final) => {
      setTimeout(() => (values[context.id] = next), 100);
      args.onchange?.(next, final);
    }}
  />
{/snippet}

<Story
  name="At rest"
  args={{ 'data-kind': 'amount' }}
  template={holding}
  play={async ({ canvas }) => {
    const field = canvas.getByRole('spinbutton', { name: 'Amount' });
    await expect(field).toHaveAttribute('aria-valuenow', '120');
    await expect(field).toHaveAttribute('aria-valuemin', '20');
    await expect(field).toHaveAttribute('aria-valuemax', '300');
    await expect(field).toHaveAttribute('aria-valuetext', '120.0');
    await expect(field).toHaveAttribute('data-kind', 'amount');
    await expect(canvas.queryByRole('textbox')).toBeNull();
    await userEvent.tab();
    await expect(field).toHaveFocus();
  }}
/>

<Story
  name="With a unit"
  args={{ unit: '%' }}
  template={holding}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('spinbutton', { name: 'Amount' })).toHaveAttribute(
      'aria-valuetext',
      '120.0 %',
    );
  }}
/>

<Story
  name="Disabled"
  args={{ disabled: true }}
  template={holding}
  play={async ({ canvas, args }) => {
    const field = canvas.getByRole('spinbutton', { name: 'Amount' });
    await expect(field).toHaveAttribute('aria-disabled', 'true');
    await userEvent.tab();
    await expect(field).not.toHaveFocus();
    await userEvent.click(field);
    await userEvent.keyboard('{ArrowUp}');
    await expect(canvas.queryByRole('textbox')).toBeNull();
    await expect(args.onchange).not.toHaveBeenCalled();
  }}
/>

<Story
  name="Arrow keys"
  template={holding}
  play={async ({ canvas, args }) => {
    const field = canvas.getByRole('spinbutton', { name: 'Amount' });
    await userEvent.tab();
    await userEvent.keyboard('{ArrowUp}');
    await expect(args.onchange).toHaveBeenLastCalledWith(121, true);
    await userEvent.keyboard('{ArrowDown}');
    await expect(args.onchange).toHaveBeenLastCalledWith(120, true);
    await userEvent.keyboard('{Shift>}{ArrowUp}{/Shift}');
    await expect(args.onchange).toHaveBeenLastCalledWith(120.1, true);
    await expect(field).toHaveAttribute('aria-valuetext', '120.1');
  }}
/>

<Story
  name="Page and limits"
  template={holding}
  play={async ({ canvas, args }) => {
    const field = canvas.getByRole('spinbutton', { name: 'Amount' });
    await userEvent.tab();
    await userEvent.keyboard('{PageUp}');
    await expect(args.onchange).toHaveBeenLastCalledWith(130, true);
    await userEvent.keyboard('{PageDown}');
    await expect(args.onchange).toHaveBeenLastCalledWith(120, true);
    await userEvent.keyboard('{End}');
    await expect(args.onchange).toHaveBeenLastCalledWith(300, true);
    // At the limit there is no new value to report.
    await userEvent.keyboard('{ArrowUp}');
    await expect(args.onchange).toHaveBeenCalledTimes(3);
    await userEvent.keyboard('{Home}');
    await expect(args.onchange).toHaveBeenLastCalledWith(20, true);
    await expect(field).toHaveAttribute('aria-valuenow', '20');
  }}
/>

<Story
  name="Typed from a digit"
  template={holding}
  play={async ({ canvas, args }) => {
    const field = canvas.getByRole('spinbutton', { name: 'Amount' });
    await userEvent.tab();
    await userEvent.keyboard('128,5');
    await expect(canvas.getByRole('textbox', { name: 'Amount' })).toHaveValue('128,5');
    await userEvent.keyboard('{Enter}');
    await expect(args.onchange).toHaveBeenCalledTimes(1);
    await expect(args.onchange).toHaveBeenLastCalledWith(128.5, true);
    await expect(field).toHaveFocus();
    await expect(field).toHaveAttribute('aria-valuenow', '128.5');
  }}
/>

<Story
  name="Typed and put back"
  template={holding}
  play={async ({ canvas, args }) => {
    const field = canvas.getByRole('spinbutton', { name: 'Amount' });
    await userEvent.click(field);
    const input = canvas.getByRole('textbox', { name: 'Amount' });
    await expect(input).toHaveFocus();
    await expect(input).toHaveAttribute('inputmode', 'decimal');
    // The click selected the value, so typing replaces it.
    await userEvent.keyboard('200');
    await expect(input).toHaveValue('200');
    await userEvent.keyboard('{Escape}');
    await expect(canvas.queryByRole('textbox')).toBeNull();
    await expect(field).toHaveFocus();
    await expect(field).toHaveAttribute('aria-valuenow', '120');
    await expect(args.onchange).not.toHaveBeenCalled();
  }}
/>

<Story
  name="Out of range"
  template={holding}
  play={async ({ canvas, args }) => {
    await userEvent.tab();
    await userEvent.keyboard('{Enter}999');
    // Leaving the input keeps what was typed.
    await userEvent.tab();
    await expect(args.onchange).toHaveBeenLastCalledWith(300, true);
    const field = canvas.getByRole('spinbutton', { name: 'Amount' });
    await expect(field).toHaveAttribute('aria-valuenow', '300');
    await userEvent.click(field);
    await userEvent.keyboard('abc{Enter}');
    await expect(args.onchange).toHaveBeenCalledTimes(1);
    await expect(field).toHaveAttribute('aria-valuenow', '300');
  }}
/>

<Story
  name="Dragged"
  template={holding}
  play={async ({ canvas, args }) => {
    const field = canvas.getByRole('spinbutton', { name: 'Amount' });
    const user = userEvent.setup();
    const end = await drag(user, field, 40);
    await reads(field, '140');
    await expect(args.onchange).toHaveBeenLastCalledWith(140, false);
    await release(user, end);
    await expect(args.onchange).toHaveBeenLastCalledWith(140, true);
    await expect(canvas.queryByRole('textbox')).toBeNull();
  }}
/>

<Story
  name="Dragged with Shift"
  template={holding}
  play={async ({ canvas, args }) => {
    const field = canvas.getByRole('spinbutton', { name: 'Amount' });
    const user = userEvent.setup();
    const end = await drag(user, field, 40);
    await reads(field, '140');
    // The scale changes in the middle of the drag; what has been dragged already stays.
    await user.keyboard('{Shift>}');
    const further = { ...end, clientY: end.clientY - 40 };
    await user.pointer([{ target: document.body, coords: further }]);
    await reads(field, '144');
    await release(user, further);
    await user.keyboard('{/Shift}');
    await expect(args.onchange).toHaveBeenLastCalledWith(144, true);
  }}
/>

<Story
  name="Drag cancelled"
  template={holding}
  play={async ({ canvas, args }) => {
    const field = canvas.getByRole('spinbutton', { name: 'Amount' });
    const user = userEvent.setup();
    const end = await drag(user, field, 40);
    await reads(field, '140');
    await user.keyboard('{Escape}');
    await expect(args.onchange).toHaveBeenLastCalledWith(120, true);
    await reads(field, '120');
    await release(user, end);
    await expect(args.onchange).toHaveBeenLastCalledWith(120, true);
    await expect(canvas.queryByRole('textbox')).toBeNull();
  }}
/>

<Story
  name="A value handed back late"
  template={late}
  play={async ({ canvas, args }) => {
    const field = canvas.getByRole('spinbutton', { name: 'Amount' });
    await userEvent.tab();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}');
    await expect(args.onchange).toHaveBeenCalledTimes(3);
    await expect(args.onchange).toHaveBeenLastCalledWith(123, true);
    await expect(field).toHaveAttribute('aria-valuenow', '123');
    // Once the holder has caught up and the wait is over, its value is the one shown.
    await pause(700);
    await expect(field).toHaveAttribute('aria-valuenow', '123');
  }}
/>
