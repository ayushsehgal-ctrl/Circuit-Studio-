import { createContext, useContext } from 'react';
import type { TutorialStep } from '../data/tutorials';

export const TutorialHint = createContext<TutorialStep | undefined>(undefined);

// A stable ref reveals an off-screen control once when it becomes the target.
// It does not steal keyboard focus or scroll again on simulation frames.
const marker = {
  'data-guided': true,
  ref: (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
};

export function useTutorialHint() {
  const step = useContext(TutorialHint);
  function highlight(target: NonNullable<TutorialStep['target']>, part?: string) {
    return step?.target === target && (!part || part === step.part) ? marker : undefined;
  }
  return { step, highlight };
}
