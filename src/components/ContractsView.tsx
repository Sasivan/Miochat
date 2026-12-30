import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { CONTRACT_SPECS } from '../data/stage0Data';

export function ContractsView() {
  const [selectedId, setSelectedId] = useState(CONTRACT_SPECS[0].id);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const spec = CONTRACT_SPECS.find((s) => s.id === selectedId) ?? CONTRACT_SPECS[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(spec.code);
      setCopiedId(spec.id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setCopiedId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Internal Contracts & Upstream Schemas</h2>
        <p className="mt-1 text-sm text-slate-600 max-w-3xl">
          Target TypeScript and JSON boundaries extending Libre WebUI v0.47.0 without breaking existing
          <span className="font-mono text-xs text-slate-800"> /api/*</span> or{' '}
          <span className="font-mono text-xs text-slate-800">/v1/*</span> endpoints.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {CONTRACT_SPECS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSelectedId(item.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              selectedId === item.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div>
            <div className="text-sm font-semibold text-slate-900">{spec.label}</div>
            <div className="text-xs text-slate-500 font-mono">{spec.source}</div>
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            {copiedId === spec.id ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-700" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Contract
              </>
            )}
          </button>
        </div>
        <pre className="overflow-x-auto bg-slate-950 p-5 font-mono text-xs leading-6 text-slate-100">
          <code>{spec.code}</code>
        </pre>
      </div>
    </div>
  );
}
