import type { Tutorial } from '../data/tutorials';
import { useCircuitStore } from '../store/useCircuitStore';
import { BookIcon, ChevronLeftIcon, ChevronRightIcon } from './Icons';
import './TutorialGuide.css';

export interface GuideProgress {
  session: number;
  tutorial: Tutorial;
  // One outcome per previous step. Revisiting a step checks the current circuit again.
  results: boolean[];
}

export function TutorialGuide({ guide, done, change }: {
  guide: GuideProgress; done: boolean; change: (guide: GuideProgress | null) => void;
}) {
  const { tutorial, results } = guide;
  const index = results.length;
  const step = tutorial.steps[index];
  const last = index === tutorial.steps.length - 1;

  function advance() {
    const outcomes = [...results, done];
    if (!last) return change({ ...guide, results: outcomes });
    const count = outcomes.filter(Boolean).length;
    const complete = count === outcomes.length;
    change(null);
    useCircuitStore.getState().setStatus({ type: complete ? 'success' : 'info', text: complete
      ? `Tutorial complete: ${tutorial.name}. Keep experimenting or save your project.`
      : `${tutorial.name}: ${count} of ${outcomes.length} steps completed. Your circuit stays open.` });
  }

  return <section className="tutorial-guide" aria-label="Guided tutorial">
    <div className="guide-progress"><BookIcon size={18} /><div>
      <strong>{tutorial.name}</strong>
      <span>Step {index + 1} of {tutorial.steps.length}</span>
    </div></div>
    <div className="guide-task" aria-live="polite" aria-atomic="true">
      <strong>{step.title}</strong>{done && <span className="guide-checked">Step complete</span>}
      <div>{step.instruction}</div>
    </div>
    <div className="guide-actions">
      <button className="btn" disabled={!index} onClick={() => change({ ...guide, results: results.slice(0, -1) })}>
        <ChevronLeftIcon size={12} /> Back</button>
      <button className="btn" disabled={done} onClick={advance}>Skip</button>
      <button className="btn primary" disabled={!done} onClick={advance}>{last ? 'Finish' : 'Next'} <ChevronRightIcon size={12} /></button>
      <button className="icon-btn" aria-label="Exit tutorial" title="Exit tutorial and keep this circuit" onClick={() => change(null)}>×</button>
    </div>
  </section>;
}
