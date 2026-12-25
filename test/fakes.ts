import type { Driver, DriverResult } from '../src/driver.ts';

/** A one-window computer: a text box and the buttons Save, Send and a password field. */
export function fakeComputer({ document = false, rich = false } = {}) {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const state = { value: '', saved: false, looks: 0, extraWindow: false, ignoresQuietTyping: false, likeNotepad: false, front: 1, selected: false, away: false, chat: false };
  /** The keys that close an app, here and on a Mac. */
  const closes = (keys: unknown) => ['alt,f4', 'cmd,q'].includes(String(keys));
  let top: unknown;
  const row = (id: number, title: string) => ({ app_name: 'Notes', title, pid: 7, window_id: id, z_index: id, is_on_screen: true, bounds: { x: id === 1 && state.away ? -32000 : 10, y: 10, width: 400, height: 300 } });
  const driver: Driver = {
    async call(tool, args = {}): Promise<DriverResult> {
      calls.push({ tool, args });
      if (tool === 'list_windows')
        return { structuredContent: { windows: [row(1, 'Note'), ...(state.front === 1 && !state.chat ? [] : [row(state.front === 1 ? 0 : 9, 'Chat')]), ...(state.extraWindow ? [row(2, 'Saved')] : [])] } };
      if (tool === 'get_window_state') {
        // The picture alone is not another look at the list.
        if (args.include_accessibility_tree !== false) state.looks += 1;
        const tree =
          args.window_id === 2
            ? '- [0] push button "OK"'
            : `- [0] ${document ? 'Document' : 'text'} "" value="${state.value}"\n- [1] push button "Save"\n- [2] push button "Send"\n- [3] text "Password"${rich ? Array.from({ length: 8 }, (_, i) => `\n- [${i + 4}] button "Tool ${i}"`).join('') : ''}`;
        return { content: [{ type: 'image', mimeType: 'image/png', data: 'AAAA' }], structuredContent: { screenshot_width: 100, screenshot_height: 80, snapshot_id: `s${String(state.looks).padStart(8, '0')}`, tree_markdown: tree, window_bounds: { x: 0, y: 0, w: 100, h: 80 }, elements: [{ element_index: 1, frame: { x: 10, y: 60, w: 80, h: 30 } }, { element_index: 2, frame: { x: 110, y: 60, w: 80, h: 30 } }] } };
      }
      if (tool === 'bring_to_front') {
        state.away = false;
        top = args.window_id;
      }
      if (tool === 'hotkey' && top === 0 && closes(args.keys)) state.chat = false;
      if (tool === 'run_steps') {
        const steps = args.steps as { tool: string; args: Record<string, unknown> }[];
        const done: { ok: boolean; message?: string }[] = [];
        for (const step of steps) {
          if (args.window_id === 0 && closes(step.args.keys)) state.chat = false;
          const refusal = { set_value: 'set_value: element [0] does not implement ValuePattern', hotkey: "PostMessage is ignored by this target's input pipeline." }[step.tool];
          if (state.likeNotepad && refusal) return { isError: true, structuredContent: { steps: [...done, { ok: false, message: refusal }] } };
          done.push({ ok: true });
          if (step.tool === 'set_value') state.value = String(step.args.value);
          if (step.tool === 'type_text' && (!state.ignoresQuietTyping || args.delivery_mode === 'foreground' || step.args.scope === 'desktop'))
            state.value += String(step.args.text);
          if (step.tool === 'click' && String(step.args.element_token).endsWith(':1')) {
            state.saved = true;
            state.extraWindow = true;
          }
        }
        return { structuredContent: { steps: steps.map(() => ({ ok: true })) } };
      }
      if (args.scope === 'desktop') {
        if (tool === 'hotkey') state.selected = true;
        if (tool === 'type_text') state.value = state.selected ? String(args.text) : state.value + String(args.text);
      }
      return {};
    },
    close() {},
  };
  return { driver, calls, state, ran: () => calls.filter((c) => c.tool === 'run_steps').length };
}
