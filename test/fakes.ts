import type { Driver, DriverResult } from '../src/driver.ts';

/** A one-window computer: a text box and the buttons Save, Send and a password field. */
export function fakeComputer() {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const state = { value: '', saved: false, looks: 0, extraWindow: false, ignoresQuietTyping: false };
  const row = (id: number, title: string) => ({ app_name: 'Notes', title, pid: 7, window_id: id, z_index: id, is_on_screen: true });
  const driver: Driver = {
    async call(tool, args = {}): Promise<DriverResult> {
      calls.push({ tool, args });
      if (tool === 'list_windows')
        return { structuredContent: { windows: [row(1, 'Note'), ...(state.extraWindow ? [row(2, 'Saved')] : [])] } };
      if (tool === 'get_window_state') {
        state.looks += 1;
        const tree =
          args.window_id === 2
            ? '- [0] push button "OK"'
            : `- [0] text "" value="${state.value}"\n- [1] push button "Save"\n- [2] push button "Send"\n- [3] text "Password"`;
        return { structuredContent: { snapshot_id: `s${String(state.looks).padStart(8, '0')}`, tree_markdown: tree, elements: [{ element_index: 1, frame: { x: 10, y: 60, w: 80, h: 30 } }] } };
      }
      if (tool === 'run_steps') {
        const steps = args.steps as { tool: string; args: Record<string, unknown> }[];
        for (const step of steps) {
          if (step.tool === 'set_value') state.value = String(step.args.value);
          if (step.tool === 'type_text' && (!state.ignoresQuietTyping || args.delivery_mode === 'foreground'))
            state.value += String(step.args.text);
          if (step.tool === 'click' && String(step.args.element_token).endsWith(':1')) {
            state.saved = true;
            state.extraWindow = true;
          }
        }
        return { structuredContent: { steps: steps.map(() => ({ ok: true })) } };
      }
      return {};
    },
    close() {},
  };
  return { driver, calls, state, ran: () => calls.filter((c) => c.tool === 'run_steps').length };
}
