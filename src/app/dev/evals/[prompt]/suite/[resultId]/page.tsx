import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getPromptInfo } from '@/lib/evals/prompts'
import { getSuiteResult } from '@/lib/evals/store'
import { isLegacyResult, samplePassed, summarize } from '@/lib/evals/suite'
import type { ListScore, SampleResult } from '@/lib/evals/types'
import { Check, Rate } from '../../../_components/Rate'

export const dynamic = 'force-dynamic'

const status = (s: ListScore | undefined) => (s?.pass ? 'pass' : 'fail')

/** The step checks a result was scored with: the current pair, or the old word-for-word comparison. */
function stepChecks(legacy: boolean) {
  return legacy
    ? [{ title: 'Complete', label: 'Instruction completeness', score: (x: SampleResult) => x.completeness }]
    : [
        { title: 'Faithful', label: 'Nothing invented', score: (x: SampleResult) => x.faithfulness },
        { title: 'Coverage', label: 'Required steps', score: (x: SampleResult) => x.coverage },
      ]
}

function Diff({ title, score }: { title: string; score: ListScore | undefined }) {
  if (!score || score.pass || (!score.missing.length && !score.extra.length)) return null
  return (
    <div>
      <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</h4>
      {score.missing.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {score.missing.map((m, i) => <li key={i} className="rounded bg-red-50 px-2 py-0.5 text-red-900">− {m}</li>)}
        </ul>
      )}
      {score.extra.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {score.extra.map((m, i) => <li key={i} className="rounded bg-sky-50 px-2 py-0.5 text-sky-900">+ {m}</li>)}
        </ul>
      )}
    </div>
  )
}

function SampleDetails({ sample, prompt, legacy }: { sample: SampleResult; prompt: string; legacy: boolean }) {
  const failed = !samplePassed(sample)
  return (
    <details className="group border-b border-gray-100 last:border-0" open={false}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm hover:bg-gray-50">
        <span className="min-w-0 flex-1">
          <span className="font-medium">{sample.label}</span>
          {sample.attempt > 1 && <span className="text-xs text-gray-500"> · run {sample.attempt}</span>}
          {sample.error && <span className="ml-2 text-xs text-red-700">{sample.error}</span>}
          {sample.stopReason && sample.stopReason !== 'end_turn' && (
            <span className="ml-2 rounded bg-amber-100 px-1.5 text-xs text-amber-800">stop: {sample.stopReason}</span>
          )}
        </span>
        <span className="flex gap-5 text-center">
          <span className="w-16"><Check status={status(sample.ingredients)} /></span>
          {stepChecks(legacy).map((c) => (
            <span key={c.title} className="w-16"><Check status={status(c.score(sample))} /></span>
          ))}
          <span className="w-16"><Check status={sample.division.status} /></span>
        </span>
      </summary>
      <div className="space-y-3 bg-gray-50 px-3 py-3 text-sm">
        <div className="flex flex-wrap gap-x-4 text-xs text-gray-500">
          <Link href={`/dev/evals/${prompt}/${sample.caseId}`} className="text-emerald-700 hover:underline">Open input</Link>
          {sample.url && <a href={sample.url} target="_blank" rel="noreferrer" className="hover:underline">{sample.url}</a>}
          <span>{sample.usage.input_tokens} in / {sample.usage.output_tokens} out · {(sample.durationMs / 1000).toFixed(1)}s</span>
        </div>
        <Diff title="Ingredients" score={sample.ingredients} />
        {legacy ? (
          <Diff title="Instructions" score={sample.completeness} />
        ) : (
          <>
            <Diff title="Invented: not in the source text" score={sample.faithfulness} />
            <Diff title="Required steps not in the output" score={sample.coverage} />
          </>
        )}
        {sample.division.status !== 'skipped' && (
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
              Step division {sample.division.servedBy && <span className="font-mono font-normal normal-case">({sample.division.servedBy})</span>}
            </h4>
            <p className="mt-1">{sample.division.reasoning ?? sample.division.error}</p>
          </div>
        )}
        {sample.output && (
          <details>
            <summary className="cursor-pointer text-xs text-gray-600">Model output</summary>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
              <ol className="list-inside list-disc space-y-0.5">{sample.output.rawIngredients.map((l, i) => <li key={i}>{l}</li>)}</ol>
              <ol className="list-inside list-decimal space-y-1">{sample.output.rawSteps.map((l, i) => <li key={i}>{l}</li>)}</ol>
            </div>
          </details>
        )}
        {!sample.output && sample.rawText && (
          <pre className="whitespace-pre-wrap break-words font-mono text-xs">{sample.rawText}</pre>
        )}
        {!failed && <p className="text-xs text-emerald-700">All checks passed.</p>}
      </div>
    </details>
  )
}

export default async function SuiteResultPage({ params }: { params: Promise<{ prompt: string; resultId: string }> }) {
  const { prompt, resultId } = await params
  const info = getPromptInfo(prompt)
  if (info?.id !== 'extract-recipe') notFound()
  const result = await getSuiteResult(info.id, resultId).catch(() => null)
  if (!result) notFound()
  const s = summarize(result)
  const legacy = isLegacyResult(result)
  const sorted = [...result.samples].sort(
    (a, b) => Number(samplePassed(a)) - Number(samplePassed(b)) || a.label.localeCompare(b.label)
  )

  return (
    <div>
      <Link href={`/dev/evals/${info.id}/suite`} className="text-sm text-gray-500 hover:text-gray-900">← Eval suite</Link>
      <header className="mb-4 mt-2">
        <h1 className="text-xl font-semibold">
          Eval run · {new Date(result.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
        </h1>
        <p className="text-sm text-gray-600">
          Model <span className="font-mono">{result.model}</span> · judge <span className="font-mono">{result.judgeModel}</span>
          {result.runsPerSample > 1 && ` · ${result.runsPerSample} runs per sample`}
        </p>
      </header>

      {legacy && (
        <p className="mb-3 rounded-md bg-gray-100 px-3 py-2 text-xs text-gray-600">
          Scored with the earlier check that compared all steps word for word with the expected steps.
        </p>
      )}
      <dl className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          ['All checks', s.allPassed],
          ['Ingredients', s.ingredients],
          ...(legacy
            ? [['Instruction completeness', s.completeness]]
            : [['Nothing invented', s.faithfulness], ['Required steps', s.coverage]]),
          ['Step division (judged)', s.division],
        ].map(([label, rate]) => (
          <div key={label as string} className="rounded-lg border border-gray-200 bg-white p-3">
            <dt className="text-xs text-gray-500">{label as string}</dt>
            <dd className="mt-1 text-lg"><Rate {...(rate as { passed: number; of: number })} /></dd>
          </div>
        ))}
      </dl>

      <div className="rounded-lg border border-gray-200 bg-white">
        <div className="flex gap-x-4 border-b border-gray-100 px-3 py-2 text-xs text-gray-500">
          <span className="flex-1">Sample (failures first; click for details)</span>
          <span className="flex gap-5 text-center">
            <span className="w-16">Ingredients</span>
            {stepChecks(legacy).map((c) => <span key={c.title} className="w-16">{c.title}</span>)}
            <span className="w-16">Division</span>
          </span>
        </div>
        {sorted.map((sample) => (
          <SampleDetails key={`${sample.caseId}-${sample.attempt}`} sample={sample} prompt={info.id} legacy={legacy} />
        ))}
      </div>
      <p className="mt-2 text-xs text-gray-500">
        Division “–”: not judged because the step content failed {legacy ? 'completeness' : '(something invented or a required step missing)'}.
      </p>
    </div>
  )
}
