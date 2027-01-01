import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { checkElectricalRules } from '../simulation/electricalRules';
import { focusedIssue, useCircuitStore } from '../store/useCircuitStore';
import { ChevronDownIcon, ChevronUpIcon } from './Icons';

// Keep the report independent of live simulation frames and in-progress drags.
export const ChecksPanel = memo(function ChecksPanel() {
  const circuit = useCircuitStore((s) => s.transactionBaseline ?? s.circuit);
  const library = useCircuitStore((s) => s.library);
  const current = useCircuitStore(focusedIssue);
  const jump = useCircuitStore((s) => s.jumpToIssue);
  const setNetLabel = useCircuitStore((s) => s.setNetLabel);
  const deleteWire = useCircuitStore((s) => s.deleteWire);
  const issues = useMemo(() => checkElectricalRules(circuit, library), [circuit, library]);
  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.length - errors;
  const index = issues.findIndex((issue) => issue.id === current?.id);
  const heading = useRef<HTMLHeadingElement>(null);
  const active = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => { heading.current?.focus(); }, []);
  useLayoutEffect(() => { active.current?.scrollIntoView({ block: 'nearest' }); }, [current]);

  return (
    <section className="checks-panel" aria-label="Electrical checks">
      <div className="checks-summary">
        <h3 ref={heading} tabIndex={-1}>Electrical rule check</h3>
        <div role="status" aria-atomic="true">
          {!issues.length ? <span className="checks-ok">{circuit.instances.length ? 'No issues found.' : 'Place a part to start checking.'}</span> : <>
            <span className={errors ? 'check-error' : ''}>{errors} error{errors === 1 ? '' : 's'}</span>
            {' · '}<span className={warnings ? 'check-warning' : ''}>{warnings} warning{warnings === 1 ? '' : 's'}</span>
          </>}
        </div>
        {!!issues.length && <div className="checks-nav">
          <button className="btn small secondary" aria-label="Previous problem"
            onClick={() => jump(issues[index <= 0 ? issues.length - 1 : index - 1])}>
            <ChevronUpIcon size={12} /> Prev
          </button>
          <span aria-live="polite">{index < 0 ? 'Locate' : `${index + 1} / ${issues.length}`}</span>
          <button className="btn small secondary" aria-label="Next problem"
            onClick={() => jump(issues[(index + 1) % issues.length])}>
            Next <ChevronDownIcon size={12} />
          </button>
        </div>}
        <p>Checks update as you edit.{!!issues.length && ' Select a problem to locate it.'}</p>
      </div>
      <ol className="checks-list">
        {issues.map((issue, i) => {
          const { target, severity, code } = issue;
          return (
            <li key={issue.id}>
              <button className="check-row" data-rule={code} onClick={() => jump(issue)}
                aria-current={index === i} ref={index === i ? active : undefined}>
                <span className={`check-${severity}`}>{severity === 'error' ? 'Error' : 'Warning'}</span>
                <strong>{issue.title}</strong>
                <span>{issue.message}</span>
              </button>
              {index === i && code === 'orphan-label' && ('wireId' in target || 'pinId' in target) && (
                <button className="btn small danger full-width" onClick={() => setNetLabel(target, '')}>Remove detached label</button>
              )}
              {index === i && code === 'invalid-wire' && 'wireId' in target && (
                <button className="btn small danger full-width" onClick={() => deleteWire(target.wireId)}>Remove broken wire</button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
});
