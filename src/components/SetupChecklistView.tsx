import { useEffect, useState } from 'react';
import { Check, Copy, RotateCcw } from 'lucide-react';
import { PINNED_UPSTREAM, SETUP_CHECKLIST } from '../data/stage0Data';

const STORAGE_KEY = 'ai-workspace-s0c-checklist-v1';

const INIT_SCRIPT = `mkdir ai-workspace && cd ai-workspace
git clone https://github.com/libre-webui/libre-webui.git .
git remote rename origin upstream
git checkout -b main ${PINNED_UPSTREAM.commitFull}
git checkout -b dev
npm ci
cp backend/.env.example backend/.env
# Generate a 64-byte JWT_SECRET before starting:
openssl rand -hex 64
npm run dev`;

export function SetupChecklistView() {
  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const item of SETUP_CHECKLIST) {
      initial[item.id] = item.verifiedInContainer;
    }
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return { ...initial, ...JSON.parse(saved) };
      }
    } catch {
      return initial;
    }
    return initial;
  });

  const [copied, setCopied] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(checked));
    } catch {
      // Ignore storage errors in restricted browsing modes
    }
  }, [checked]);

  const completedCount = SETUP_CHECKLIST.filter((i) => checked[i.id]).length;

  const toggle = (id: string) => {
    setChecked((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const resetToContainerVerified = () => {
    const next: Record<string, boolean> = {};
    for (const item of SETUP_CHECKLIST) {
      next[item.id] = item.verifiedInContainer;
    }
    setChecked(next);
  };

  const copyScript = async () => {
    try {
      await navigator.clipboard.writeText(INIT_SCRIPT);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Repository Initialization Runbook (S0C)</h2>
        <p className="mt-1 text-sm text-slate-600 max-w-3xl">
          This single-SPA preview environment cannot run Libre WebUI&apos;s separate Express + SQLite + Docker stack directly.
          Execute these pinned commands on your local workstation or Docker host to promote S0C from Partial to Pass.
        </p>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div className="text-sm font-semibold text-slate-900">Pinned Bootstrap Commands</div>
          <button
            type="button"
            onClick={copyScript}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy Commands'}
          </button>
        </div>
        <pre className="overflow-x-auto bg-slate-950 p-5 font-mono text-xs leading-6 text-slate-100">
          <code>{INIT_SCRIPT}</code>
        </pre>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <div className="text-sm font-semibold text-slate-900">Host Verification Checklist</div>
            <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
              {completedCount} of {SETUP_CHECKLIST.length} checks completed · Saved locally in your browser
            </div>
          </div>
          <button
            type="button"
            onClick={resetToContainerVerified}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
        <ul className="divide-y divide-slate-100">
          {SETUP_CHECKLIST.map((item) => {
            const isChecked = Boolean(checked[item.id]);
            return (
              <li key={item.id}>
                <label className="flex items-start gap-3 px-5 py-3.5 cursor-pointer hover:bg-slate-50/70">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggle(item.id)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-900"
                  />
                  <div className="flex-1 min-w-0">
                    <div className={`text-sm ${isChecked ? 'text-slate-500 line-through' : 'text-slate-800'}`}>
                      {item.label}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {item.verifiedInContainer ? 'Verified in this workspace' : 'Pending local / Docker host execution'}
                    </div>
                  </div>
                </label>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
