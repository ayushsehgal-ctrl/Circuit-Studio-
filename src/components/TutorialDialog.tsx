import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { loadExample, type ExampleId } from '../data/exampleProjects';
import { tutorials, type Tutorial } from '../data/tutorials';
import { useCircuitStore } from '../store/useCircuitStore';
import type { CircuitFragment } from '../types/circuit';
import { drawingSource } from '../utils/drawingSheet';
import { openExample } from '../utils/openExample';
import { DrawingSheets } from './DrawingSheets';
import { BoardIcon, BoltIcon, BookIcon, CubeIcon, SlidersIcon, TerminalIcon, TraceIcon, WaveIcon } from './Icons';
import { StudioDialog } from './StudioDialog';
import { useDrawingSheets } from './useDrawingSheets';
import './TutorialDialog.css';

const icons = { led: BoltIcon, divider: SlidersIcon, scope: WaveIcon, blink: BoardIcon,
  switch: TerminalIcon, finger: CubeIcon, filter: TraceIcon };

function Preview({ tutorial, project }: { tutorial: Tutorial; project: CircuitFragment }) {
  const dark = useCircuitStore((s) => s.theme === 'dark');
  const sources = useMemo(() => [drawingSource(project.circuit,
    Object.fromEntries(project.components.map((c) => [c.id, c])))], [project]);
  const { sheets, error } = useDrawingSheets(sources, tutorial.drawing);
  if (error) return <span role="alert">Preview unavailable: {error}</span>;
  return sheets ? <DrawingSheets sheets={sheets} titles={[tutorial.name]} dark={dark} silkscreen />
    : <span role="status">Drawing preview…</span>;
}

export default function TutorialDialog({ close, start }: { close: () => void; start: (tutorial: Tutorial, session: number) => void }) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<ExampleId>(tutorials[0].id);
  const [loaded, setLoaded] = useState<{ id: ExampleId; project?: CircuitFragment; error?: string }>();
  const [confirm, setConfirm] = useState<'tutorial' | 'example'>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const task = useRef<AbortController | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const projectName = useCircuitStore((s) => s.projectName);
  const dirty = useCircuitStore((s) => s.editRevision !== s.savedRevision);
  const hydrated = useCircuitStore((s) => s.isHydrated);
  const matches = tutorials.filter((t) => `${t.name} ${t.topic} ${t.description}`.toLowerCase().includes(search.trim().toLowerCase()));
  const tutorial = matches.find((t) => t.id === selected) ?? matches[0];
  const id = tutorial?.id;
  const result = id && loaded?.id === id ? loaded : undefined;
  const ready = !!result?.project && hydrated;

  // Never leave keyboard focus on Discard when the launch buttons change.
  useLayoutEffect(() => {
    if (!saving) (confirm ? back : searchBox).current?.focus();
  }, [confirm, saving]);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    task.current = controller;
    void loadExample(id, controller.signal).then((project) => {
      if (!controller.signal.aborted) setLoaded({ id, project });
    }).catch((e) => {
      if (!controller.signal.aborted) setLoaded({ id, error: e.message });
    });
    return () => controller.abort();
  }, [id]);

  function cancel() {
    task.current?.abort();
    close();
  }

  async function open(mode: 'example' | 'tutorial', save?: boolean) {
    const signal = task.current?.signal;
    if (!ready || !signal || !result?.project || saving) return;
    if (dirty && save === undefined) return setConfirm(mode);
    setError('');
    setSaving(true);
    try {
      const guided = mode === 'tutorial';
      const session = await openExample(tutorial, result.project, guided, !!save, signal);
      if (session && guided) start(tutorial, session);
      if (!session && !signal.aborted) setError('The current project was not saved. You can try again or go back.');
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }

  return <StudioDialog title="Tutorials and example projects" className="tutorial-dialog" close={cancel}
    error={result?.error || error} footer={confirm ? <>
      <span role="status" className="studio-hint">Save changes to <strong>{projectName || 'Untitled Circuit'}</strong> before opening {tutorial.name}?</span>
      <button className="btn" ref={back} disabled={saving} onClick={() => { setConfirm(undefined); setError(''); }}>Back</button>
      <button className="btn" disabled={saving} onClick={() => void open(confirm, false)}>Discard and open</button>
      <button className="btn primary" disabled={saving} onClick={() => void open(confirm, true)}>{saving ? 'Saving…' : 'Save and open'}</button>
    </> : <>
      <span className="studio-hint">{hydrated ? 'Each project opens as a new, editable copy.' : 'Loading your library…'}</span>
      <button className="btn" disabled={!ready || saving} onClick={() => void open('example')}>Open example</button>
      <button className="btn primary" disabled={!ready || saving} onClick={() => void open('tutorial')}><BookIcon /> Start tutorial</button>
    </>}>
    <div className="tutorial-browser">
      <div className="tutorial-catalog">
        <input type="search" ref={searchBox} placeholder="Find a project or topic" aria-label="Search example projects"
          value={search} disabled={!!confirm} onChange={(e) => { setSearch(e.target.value); setError(''); }} />
        <div className="tutorial-list" role="group" aria-label="Example projects">
          {matches.map((t) => {
            const Icon = icons[t.id];
            return <button key={t.id} aria-pressed={t.id === id} disabled={!!confirm}
              onClick={() => { setSelected(t.id); setError(''); }}>
              <Icon size={18} /><span><strong>{t.name}</strong><small>{t.topic} · {t.steps.length} steps</small></span>
            </button>;
          })}
        </div>
      </div>
      {tutorial ? <section className="tutorial-details" key={id} aria-label="Selected project">
        <h4>{tutorial.name}</h4>
        <p>{tutorial.description}</p>
        <div className="tutorial-preview studio-stage">
          {result?.project ? <Preview tutorial={tutorial} project={result.project} />
            : !result?.error && <span role="status">Loading project…</span>}
        </div>
        <ol aria-label="Tutorial steps">{tutorial.steps.map((step) => <li key={step.title}>{step.title}</li>)}</ol>
      </section> : <div role="status" className="empty-state">No matching projects. Try “Arduino” or “PCB”.</div>}
    </div>
  </StudioDialog>;
}
