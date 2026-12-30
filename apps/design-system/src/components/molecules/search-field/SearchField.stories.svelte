<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, waitFor } from 'storybook/test';
  import Button from '../../atoms/button/Button.svelte';
  import SearchField from './SearchField.svelte';

  /** Whether something drawn over the field, such as its button, lies within the input. */
  function insideInput(input: Element, over: Element): boolean {
    const outer = input.getBoundingClientRect();
    const inner = over.getBoundingClientRect();
    return (
      inner.left >= outer.left &&
      inner.right <= outer.right &&
      inner.top >= outer.top &&
      inner.bottom <= outer.bottom
    );
  }

  const { Story } = defineMeta({
    title: 'Molecules/SearchField',
    component: SearchField,
    args: {
      label: 'Search tunes',
      placeholder: 'Search',
      hint: 'Ctrl+F',
      onvalue: fn(),
      ondown: fn(),
    },
  });
</script>

<script lang="ts">
  let outside: ReturnType<typeof SearchField> | undefined;
</script>

<Story
  name="Empty with its hint"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('search')).toBeInTheDocument();
    const input = canvas.getByRole('searchbox', { name: 'Search tunes' });
    await expect(input).toHaveValue('');
    await expect(canvas.getByText('Ctrl+F')).toHaveAttribute('aria-hidden', 'true');
    await expect(insideInput(input, canvas.getByText('Ctrl+F'))).toBe(true);
    await expect(canvas.queryByRole('button', { name: 'Clear search' })).toBeNull();

    // With nothing to clear, Escape goes on to whatever is around the field.
    const heard = fn();
    window.addEventListener('keydown', heard);
    await userEvent.click(input);
    await userEvent.keyboard('{Escape}');
    window.removeEventListener('keydown', heard);
    await expect(heard).toHaveBeenCalledTimes(1);
    await expect(args.onvalue).not.toHaveBeenCalled();

    await userEvent.keyboard('monty');
    await expect(args.onvalue).toHaveBeenLastCalledWith('monty');
    await expect(canvas.queryByText('Ctrl+F')).toBeNull();
    await expect(canvas.getByRole('button', { name: 'Clear search' })).toBeInTheDocument();
  }}
/>

<Story
  name="Filled"
  args={{ value: 'commando' }}
  play={async ({ canvas }) => {
    const input = canvas.getByRole('searchbox', { name: 'Search tunes' });
    await expect(input).toHaveValue('commando');
    const button = canvas.getByRole('button', { name: 'Clear search' });
    await expect(insideInput(input, button)).toBe(true);
    await expect(canvas.queryByText('Ctrl+F')).toBeNull();
  }}
/>

<Story
  name="Cleared by its button"
  args={{ value: 'commando' }}
  play={async ({ canvas, args }) => {
    const input = canvas.getByRole('searchbox');
    await userEvent.click(canvas.getByRole('button', { name: 'Clear search' }));
    await expect(input).toHaveValue('');
    await expect(input).toHaveFocus();
    await expect(args.onvalue).toHaveBeenLastCalledWith('');
    await expect(canvas.getByText('Ctrl+F')).toBeInTheDocument();
  }}
/>

<Story
  name="Cleared by Escape"
  args={{ value: 'commando' }}
  play={async ({ canvas, args }) => {
    const input = canvas.getByRole('searchbox');
    const heard = fn();
    window.addEventListener('keydown', heard);
    await userEvent.click(input);
    await userEvent.keyboard('{Escape}');
    window.removeEventListener('keydown', heard);
    await expect(input).toHaveValue('');
    await expect(input).toHaveFocus();
    await expect(heard).not.toHaveBeenCalled();
    await expect(args.onvalue).toHaveBeenLastCalledWith('');
  }}
/>

<Story
  name="Length capped"
  args={{ maxlength: 5 }}
  play={async ({ canvas, args }) => {
    const input = canvas.getByRole('searchbox');
    await userEvent.type(input, 'commando');
    await expect(input).toHaveValue('comma');
    await expect(args.onvalue).toHaveBeenLastCalledWith('comma');
  }}
/>

<Story
  name="Arrow Down"
  args={{ value: 'commando' }}
  play={async ({ canvas, args }) => {
    await userEvent.tab();
    await expect(canvas.getByRole('searchbox')).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    await expect(args.ondown).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Focused from outside"
  args={{ value: 'commando' }}
  play={async ({ canvas }) => {
    const input = canvas.getByRole<HTMLInputElement>('searchbox');
    await userEvent.click(canvas.getByRole('button', { name: 'Find' }));
    await waitFor(() => expect(input).toHaveFocus());
    await expect(input.selectionStart).toBe(0);
    await expect(input.selectionEnd).toBe('commando'.length);
  }}
>
  {#snippet template(args)}
    <SearchField bind:this={outside} {...args} />
    <Button onclick={() => outside?.focus()}>Find</Button>
  {/snippet}
</Story>
