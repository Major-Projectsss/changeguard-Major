import React, { useState } from 'react';
import { FileCode, Plus, Minus, Database, ShieldAlert, Cpu, Package } from 'lucide-react';
import { DiffFile } from '../../types/change';
import { cn } from '../../utils/cn';

interface DiffViewerProps {
  diffs?: DiffFile[];
  commitHash?: string;
  environment?: string;
  dependencyChain?: string[];
  affectedServices?: string[];
  identifiedRisks?: string[];
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  diffs = [],
  commitHash,
  environment,
  dependencyChain = [],
  affectedServices = [],
  identifiedRisks = [],
}) => {
  const [activeTab, setActiveTab] = useState<'files' | 'dependencies' | 'infrastructure' | 'database' | 'security'>('files');
  const dbDiffs = diffs.filter(
    f => f.filename.toLowerCase().endsWith('.sql') || f.filename.toLowerCase().includes('migration')
  );
  const infraDiffs = diffs.filter(
    f =>
      f.filename.toLowerCase().endsWith('.yaml') ||
      f.filename.toLowerCase().endsWith('.yml') ||
      f.filename.toLowerCase().endsWith('.tf') ||
      f.filename.toLowerCase().includes('k8s') ||
      f.filename.toLowerCase().includes('helm')
  );
  const securityFlags = diffs.flatMap(f => f.riskHighlights || []);

  return (
    <div className="bg-white border border-slate-200/80 rounded-card shadow-card overflow-hidden">
      {/* Diff Header Tabs */}
      <div className="border-b border-slate-200 bg-slate-50/70 px-4 flex items-center justify-between overflow-x-auto no-scrollbar">
        <div className="flex space-x-4 text-xs font-medium">
          <button
            onClick={() => setActiveTab('files')}
            className={cn(
              'py-3 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap',
              activeTab === 'files'
                ? 'border-brand-600 text-brand-600 font-semibold'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            )}
          >
            <FileCode size={14} />
            <span>Files Changed ({diffs.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('database')}
            className={cn(
              'py-3 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap',
              activeTab === 'database'
                ? 'border-brand-600 text-brand-600 font-semibold'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            )}
          >
            <Database size={14} className={dbDiffs.length > 0 ? 'text-orange-600' : 'text-slate-400'} />
            <span>Database ({dbDiffs.length} Migration{dbDiffs.length === 1 ? '' : 's'})</span>
          </button>
          <button
            onClick={() => setActiveTab('dependencies')}
            className={cn(
              'py-3 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap',
              activeTab === 'dependencies'
                ? 'border-brand-600 text-brand-600 font-semibold'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            )}
          >
            <Package size={14} />
            <span>Dependencies ({dependencyChain.length || affectedServices.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('infrastructure')}
            className={cn(
              'py-3 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap',
              activeTab === 'infrastructure'
                ? 'border-brand-600 text-brand-600 font-semibold'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            )}
          >
            <Cpu size={14} />
            <span>Infrastructure</span>
          </button>
          <button
            onClick={() => setActiveTab('security')}
            className={cn(
              'py-3 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap',
              activeTab === 'security'
                ? 'border-brand-600 text-brand-600 font-semibold'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            )}
          >
            <ShieldAlert size={14} />
            <span>Security Analysis</span>
          </button>
        </div>

        {commitHash && (
          <span className="text-[11px] font-mono text-slate-400 hidden sm:inline">
            Commit {commitHash}
          </span>
        )}
      </div>

      {/* Tab Contents */}
      <div className="p-4 space-y-4">
        {activeTab === 'files' && (
          <div className="space-y-4">
            {diffs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
                No file diff hunks were stored for this change record.
              </div>
            ) : (
              diffs.map((file, fIdx) => (
              <div key={fIdx} className="border border-slate-200 rounded-lg overflow-hidden font-mono text-xs">
                {/* File Header */}
                <div className="bg-slate-50 px-3.5 py-2 border-b border-slate-200 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileCode size={14} className="text-slate-500" />
                    <span className="font-semibold text-slate-800">{file.filename}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="text-emerald-700">+{file.additions}</span>
                    <span className="text-rose-700">-{file.deletions}</span>
                  </div>
                </div>

                {/* Risk Flags inside code */}
                {file.riskHighlights && file.riskHighlights.length > 0 && (
                  <div className="bg-amber-50/70 border-b border-amber-200 px-3.5 py-1.5 flex items-center gap-2 text-[11px] text-amber-900 font-sans">
                    <ShieldAlert size={12} className="text-amber-600 shrink-0" />
                    <span>ChangeGuard Flag: {file.riskHighlights.join(' • ')}</span>
                  </div>
                )}

                {/* Chunks */}
                <div className="divide-y divide-slate-100 bg-[#FAFAFA] overflow-x-auto">
                  {file.chunks.map((chunk, cIdx) => (
                    <div key={cIdx} className="py-1">
                      <div className="bg-slate-100/80 px-3.5 py-1 text-[11px] text-slate-500 select-none">
                        {chunk.header}
                      </div>
                      <div className="font-mono text-[11px] leading-relaxed">
                        {chunk.lines.map((line, lIdx) => (
                          <div
                            key={lIdx}
                            className={cn(
                              'px-3.5 py-0.5 whitespace-pre',
                              line.type === 'add'
                                ? 'bg-emerald-50 text-emerald-900 font-medium'
                                : line.type === 'delete'
                                  ? 'bg-rose-50 text-rose-900'
                                  : 'text-slate-600'
                            )}
                          >
                            {line.text}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'database' && (
          dbDiffs.length > 0 ? (
            <div className="space-y-3">
              {dbDiffs.map((file, idx) => (
                <div key={idx} className="border border-orange-200 bg-orange-50/20 rounded-lg p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Database size={16} className="text-orange-600" />
                      <h4 className="text-xs font-bold text-slate-900 font-mono">{file.filename}</h4>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500">
                      +{file.additions} / -{file.deletions}
                    </span>
                  </div>
                  {file.riskHighlights && file.riskHighlights.length > 0 && (
                    <p className="text-xs text-amber-900">{file.riskHighlights.join(' • ')}</p>
                  )}
                  <div className="bg-slate-900 text-slate-100 p-3 rounded font-mono text-xs overflow-x-auto leading-relaxed">
                    {file.chunks.flatMap(c => c.lines).map((line, lIdx) => (
                      <div key={lIdx}>{line.text}</div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
              No SQL or schema migration diffs detected for this change.
            </div>
          )
        )}

        {activeTab === 'dependencies' && (
          dependencyChain.length > 0 || affectedServices.length > 0 ? (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-2">
              <p className="font-semibold text-slate-900">Impacted Service &amp; Dependency Chain</p>
              {dependencyChain.length > 0 && (
                <p className="font-mono text-slate-700">{dependencyChain.join(' → ')}</p>
              )}
              {affectedServices.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {affectedServices.map(svc => (
                    <span
                      key={svc}
                      className="px-2 py-0.5 bg-white border border-slate-200 rounded font-mono text-[11px] text-slate-700"
                    >
                      {svc}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
              No dependency impact records available for this diff.
            </div>
          )
        )}

        {activeTab === 'infrastructure' && (
          infraDiffs.length > 0 ? (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-2">
              <p className="font-semibold text-slate-900">
                Infrastructure / Manifest Files ({environment || 'Unspecified Env'})
              </p>
              <ul className="list-disc pl-4 space-y-1 font-mono text-slate-700">
                {infraDiffs.map(f => (
                  <li key={f.filename}>
                    {f.filename} (+{f.additions} / -{f.deletions})
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
              No Kubernetes/Terraform manifest diffs ingested and no live cluster topology connected for this change.
            </div>
          )
        )}

        {activeTab === 'security' && (
          securityFlags.length > 0 || identifiedRisks.length > 0 ? (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-2">
              <div className="flex items-center gap-2 text-slate-900 font-semibold">
                <ShieldAlert size={14} className="text-amber-600" />
                <span>Recorded Risk &amp; Security Findings</span>
              </div>
              <ul className="list-disc pl-4 space-y-1 text-slate-700">
                {[...securityFlags, ...identifiedRisks].map((finding, idx) => (
                  <li key={idx}>{finding}</li>
                ))}
              </ul>
              <p className="text-[11px] text-slate-500 pt-1">
                Note: External SAST scanner integration is not connected unless reported by CI webhook payloads.
              </p>
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
              No SAST scan findings attached. External security scanner is not connected for this change.
            </div>
          )
        )}
      </div>
    </div>
  );
};
