import { useState } from 'react';
import {
  BookOpen,
  CheckSquare,
  Download,
  FileCode2,
  GitBranch,
  Layers,
  LayoutDashboard,
  Menu,
  ShieldCheck,
  Table2,
  X,
} from 'lucide-react';
import {
  COST_ITEMS,
  DELIVERABLE_DOCS,
  PINNED_UPSTREAM,
  ROADMAP_STAGES,
  SECURITY_CONTROLS,
  STAGE_GATES,
} from './data/stage0Data';
import { ArchitectureView } from './components/ArchitectureView';
import { ReuseMatrixView } from './components/ReuseMatrixView';
import { ContractsView } from './components/ContractsView';
import { DocsViewer } from './components/DocsViewer';
import { SetupChecklistView } from './components/SetupChecklistView';

type TabId =
  | 'overview'
  | 'architecture'
  | 'reuse'
  | 'contracts'
  | 'security-cost'
  | 'roadmap'
  | 'docs'
  | 'setup';

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'architecture', label: 'Architecture', icon: Layers },
  { id: 'reuse', label: 'Reuse Matrix', icon: Table2 },
  { id: 'contracts', label: 'Contracts', icon: FileCode2 },
  { id: 'security-cost', label: 'Security & Cost', icon: ShieldCheck },
  { id: 'roadmap', label: 'Roadmap', icon: GitBranch },
  { id: 'docs', label: 'Deliverables', icon: BookOpen },
  { id: 'setup', label: 'Setup Runbook', icon: CheckSquare },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];

  const downloadStageReport = () => {
    const report = DELIVERABLE_DOCS.find((d) => d.id === 'report');
    if (!report) return;
    const blob = new Blob([report.content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'STAGE_0_REPORT.md';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const renderSidebarNav = () => (
    <nav className="space-y-1 px-3 py-4" aria-label="Stage 0 navigation">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setActiveTab(item.id);
              setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              active
                ? 'bg-slate-900 text-white font-medium'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-60 md:flex-col md:fixed md:inset-y-0 border-r border-slate-200 bg-white">
        <div className="flex h-16 items-center px-5 border-b border-slate-200">
          <span className="text-base font-semibold tracking-tight text-slate-900 whitespace-nowrap">
            AI Workspace
          </span>
        </div>
        <div className="flex-1 overflow-y-auto">{renderSidebarNav()}</div>
        <div className="border-t border-slate-200 px-5 py-4 text-xs text-slate-500 space-y-1">
          <div className="font-medium text-slate-700">Stage 0 Stop Gate</div>
          <div className="font-mono tabular-nums">
            {PINNED_UPSTREAM.release} · {PINNED_UPSTREAM.commitShort}
          </div>
          <div>Apache-2.0 · Zero Stage 1 edits</div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-64 max-w-[82vw] bg-white border-r border-slate-200 flex flex-col">
            <div className="flex h-16 items-center justify-between px-5 border-b border-slate-200">
              <span className="text-base font-semibold tracking-tight text-slate-900">AI Workspace</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-slate-600 hover:text-slate-900 cursor-pointer"
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{renderSidebarNav()}</div>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 md:pl-60 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 whitespace-nowrap shrink-0 hidden sm:inline">Stage 0</span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 truncate">{currentNav.label}</h1>
            </div>
          </div>

          <button
            type="button"
            onClick={downloadStageReport}
            className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download Report</span>
          </button>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 sm:px-8 py-8">
          {activeTab === 'overview' && (
            <div className="space-y-8">
              {/* Hero Summary */}
              <section className="rounded-lg border border-slate-200 bg-white p-6 sm:p-8">
                <div className="text-xs font-medium text-slate-500">
                  Foundation Blueprint · Inspected {PINNED_UPSTREAM.inspectedDate} · Stop After Stage 0
                </div>
                <h2 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 max-w-3xl [text-wrap:balance]">
                  Self-hosted AI workspace foundation pinned to Libre WebUI v0.47.0
                </h2>
                <p className="mt-3 text-sm sm:text-[15px] text-slate-600 leading-relaxed max-w-3xl">
                  This workspace preserves Libre WebUI&apos;s mature chat UI, RBAC, RAG, artifact panels, MCP SDK, and
                  sandboxed Work runtime under Apache 2.0. No Stage 1 provider changes, UI redesigns, or extra
                  dependencies have been applied.
                </p>

                <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-6 border-t border-slate-100 pt-6">
                  <div>
                    <div className="text-xs text-slate-500">Upstream Release</div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {PINNED_UPSTREAM.release}
                    </div>
                    <div className="mt-0.5 font-mono text-xs text-slate-500">{PINNED_UPSTREAM.commitShort}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">License</div>
                    <div className="mt-1 text-lg font-semibold text-slate-900">{PINNED_UPSTREAM.license}</div>
                    <div className="mt-0.5 text-xs text-slate-500">No CLA · Zero telemetry</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Bundled Surface</div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {PINNED_UPSTREAM.pluginsCount} / {PINNED_UPSTREAM.routesCount} / {PINNED_UPSTREAM.pagesCount}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">Plugins / API routes / Page entries</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Stage 0 Spend</div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">₹0</div>
                    <div className="mt-0.5 text-xs text-slate-500">0 LLM API calls executed</div>
                  </div>
                </div>
              </section>

              {/* Gate Status */}
              <section className="grid gap-4 md:grid-cols-3 items-stretch">
                {STAGE_GATES.map((gate) => (
                  <div key={gate.id} className="rounded-lg border border-slate-200 bg-white p-5 flex flex-col">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-sm font-semibold text-slate-900">{gate.id}</span>
                      <span
                        className={`text-xs font-semibold ${
                          gate.status === 'PASS' ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {gate.status}
                      </span>
                    </div>
                    <h3 className="mt-2 text-sm font-semibold text-slate-900">{gate.title}</h3>
                    <p className="mt-1.5 text-xs text-slate-600 leading-relaxed flex-1">{gate.summary}</p>
                    <div className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
                      {gate.evidence}
                    </div>
                  </div>
                ))}
              </section>

              {/* Key Verified Discoveries */}
              <section className="rounded-lg border border-slate-200 bg-white p-6">
                <h3 className="text-base font-semibold text-slate-900">Key Findings from Live Repository Inspection</h3>
                <div className="mt-4 divide-y divide-slate-100 text-sm">
                  <div className="py-3 grid gap-1 sm:grid-cols-[220px_1fr]">
                    <span className="font-medium text-slate-900">Gemini already bundled</span>
                    <span className="text-slate-600">
                      Libre WebUI v0.47.0 includes <span className="font-mono text-xs text-slate-800">plugins/gemini.json</span>{' '}
                      with native <span className="font-mono text-xs text-slate-800">generateContent</span> and{' '}
                      <span className="font-mono text-xs text-slate-800">gemini-decision-1</span> capability support.
                    </span>
                  </div>
                  <div className="py-3 grid gap-1 sm:grid-cols-[220px_1fr]">
                    <span className="font-medium text-slate-900">NVIDIA plugin gap</span>
                    <span className="text-slate-600">
                      No <span className="font-mono text-xs text-slate-800">nvidia.json</span> ships in v0.47.0. Adding
                      an OpenAI-compatible NVIDIA NIM manifest is the clean Stage 1 entry point.
                    </span>
                  </div>
                  <div className="py-3 grid gap-1 sm:grid-cols-[220px_1fr]">
                    <span className="font-medium text-slate-900">Mioai license missing</span>
                    <span className="text-slate-600">
                      <span className="font-mono text-xs text-slate-800">Sasivan/Mioai</span> has no LICENSE file
                      (HTTP 404). Reuse routing and key-rotation concepts only — zero verbatim source code copied.
                    </span>
                  </div>
                  <div className="py-3 grid gap-1 sm:grid-cols-[220px_1fr]">
                    <span className="font-medium text-slate-900">MCP SDK already present</span>
                    <span className="text-slate-600">
                      Both <span className="font-mono text-xs text-slate-800">@modelcontextprotocol/sdk</span> and{' '}
                      <span className="font-mono text-xs text-slate-800">@modelcontextprotocol/client</span> are already
                      installed in Libre WebUI&apos;s backend workspace.
                    </span>
                  </div>
                  <div className="py-3 grid gap-1 sm:grid-cols-[220px_1fr]">
                    <span className="font-medium text-slate-900">Docker socket risk noted</span>
                    <span className="text-slate-600">
                      Upstream <span className="font-mono text-xs text-slate-800">docker-compose.socket-proxy.yml</span>{' '}
                      confirms filtered socket access remains root-equivalent host control; keep disabled by default.
                    </span>
                  </div>
                </div>
                <div className="mt-5 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab('setup')}
                    className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    Open S0C Setup Runbook
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('reuse')}
                    className="rounded-md border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    Inspect Reuse Matrix
                  </button>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'architecture' && <ArchitectureView />}
          {activeTab === 'reuse' && <ReuseMatrixView />}
          {activeTab === 'contracts' && <ContractsView />}

          {activeTab === 'security-cost' && (
            <div className="space-y-8">
              <section>
                <h2 className="text-lg font-semibold text-slate-900">Security Threat Matrix</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Baseline security boundaries inherited from Libre WebUI v0.47.0 and required Stage 0+ controls.
                </p>
                <div className="mt-4 rounded-lg border border-slate-200 bg-white overflow-x-auto">
                  <table className="w-full min-w-[700px] text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <tr>
                        <th className="px-4 py-3">Threat</th>
                        <th className="px-4 py-3">Control & Mitigation</th>
                        <th className="px-4 py-3">Stage 0 Verification</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {SECURITY_CONTROLS.map((row) => (
                        <tr key={row.threat} className="align-top">
                          <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">{row.threat}</td>
                          <td className="px-4 py-3 text-slate-600">{row.protection}</td>
                          <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">{row.stage0Status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section>
                <h2 className="text-lg font-semibold text-slate-900">₹0-First Cost Model</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Zero paid software licenses or mandatory cloud SaaS tiers. Cloud hosting is not assumed free.
                </p>
                <div className="mt-4 rounded-lg border border-slate-200 bg-white overflow-x-auto">
                  <table className="w-full min-w-[700px] text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <tr>
                        <th className="px-4 py-3">Component</th>
                        <th className="px-4 py-3">License / Basis</th>
                        <th className="px-4 py-3 text-right">Software Cost</th>
                        <th className="px-4 py-3">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {COST_ITEMS.map((item) => (
                        <tr key={item.item} className="align-top">
                          <td className="px-4 py-3 font-medium text-slate-900">{item.item}</td>
                          <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{item.license}</td>
                          <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {item.monthlySoftwareCost}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600">{item.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'roadmap' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Staged Execution Roadmap</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Work stops at Stage 0 awaiting independent review and explicit approval before starting Stage 1.
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                {ROADMAP_STAGES.map((s) => (
                  <div key={s.stage} className="p-5 grid gap-2 sm:grid-cols-[120px_1fr_160px] sm:items-start">
                    <div className="font-mono text-sm font-semibold text-slate-900">{s.stage}</div>
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{s.title}</div>
                      <p className="mt-1 text-xs text-slate-600 leading-relaxed">{s.summary}</p>
                    </div>
                    <div
                      className={`text-xs font-medium sm:text-right whitespace-nowrap ${
                        s.stage === 'Stage 0' ? 'text-blue-800 font-semibold' : 'text-slate-500'
                      }`}
                    >
                      {s.state}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'docs' && <DocsViewer />}
          {activeTab === 'setup' && <SetupChecklistView />}
        </main>
      </div>
    </div>
  );
}
