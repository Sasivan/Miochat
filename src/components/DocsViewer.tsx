import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { DELIVERABLE_DOCS } from '../data/stage0Data';

export function DocsViewer() {
  const [selectedId, setSelectedId] = useState(DELIVERABLE_DOCS[0].id);
  const [copied, setCopied] = useState(false);

  const doc = DELIVERABLE_DOCS.find((d) => d.id === selectedId) ?? DELIVERABLE_DOCS[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(doc.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([doc.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = doc.path.split('/').pop() ?? `${doc.id}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Stage 0 Deliverable Files</h2>
        <p className="mt-1 text-sm text-slate-600">
          Direct contents of all required Markdown specifications, attribution records, and the verbatim Apache 2.0 license stored in this repository.
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[260px_1fr] items-start">
        <div className="rounded-lg border border-slate-200 bg-white p-2">
          {['Architecture', 'Stage Records', 'Setup & Legal'].map((group) => (
            <div key={group} className="mb-3 last:mb-0">
              <div className="px-3 py-1.5 text-xs font-semibold text-slate-500">{group}</div>
              <div className="space-y-0.5">
                {DELIVERABLE_DOCS.filter((d) => d.group === group).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(item.id);
                      setCopied(false);
                    }}
                    className={`w-full rounded-md px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                      selectedId === item.id
                        ? 'bg-slate-900 text-white font-medium'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div className="truncate">{item.title}</div>
                    <div
                      className={`mt-0.5 truncate font-mono text-[11px] ${
                        selectedId === item.id ? 'text-slate-300' : 'text-slate-400'
                      }`}
                    >
                      {item.path}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 truncate">{doc.title}</div>
              <div className="font-mono text-xs text-slate-500 truncate">{doc.path}</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </button>
            </div>
          </div>
          <pre className="max-h-[620px] overflow-auto p-5 font-mono text-xs leading-6 text-slate-800 whitespace-pre-wrap break-words bg-white">
            {doc.content}
          </pre>
        </div>
      </div>
    </div>
  );
}
