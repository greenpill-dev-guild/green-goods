/**
 * In a test run, Storybook pauses every CSS animation once a story's play function ends: it adds
 * a page-wide style (`animation-play-state: paused !important`) and removes it after the story's
 * `afterEach` hooks. It does not remove it when an `afterEach` throws, and that is how an axe
 * violation fails a story. The Vitest suite runs every story file in one page, so the leftover
 * style freezes every later story's animations at their first frame. A dialog never finishes
 * opening, Radix never unmounts it on close, and a play function that waits on
 * `animation.finished` hangs until the 15-second test timeout, far from the story that failed.
 *
 * Storybook's own cleanup runs before the next story starts, so a pause style still in the page
 * when a story begins has leaked. Remove it then.
 */
const STORYBOOK_PAUSE_RULE = "animation-play-state: paused !important";

export function releaseLeakedAnimationPause(doc: Document = document): void {
  for (const style of doc.head.querySelectorAll("style")) {
    if (style.textContent?.includes(STORYBOOK_PAUSE_RULE)) style.remove();
  }
}
