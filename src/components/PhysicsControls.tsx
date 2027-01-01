import type { ComponentDefinition, ComponentInstance, PhysicsSettings } from '../types/circuit';
import type { ComponentSimResult } from '../simulation/dcSolver';
import { physicsSettings, ranges, type JointMotion } from '../simulation/mechanics/settings';
import { useCircuitStore } from '../store/useCircuitStore';
import { NumericSetting } from './PartParameters';

export function JointLoad({ joint, state }: { joint: JointMotion; state: string }) {
  const { stalled, contact, torqueMNm } = joint;
  const torque = Math.abs(torqueMNm) < 0.05 ? 0 : torqueMNm;
  return <div className="joint-load">
    <span className={stalled || contact ? 'check-warning' : undefined}>
      {stalled ? 'Stalled' : contact ? 'Contact' : state}{stalled && contact && ' · Contact'}
    </span>
    <span title="Estimated drive torque">{torque.toFixed(1)} mN·m</span>
  </div>;
}

export function PhysicsControls({ def, instance, sim }: {
  def: ComponentDefinition; instance: ComponentInstance; sim?: ComponentSimResult;
}) {
  const update = useCircuitStore((s) => s.updateInstanceProperties);
  const motor = def.model3D.builtinType === 'dc-motor';
  const settings = physicsSettings(def, instance.properties?.physics);
  const change = (patch: Partial<PhysicsSettings>) => update(instance.id, {
    physics: { enabled: settings.enabled, ...instance.properties?.physics, ...patch },
  });
  const field = (key: keyof typeof ranges, label: string) => <NumericSetting key={key} label={label}
    value={settings[key]} {...ranges[key]} change={(value) => change({ [key]: value })} />;
  const shaft = motor && sim?.motion?.joints[0];
  const string = sim?.motion?.string;
  return <section className="inspector-section physics-controls" aria-label="Motion settings">
    <label className="physics-toggle">Mechanical physics
      <input type="checkbox" role="switch" checked={settings.enabled} onChange={(e) => change({ enabled: e.target.checked })} />
    </label>
    {settings.enabled && <>
      {sim && !sim.motion && <span className="muted">Preparing physics…</span>}
      {shaft && <div className="shaft-reading">
        <strong>{sim.motorRpm} RPM</strong>
        <JointLoad joint={shaft} state={sim.motorRpm ? shaft.torqueMNm ? 'Running' : 'Coasting' : 'Stopped'} />
      </div>}
      {field('torqueMNm', 'Torque limit (mN·m)')}
      {field('friction', 'Friction')}
      {motor ? field('loadMNm', 'Shaft load (mN·m)') : <>
        {field('payloadG', 'Tip payload (g)')}
        <div className="physics-options">
          <label><input type="checkbox" checked={settings.gravity} onChange={(e) => change({ gravity: e.target.checked })} />Gravity</label>
          {def.model3D.servoRig && <label title="Place a fixed block above the open tip to test contact">
            <input type="checkbox" checked={settings.testStop} onChange={(e) => change({ testStop: e.target.checked })} />Test stop
          </label>}
        </div>
        <label className="string-toggle"><input type="checkbox" checked={settings.stringEnabled}
          onChange={(e) => change({ stringEnabled: e.target.checked })} />Attach string to tip</label>
        {settings.stringEnabled && <>
          {field('stringLengthMm', 'Length (mm)')}
          {string && <div className="string-reading">
            <span>Tension <b>{string.tensionN.toFixed(2)} N</b></span>
            <span>Slack <b>{string.slackMm.toFixed(1)} mm</b></span>
          </div>}
        </>}
      </>}
      <details><summary>Model limits</summary>
        {motor ? 'Shaft inertia and bearing friction are estimates. Load opposes rotation. The electrical resistance stays fixed.'
          : 'Torque is limited per joint. Mass and contact boxes are estimates. The string pulls from the bench below the resting tip and goes slack when loose. Load does not change electrical current.'}
      </details>
    </>}
  </section>;
}
