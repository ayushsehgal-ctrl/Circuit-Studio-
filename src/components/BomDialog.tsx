import { useMemo, useState } from 'react';
import { useCircuitStore } from '../store/useCircuitStore';
import { billOfMaterials, bomCsv, bomTotals, formatPrice, parsePrice, pricingFor } from '../utils/bom';
import { saveProjectExport } from '../utils/download';
import { ExportIcon } from './Icons';
import { StudioDialog } from './StudioDialog';
import './BomDialog.css';

const currencies = ['USD', 'EUR', 'GBP', 'INR', 'AUD', 'CAD', 'BRL', 'CNY', 'JPY', 'CHF', 'MXN', 'TRY', 'PKR', 'PHP', 'ZAR'];
const display = (units?: number) => units === undefined ? '' : formatPrice(units);

export default function BomDialog({ close }: { close: () => void }) {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const project = useCircuitStore((s) => s.projectName);
  const setPricing = useCircuitStore((s) => s.setBomPricing);
  const initial = useMemo(() => billOfMaterials(circuit, library), [circuit, library]);
  const [currency, setCurrency] = useState(circuit.bom?.currency ?? 'USD');
  const [draft, edit] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const rows = initial.map((row) => {
    const text = draft[row.key] ?? display(row.units);
    const n = parsePrice(text);
    return { ...row, units: n ?? undefined, invalid: n === null, text };
  });
  const invalid = rows.find((r) => r.invalid);
  const { total, unpriced } = bomTotals(rows);
  const query = search.trim().toLowerCase();
  const filtered = rows.filter((r) => !query || [r.name, r.partNumber, r.manufacturer, r.footprint, r.value, ...r.refs]
    .join(' ').toLowerCase().includes(query));

  async function exportCsv() {
    try {
      setError('');
      const name = await saveProjectExport(project, 'BOM.csv', new TextEncoder().encode(bomCsv(rows, currency)), 'text/csv;charset=utf-8');
      setSaved(name ? `Exported ${name}` : '');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  return <StudioDialog className="bom-dialog" title="Bill of materials" close={close}
    error={invalid ? `${invalid.refs[0]}: enter a unit price from 0 to 999999.9999, or leave blank.` : error}
    footer={<>
      <span className="studio-hint" role="status">{saved || 'Blank means unpriced. Changing currency relabels prices without conversion.'}</span>
      <button className="btn secondary" disabled={!rows.length || !!invalid} onClick={() => void exportCsv()}>
        <ExportIcon /> Export CSV</button>
      <button className="btn secondary" onClick={close}>Cancel</button>
      <button className="btn primary" disabled={!rows.length || !!invalid} onClick={() => {
        setPricing(pricingFor(rows, currency)); close();
      }}>Apply prices</button>
    </>}>
    <div className="bom-tools studio-line">
      <input aria-label="Filter materials" data-initial-focus type="search" placeholder="Filter by part, value or reference…"
        value={search} onChange={(e) => setSearch(e.target.value)} />
      <label>Currency <select value={currency} onChange={(e) => { setCurrency(e.target.value); setSaved(''); }}>
        {Array.from(new Set([...currencies, currency])).map((code) => <option key={code}>{code}</option>)}
      </select></label>
    </div>
    <div className="bom-scroll">
      <table>
        <thead><tr><th>Part / value</th><th>Footprint</th><th>References</th><th>Qty</th><th>Unit price</th><th>Subtotal</th></tr></thead>
        <tbody>{filtered.map((r) => <tr key={r.key}>
          <td><strong>{r.name}</strong>{r.value && <span className="bom-value">{r.value}</span>}
            {(r.manufacturer || r.partNumber) && <div className="studio-muted">{[r.manufacturer, r.partNumber].filter(Boolean).join(' · ')}</div>}
          </td>
          <td>{r.footprint || '—'}</td><td>{r.refs.join(', ')}</td><td>{r.refs.length}</td>
          <td><input type="text" inputMode="decimal" placeholder="—" aria-label={`Unit price for ${r.refs[0]}`} value={r.text}
            maxLength={14} aria-invalid={r.invalid} onChange={(e) => { edit({ ...draft, [r.key]: e.target.value }); setSaved(''); }} /></td>
          <td>{r.units === undefined ? '—' : formatPrice(r.units * r.refs.length)}</td>
        </tr>)}</tbody>
      </table>
      {!filtered.length && <p className="empty-state">{rows.length ? 'No matching materials.' : 'Place a part to start your bill of materials.'}</p>}
    </div>
    <div className="bom-totals studio-line">
      <span>Project · {circuit.instances.length} parts · {rows.length} lines</span>
      <span className={unpriced ? 'unpriced' : ''}>{unpriced ? `${unpriced} unpriced` : 'All priced'}</span>
      <strong>{unpriced ? 'Priced subtotal' : 'Total'} <output aria-live="polite">{currency} {formatPrice(total)}</output></strong>
    </div>
  </StudioDialog>;
}
