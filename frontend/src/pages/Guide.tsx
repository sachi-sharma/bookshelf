/**
 * Guide - describe a situation, get an idea to use from a book on your shelf.
 */
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { errorMessage, guideApi, GuidePick, shelfApi } from '../services/api'
import Shelf from '../components/Shelf'

const primaryButton =
  'px-5 py-3 rounded bg-spine-900 text-white font-medium hover:bg-spine-700 disabled:opacity-50 disabled:cursor-not-allowed'

export default function Guide() {
  const [situation, setSituation] = useState('')
  const [asked, setAsked] = useState('')
  const [seen, setSeen] = useState<number[]>([])

  const shelf = useQuery({ queryKey: ['shelf'], queryFn: shelfApi.get })
  const guide = useMutation({
    mutationFn: ({ text, exclude }: { text: string; exclude: number[] }) => guideApi.ask(text, exclude),
  })

  const ask = (text: string, exclude: number[]) => {
    setAsked(text)
    setSeen(exclude)
    guide.mutate({ text, exclude })
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    ask(situation.trim(), [])
  }

  const answer = guide.data
  const picks = [answer?.use_now, answer?.read_next].filter((p): p is GuidePick => Boolean(p))
  const shelfIsEmpty = shelf.data?.length === 0

  return (
    <div className="max-w-2xl mx-auto px-4 py-8 sm:py-12">
      {shelfIsEmpty ? (
        <>
          <h1 className="font-serif text-3xl text-spine-900">Start with your books</h1>
          <p className="mt-3 text-stone-700">
            Add the books you've read and the ones waiting for you. Then describe what's going on, and
            get an idea from your own shelf.
          </p>
        </>
      ) : (
        <form onSubmit={submit}>
          <label htmlFor="situation" className="block font-serif text-3xl text-spine-900">
            What's going on?
          </label>
          <textarea
            id="situation"
            value={situation}
            onChange={event => setSituation(event.target.value)}
            rows={4}
            maxLength={5000}
            aria-describedby="situation-privacy"
            placeholder="I have to give a colleague hard feedback tomorrow"
            className="mt-4 w-full p-4 text-lg bg-white border border-stone-400 rounded focus:outline-none focus:ring-2 focus:ring-spine-700"
          />
          <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-3">
            <button type="submit" disabled={guide.isPending || situation.trim().length < 3} className={primaryButton}>
              {guide.isPending ? 'Looking…' : 'Find an idea'}
            </button>
            <p id="situation-privacy" className="text-sm text-stone-600">
              Sent to Claude to answer. This app doesn't save it.
            </p>
          </div>
        </form>
      )}

      <div aria-live="polite">
        {guide.isPending && (
          <p className="mt-8 text-stone-700">Looking through your shelf. This can take up to a minute.</p>
        )}
        {guide.isError && (
          <p role="alert" className="mt-8 p-4 border border-red-300 bg-red-50 text-red-900 rounded">
            {errorMessage(guide.error)}
          </p>
        )}
        {answer && !guide.isPending && (
          <div className="mt-10 space-y-6 animate-fade-in">
            {answer.message && <p className="p-4 bg-spine-100 text-spine-900 rounded">{answer.message}</p>}
            {answer.use_now && <Pick key={pickKey(answer.use_now)} pick={answer.use_now} label="Use this now" question="Did it help?" />}
            {answer.read_next && <Pick key={pickKey(answer.read_next)} pick={answer.read_next} label="Read this next" question="Good suggestion?" />}
            {picks.length > 0 && (
              <button
                type="button"
                onClick={() => ask(asked, [...seen, ...picks.map(p => p.book_id)])}
                className="py-2 text-spine-700 underline underline-offset-4 hover:text-spine-900"
              >
                Try different books
              </button>
            )}
          </div>
        )}
      </div>

      {shelf.isError && (
        <p role="alert" className="mt-10 text-red-900">{errorMessage(shelf.error)}</p>
      )}
      {shelf.data && <Shelf books={shelf.data} />}
    </div>
  )
}

const pickKey = (pick: GuidePick) => `${pick.book_id}:${pick.concept}`

function Pick({ pick, label, question }: { pick: GuidePick; label: string; question: string }) {
  const feedback = useMutation({
    mutationFn: (helped: boolean) =>
      guideApi.feedback({ book_id: pick.book_id, concept: pick.concept, helped }),
  })
  const chosen = feedback.isError ? undefined : feedback.variables

  return (
    <article className="bg-white border border-stone-300 border-l-8 border-l-spine-700 rounded p-5 sm:p-6">
      <p className="text-sm text-stone-600">{label}</p>
      <h2 className="mt-1 font-serif text-2xl text-spine-900">{pick.concept}</h2>
      <p className="mt-1 text-stone-700">
        <cite>{pick.title}</cite>{pick.author && `, ${pick.author}`}
      </p>
      <p className="mt-1 text-sm text-stone-600">
        {pick.chapter
          ? `${pick.chapter.number ? `Chapter ${pick.chapter.number}: ` : ''}${pick.chapter.title}`
          : "Chapter not confirmed. This comes from Claude's general knowledge of the book."}
      </p>

      <p className="mt-4">{pick.why_it_fits}</p>
      <h3 className="mt-4 font-semibold">Try this</h3>
      <p className="mt-1">{pick.try_this}</p>
      <h3 className="mt-4 font-semibold">Where it may not fit</h3>
      <p className="mt-1">{pick.may_not_fit}</p>

      <div className="mt-5 pt-4 border-t border-stone-200 flex flex-wrap items-center gap-2">
        <span className="mr-1">{question}</span>
        {[{ value: true, text: 'Yes' }, { value: false, text: 'No' }].map(option => (
          <button
            key={option.text}
            type="button"
            aria-pressed={chosen === option.value}
            disabled={feedback.isPending}
            onClick={() => feedback.mutate(option.value)}
            className={`px-4 py-2 rounded border ${
              chosen === option.value
                ? 'bg-spine-900 border-spine-900 text-white'
                : 'border-stone-400 hover:border-spine-700'
            }`}
          >
            {option.text}
          </button>
        ))}
        {feedback.isSuccess && <span role="status" className="text-sm text-stone-600">Saved</span>}
        {feedback.isError && <span role="alert" className="text-sm text-red-900">{errorMessage(feedback.error)}</span>}
      </div>
    </article>
  )
}
