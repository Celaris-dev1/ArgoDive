/** "Show numbers", then "click 12": anything on the screen can be pressed by its number, without an AI. The idea comes from voice control on phones and from OpenSky; see CREDITS.md. */
import type { Rect, Screen } from './screen.ts';

export interface Numbered {
  n: number;
  label: string;
  at: Rect;
}

const SHOW = /^\W*(?:please )?(?:(?:show|give|put|turn on)(?: me)?(?: the)? )?numbers(?: on(?: the screen)?)?(?: please)?\W*$/i;
const SAID = /^\W*(?:please )?(?:(?:click|press|tap|pick|choose|open|select|hit)(?: on)? )?(?:number |the )?(\d{1,3}|[a-z]+)(?: please)?\W*$/i;
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
/** Kinds of things that do something when they are pressed. */
const PRESSABLE = /^(?:push |toggle |radio |split |menu |check |combo |list |tab |page |tree |text |spin |scroll )?(?:button|link|hyperlink|menu ?item|menu|tab|item|check ?box|box|radio|edit|entry|switch|slider|combobox|ax\w*(?:button|link|field|area|box|item|tab|slider))\b/i;
const MOST = 150;
/** How far a thing may have moved and still be the same one when others are called the same. */
const NEAR = 60;

export const wantsNumbers = (task: string) => SHOW.test(task);

export function numberSaid(task: string): number | undefined {
  const said = SAID.exec(task)?.[1]?.toLowerCase();
  if (!said) return undefined;
  const n = /^\d+$/.test(said) ? Number(said) : WORDS.indexOf(said);
  return n > 0 ? n : undefined;
}

/** Everything that can be pressed, numbered the way people read: from the top, left to right. */
export function numbered(screen: Screen): Numbered[] {
  const found = screen.rows().flatMap(({ n, label }) => {
    const at = screen.place({ n });
    return at && at.w > 6 && at.h > 6 && PRESSABLE.test(label) ? [{ label, at }] : [];
  });
  const line = ({ at }: { at: Rect }) => Math.round((at.y + at.h / 2) / 16);
  return found
    .sort((a, b) => line(a) - line(b) || a.at.x - b.at.x)
    .slice(0, MOST)
    .map((each, i) => ({ n: i + 1, ...each }));
}

/** The same thing on the screen as it is now, or nothing when it went away: a stale number never presses something else. */
export function again(screen: Screen, was: Numbered): number | undefined {
  const far = (n: number) => {
    const at = screen.place({ n });
    return at ? Math.hypot(at.x - was.at.x, at.y - was.at.y) : Number.POSITIVE_INFINITY;
  };
  const alike = screen.rows().filter(({ label }) => label === was.label).map(({ n }) => ({ n, far: far(n) })).sort((a, b) => a.far - b.far);
  const [best, second] = alike;
  return best && (!second || best.far < NEAR) ? best.n : undefined;
}
