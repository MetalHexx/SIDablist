<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';

  interface Props {
    /** The toolbar's accessible name. */
    label: string;
    children: Snippet;
  }

  let { label, children }: Props = $props();

  const CONTROLS = 'button, select, input, [role="spinbutton"]';
  const KEYS: readonly string[] = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
  /** Inputs that have no use of their own for Left, Right, Home and End. */
  const PRESSED_INPUTS: readonly string[] = [
    'button',
    'checkbox',
    'color',
    'file',
    'image',
    'reset',
    'submit',
  ];

  let toolbar: HTMLElement | undefined;
  /** Controls that have had focus, the latest first. */
  let used: EventTarget[] = [];

  const all = () => [...(toolbar?.querySelectorAll<HTMLElement>(CONTROLS) ?? [])];

  function usable(control: HTMLElement): boolean {
    if (control.matches(':disabled, [aria-disabled="true"]')) return false;
    const off = control.closest('[hidden], [inert]');
    if (off && off !== toolbar && toolbar?.contains(off)) return false;
    // In a toolbar that is itself out of sight nothing has a box, so only the attributes count.
    return !toolbar?.checkVisibility() || control.checkVisibility({ visibilityProperty: true });
  }

  /** Leaves one tab stop: the control last used that can be, else the first. */
  function rove() {
    const controls = all();
    const open = controls.filter(usable);
    const stop = used.find((control) => open.includes(control as HTMLElement)) ?? open[0];
    for (const control of controls) {
      const index = control === stop ? '0' : '-1';
      // Only a change is written: the observer below hears every write.
      if (control.getAttribute('tabindex') !== index) control.setAttribute('tabindex', index);
    }
  }

  const mount: Attachment<HTMLElement> = (node) => {
    toolbar = node;
    const observer = new MutationObserver(rove);
    observer.observe(node, {
      subtree: true,
      childList: true,
      attributeFilter: ['disabled', 'aria-disabled', 'hidden', 'inert', 'tabindex'],
    });
    rove();
    return () => {
      observer.disconnect();
      toolbar = undefined;
    };
  };

  /** Focuses the toolbar's tab stop. */
  export function focus(): void {
    all()
      .find((control) => control.tabIndex === 0 && usable(control))
      ?.focus();
  }

  function onfocusin({ target }: FocusEvent) {
    if (!(target instanceof HTMLElement) || !target.matches(CONTROLS)) return;
    used = [target, ...used.filter((other) => other !== target && (other as Node).isConnected)];
    rove();
  }

  /** Whether the control answers these keys itself, as a text input and an open select do. */
  function keepsKeys(control: EventTarget | null): boolean {
    if (control instanceof HTMLSelectElement) return control.matches(':open');
    return control instanceof HTMLInputElement && !PRESSED_INPUTS.includes(control.type);
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || !KEYS.includes(event.key) || keepsKeys(event.target)) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const controls = all().filter(usable);
    const index = controls.indexOf(event.target as HTMLElement);
    if (index === -1) return;
    // Also at the ends: a closed select would take the key and change its value.
    event.preventDefault();
    let next = index;
    if (event.key === 'ArrowLeft') next = Math.max(0, index - 1);
    else if (event.key === 'ArrowRight') next = Math.min(controls.length - 1, index + 1);
    else next = event.key === 'Home' ? 0 : controls.length - 1;
    controls[next]?.focus();
  }
</script>

<!-- The toolbar itself is never focused: its keys arrive from the controls inside it. -->
<!-- svelte-ignore a11y_interactive_supports_focus -->
<div class="toolbar" role="toolbar" aria-label={label} {@attach mount} {onfocusin} {onkeydown}>
  {@render children()}
</div>

<style>
  @layer components {
    .toolbar {
      display: flex;
      align-items: center;
      gap: var(--space-2);
    }
  }
</style>
