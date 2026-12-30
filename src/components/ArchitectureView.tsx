import { useState } from 'react';
import { ARCHITECTURE_BOUNDARIES } from '../data/stage0Data';

export function ArchitectureView() {
  const [selectedId, setSelectedId] = useState<string>('A');
  const active = ARCHITECTURE_BOUNDARIES.find((b) => b.id === selectedId) ?? ARCHITECTURE_BOUNDARIES[0];

  return (
    <div className="space-y-8">
      <section>
        <h2 className="text-lg font-semibold text-slate-900">Five-Boundary Target Architecture</h2>
        <p className="mt-1 text-sm text-slate-600 max-w-3xl">
          Libre WebUI v0.47.0 serves as the immutable application core. Provider rotation, NVIDIA NIM,
          capability routing, and optional future Canvas upgrades plug in strictly at documented boundaries.
        </p>

        <div className="mt-5 rounded-lg border border-slate-200 bg-white p-5 overflow-x-auto">
          <svg
            viewBox="0 0 920 278"
            className="w-full min-w-[680px] h-auto"
            role="img"
            aria-label="Five-boundary architecture diagram connecting Libre WebUI frontend, provider adapters, model intelligence, workspace tools, and local SQLite infrastructure"
          >
            <defs>
              <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748B" />
              </marker>
            </defs>

            {/* Layer A */}
            <rect
              x="16" y="14" width="888" height="46" rx="6"
              fill={selectedId === 'A' ? '#EFF6FF' : '#F8FAFC'}
              stroke={selectedId === 'A' ? '#1E3A8A' : '#CBD5E1'}
              strokeWidth={selectedId === 'A' ? 1.5 : 1}
              className="cursor-pointer"
              onClick={() => setSelectedId('A')}
            />
            <text x="34" y="42" fontSize="13" fontWeight="600" fill="#0F172A">A. Application Foundation</text>
            <text x="275" y="42" fontSize="12" fill="#475569">Libre WebUI Frontend · Sidebar · Chat · Artifacts · Settings · RBAC UI</text>
            <text x="886" y="42" fontSize="11" fill="#1E3A8A" textAnchor="end" fontWeight="500">Preserved</text>

            <line x1="460" y1="60" x2="460" y2="78" stroke="#64748B" strokeWidth="1.2" markerEnd="url(#arrow)" />

            {/* Layer B & C side by side */}
            <rect
              x="16" y="80" width="432" height="58" rx="6"
              fill={selectedId === 'B' ? '#EFF6FF' : '#F8FAFC'}
              stroke={selectedId === 'B' ? '#1E3A8A' : '#CBD5E1'}
              strokeWidth={selectedId === 'B' ? 1.5 : 1}
              className="cursor-pointer"
              onClick={() => setSelectedId('B')}
            />
            <text x="34" y="105" fontSize="13" fontWeight="600" fill="#0F172A">B. Provider Integration</text>
            <text x="34" y="124" fontSize="11.5" fill="#475569">Gemini (existing) · NVIDIA NIM (Stage 1) · Key Rotation (Stage 2)</text>

            <rect
              x="472" y="80" width="432" height="58" rx="6"
              fill={selectedId === 'C' ? '#EFF6FF' : '#F8FAFC'}
              stroke={selectedId === 'C' ? '#1E3A8A' : '#CBD5E1'}
              strokeWidth={selectedId === 'C' ? 1.5 : 1}
              className="cursor-pointer"
              onClick={() => setSelectedId('C')}
            />
            <text x="490" y="105" fontSize="13" fontWeight="600" fill="#0F172A">C. Model Intelligence</text>
            <text x="490" y="124" fontSize="11.5" fill="#475569">Capability Registry · Decision Routing · Evaluations (Stage 3)</text>

            <line x1="448" y1="109" x2="472" y2="109" stroke="#64748B" strokeWidth="1.2" markerEnd="url(#arrow)" />
            <line x1="232" y1="138" x2="232" y2="156" stroke="#64748B" strokeWidth="1.2" markerEnd="url(#arrow)" />
            <line x1="688" y1="138" x2="688" y2="156" stroke="#64748B" strokeWidth="1.2" markerEnd="url(#arrow)" />

            {/* Layer D */}
            <rect
              x="16" y="158" width="888" height="48" rx="6"
              fill={selectedId === 'D' ? '#EFF6FF' : '#F8FAFC'}
              stroke={selectedId === 'D' ? '#1E3A8A' : '#CBD5E1'}
              strokeWidth={selectedId === 'D' ? 1.5 : 1}
              className="cursor-pointer"
              onClick={() => setSelectedId('D')}
            />
            <text x="34" y="187" fontSize="13" fontWeight="600" fill="#0F172A">D. Workspace & Tools</text>
            <text x="275" y="187" fontSize="12" fill="#475569">Hybrid RAG (BM25 + Vector) · MCP SDK · Strands Agents · Work Terminal/noVNC</text>
            <text x="886" y="187" fontSize="11" fill="#475569" textAnchor="end">Monaco: Stage 4</text>

            <line x1="460" y1="206" x2="460" y2="222" stroke="#64748B" strokeWidth="1.2" markerEnd="url(#arrow)" />

            {/* Layer E */}
            <rect
              x="16" y="224" width="888" height="44" rx="6"
              fill={selectedId === 'E' ? '#EFF6FF' : '#F8FAFC'}
              stroke={selectedId === 'E' ? '#1E3A8A' : '#CBD5E1'}
              strokeWidth={selectedId === 'E' ? 1.5 : 1}
              className="cursor-pointer"
              onClick={() => setSelectedId('E')}
            />
            <text x="34" y="251" fontSize="13" fontWeight="600" fill="#0F172A">E. Infrastructure & Security</text>
            <text x="275" y="251" fontSize="12" fill="#475569">SQLite (default) · AES-256-GCM · HttpOnly JWT · Optional PG/Redis/S3 · No default Docker socket</text>
          </svg>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {ARCHITECTURE_BOUNDARIES.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setSelectedId(b.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedId === b.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {b.id}. {b.title}
            </button>
          ))}
        </div>

        <div className="mt-4 rounded-lg border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="text-base font-semibold text-slate-900">
              {active.id}. {active.title}
            </h3>
            <span className="text-xs font-medium text-slate-500">{active.ownership}</span>
          </div>
          <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {active.items.map((item) => (
              <li key={item} className="text-sm text-slate-700 leading-relaxed border-b border-slate-100 pb-2">
                {item}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-6">
        <h3 className="text-base font-semibold text-slate-900">Upstream Integration & Merge Strategy</h3>
        <div className="mt-4 grid gap-6 md:grid-cols-3 text-sm">
          <div>
            <div className="font-semibold text-slate-900">Remotes</div>
            <p className="mt-1 text-slate-600 leading-relaxed">
              <span className="font-mono text-xs text-slate-800">upstream</span> tracks read-only{' '}
              <span className="font-mono text-xs text-slate-800">libre-webui/libre-webui</span>.{' '}
              <span className="font-mono text-xs text-slate-800">origin</span> points to the new workspace repository.
            </p>
          </div>
          <div>
            <div className="font-semibold text-slate-900">Branches</div>
            <p className="mt-1 text-slate-600 leading-relaxed">
              <span className="font-mono text-xs text-slate-800">main</span> stays pinned to release tags (currently{' '}
              <span className="font-mono text-xs text-slate-800">v0.47.0</span>). Active work runs on{' '}
              <span className="font-mono text-xs text-slate-800">dev</span> and short-lived stage branches.
            </p>
          </div>
          <div>
            <div className="font-semibold text-slate-900">Patch Isolation</div>
            <p className="mt-1 text-slate-600 leading-relaxed">
              New provider manifests live in <span className="font-mono text-xs text-slate-800">plugins/</span>; future
              key rotation lives in <span className="font-mono text-xs text-slate-800">backend/src/services/gateway/</span>.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
