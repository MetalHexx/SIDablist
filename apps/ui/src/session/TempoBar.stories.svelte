<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import type { AppControl, ControlState, MixerControl } from '@live-sid/core/session';
  import TempoBar from './TempoBar.svelte';

  type BarControl = AppControl | MixerControl;

  /** Each control's state, as a playing set the mixer leads has it, but for what `changes` says. */
  function states(
    changes: Partial<Record<BarControl, Partial<ControlState>>> = {},
  ): (control: BarControl) => ControlState {
    const usual: Partial<Record<BarControl, Partial<ControlState>>> = {
      bpm: { value: 120, range: { min: 40, max: 250, step: 0.1 } },
      master: { on: true },
      auto: { on: true },
      'launch-wait': { value: 2 },
      play: { on: true },
    };
    return (control) => ({
      enabled: true,
      on: null,
      value: null,
      range: null,
      ...usual[control],
      ...changes[control],
    });
  }

  const STOPPED = { play: { on: false }, stop: { enabled: false } } as const;
  const DECK_BPM = { value: 142, range: { min: 40, max: 250, step: 0.1 } };

  const { Story } = defineMeta({
    title: 'Session/Tempo bar',
    component: TempoBar,
    args: {
      state: states(),
      control: (control: BarControl) => `app.${control}`,
      platform: 'windows',
      onuse: fn(),
    },
  });
</script>

<Story
  name="Nothing to start, mixer leading"
  args={{ state: states({ ...STOPPED, play: { enabled: false, on: false } }) }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Master' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(canvas.getByRole('button', { name: 'Play' })).toBeDisabled();
    await expect(canvas.getByRole('button', { name: 'Stop' })).toBeDisabled();
  }}
/>

<Story
  name="Playing, a deck leading, Auto on"
  args={{ state: states({ bpm: DECK_BPM, master: { enabled: false, on: false } }) }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('spinbutton', { name: 'Tempo' })).toHaveAttribute(
      'aria-valuetext',
      '142.0 BPM',
    );
    await expect(canvas.getByRole('button', { name: 'Master' })).toBeDisabled();
    await expect(canvas.getByRole('button', { name: 'Auto' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }}
/>

<Story
  name="Playing, Auto off, mixer leading"
  args={{ state: states({ auto: { on: false } }) }}
  play={async ({ canvas, args }) => {
    const user = userEvent.setup();
    const field = canvas.getByRole('spinbutton', { name: 'Tempo' });
    await expect(field).toHaveAttribute('aria-valuemin', '40');
    await expect(field).toHaveAttribute('aria-valuemax', '250');
    field.focus();
    await user.keyboard('{ArrowUp}');
    await expect(args.onuse).toHaveBeenLastCalledWith('bpm', 121);
    await user.click(canvas.getByRole('button', { name: 'Master' }));
    await expect(args.onuse).toHaveBeenLastCalledWith('master');
    await user.click(canvas.getByRole('button', { name: 'Auto' }));
    await expect(args.onuse).toHaveBeenLastCalledWith('auto');

    const wait = canvas.getByRole('combobox', { name: 'Launch wait' });
    await expect(wait).toHaveDisplayValue('1 bar');
    await user.selectOptions(wait, '2 bars');
    await expect(args.onuse).toHaveBeenLastCalledWith('launch-wait', 3);

    const play = canvas.getByRole('button', { name: 'Play' });
    await expect(play).toHaveAttribute('aria-pressed', 'true');
    await user.click(play);
    await expect(args.onuse).toHaveBeenLastCalledWith('play');
    await user.keyboard('{Shift>}');
    await user.click(play);
    await user.keyboard('{/Shift}');
    await expect(args.onuse).toHaveBeenLastCalledWith('play-on');
    await user.click(canvas.getByRole('button', { name: 'Stop' }));
    await expect(args.onuse).toHaveBeenLastCalledWith('stop');
  }}
/>

<Story
  name="Playing, Auto off, a deck leading"
  args={{ state: states({ master: { on: false }, auto: { on: false } }) }}
  play={async ({ canvas }) => {
    const user = userEvent.setup();
    const field = canvas.getByRole('spinbutton', { name: 'Tempo' });
    const along = [
      field,
      canvas.getByRole('button', { name: 'Master' }),
      canvas.getByRole('button', { name: 'Auto' }),
      canvas.getByRole('combobox', { name: 'Launch wait' }),
      canvas.getByRole('button', { name: 'Play' }),
      canvas.getByRole('button', { name: 'Stop' }),
    ];
    await user.tab();
    await expect(field).toHaveFocus();
    for (const control of along.slice(1)) {
      await user.keyboard('{ArrowRight}');
      await expect(control).toHaveFocus();
    }
    for (const control of along.slice(0, -1).reverse()) {
      await user.keyboard('{ArrowLeft}');
      await expect(control).toHaveFocus();
    }
    await expect(canvas.getByRole('combobox', { name: 'Launch wait' })).toHaveDisplayValue('1 bar');
    await user.tab();
    await expect(canvas.getByRole('toolbar').contains(document.activeElement)).toBe(false);
  }}
/>

<Story
  name="Stopped, something to start"
  args={{ state: states({ ...STOPPED, master: { enabled: false } }) }}
  play={async ({ canvas }) => {
    const user = userEvent.setup();
    const master = canvas.getByRole('button', { name: 'Master' });
    await expect(master).toBeDisabled();
    await expect(master).toHaveAttribute('aria-pressed', 'true');
    await expect(canvas.getByRole('button', { name: 'Play' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    const field = canvas.getByRole('spinbutton', { name: 'Tempo' });
    const auto = canvas.getByRole('button', { name: 'Auto' });
    field.focus();
    await user.keyboard('{ArrowRight}');
    await expect(auto).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    await expect(field).toHaveFocus();
  }}
/>
