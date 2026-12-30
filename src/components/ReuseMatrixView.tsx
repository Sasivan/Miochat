import { useMemo, useState } from 'react';
import { ExternalLink, Search } from 'lucide-react';
import { REPO_EVALUATIONS, type RepoEvaluation } from '../data/stage0Data';

const DECISION_FILTERS: Array<'All' | RepoEvaluation['decision']> = [
  'All',
  'Adopt',
  'Reuse Existing',
  'Concept Only',
  'Defer',
  'Reject',
];

function decisionTextClass(decision: RepoEvaluation['decision']): string {
  switch (decision) {
    case 'Adopt':
      return 'text-emerald-700 font-semibold';
    case 'Reuse Existing':
      return 'text-sky-700 font-semibold';
    case 'Concept Only':
      return 'text-indigo-700 font-semibold';
    case 'Defer':
      return 'text-amber-700 font-semibold';
    case 'Reject':
      return 'text-rose-700 font-semibold';
  }
}

export function ReuseMatrixView() {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'All' | RepoEvaluation['decision']>('All');

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return REPO_EVALUATIONS.filter((r) => {
      if (filter !== 'All' && r.decision !== filter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.license.toLowerCase().includes(q) ||
        r.rationale.toLowerCase().includes(q) ||
        r.stack.toLowerCase().includes(q)
      );
    });
  }, [query, filter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Open-Source Reuse Matrix</h2>
          <p className="mt-1 text-sm text-slate-600">
            Live GitHub API verification performed on 2026-12-28 across 8 ecosystem repositories and Sasivan/Mioai.
          </p>
        </div>

        <label className="relative block w-full lg:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter repositories, licenses, stacks"
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-800 focus:outline-none"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {DECISION_FILTERS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setFilter(item)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filter === item ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {item}
          </button>
        ))}
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">Repository</th>
              <th className="px-4 py-3">Ref / Commit</th>
              <th className="px-4 py-3 text-right">Stars</th>
              <th className="px-4 py-3">License</th>
              <th className="px-4 py-3">Decision</th>
              <th className="px-4 py-3">Stage</th>
              <th className="px-4 py-3">Rationale</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => (
              <tr key={row.id} className="hover:bg-slate-50/70 align-top">
                <td className="px-4 py-3">
                  <a
                    href={row.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 font-medium text-slate-900 hover:text-blue-800 whitespace-nowrap"
                  >
                    {row.name}
                    <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                  </a>
                  <div className="mt-0.5 text-xs text-slate-500">{row.stack}</div>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                  <div>{row.release}</div>
                  <div className="text-slate-500">{row.commit}</div>
                </td>
                <td className="px-4 py-3 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                  {row.stars.toLocaleString()}
                </td>
                <td className="px-4 py-3">
                  <div className="text-xs font-medium text-slate-800 whitespace-nowrap">{row.license}</div>
                  <div className="mt-0.5 text-xs text-slate-500 max-w-[190px]">{row.licenseNote}</div>
                </td>
                <td className="px-4 py-3 whitespace-nowrap text-xs">
                  <span className={decisionTextClass(row.decision)}>{row.decision}</span>
                </td>
                <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{row.targetStage}</td>
                <td className="px-4 py-3 text-xs text-slate-600 leading-relaxed max-w-[290px]">
                  {row.rationale}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                  No repositories match your current filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
