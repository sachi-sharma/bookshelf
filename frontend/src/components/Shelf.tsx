/**
 * Shelf - the books the guide can draw on, and the ways to add more.
 */
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { errorMessage, shelfApi, ShelfBook, ShelfImportResult } from '../services/api'

const isUnread = (book: ShelfBook) => !book.status || book.status === 'want_to_read'
const smallButton = 'px-3 py-2 text-sm rounded border border-stone-400 hover:border-spine-700 disabled:opacity-50'

function useShelfMutation<T, R>(mutationFn: (input: T) => Promise<R>, onSuccess?: () => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shelf'] })
      queryClient.invalidateQueries({ queryKey: ['preferences'] })
      onSuccess?.()
    },
  })
}

export default function Shelf({ books }: { books: ShelfBook[] }) {
  const unread = books.filter(isUnread).length

  return (
    <section className={books.length ? 'mt-14 pt-6 border-t border-stone-300' : 'mt-6'} aria-label="Your shelf">
      {books.length === 0 ? (
        <AddBooks />
      ) : (
        <>
          <h2 className="font-serif text-xl text-spine-900">Your shelf</h2>
          <p className="mt-1 text-stone-700">
            {books.length} {books.length === 1 ? 'book' : 'books'}, {unread} unread
          </p>
          <details className="mt-3">
            <summary className="cursor-pointer py-2 text-spine-700">See your books</summary>
            <ul className="mt-2 divide-y divide-stone-200">
              {books.map(book => <BookRow key={book.id} book={book} />)}
            </ul>
          </details>
          <details>
            <summary className="cursor-pointer py-2 text-spine-700">Add books</summary>
            <AddBooks />
          </details>
        </>
      )}
    </section>
  )
}

function AddBooks() {
  const [text, setText] = useState('')
  const paste = useShelfMutation(shelfApi.importText, () => setText(''))
  const upload = useShelfMutation(shelfApi.importGoodreads)
  const busy = paste.isPending || upload.isPending

  return (
    <div className="mt-3 space-y-5">
      <form onSubmit={event => { event.preventDefault(); upload.reset(); paste.mutate(text) }}>
        <label htmlFor="book-list" className="font-semibold">Paste a list</label>
        <p id="book-list-help" className="text-sm text-stone-600">
          One book per line: title, author. Add ★4 for a rating, or "unread" if you haven't read it yet.
        </p>
        <textarea
          id="book-list"
          value={text}
          onChange={event => setText(event.target.value)}
          rows={6}
          aria-describedby="book-list-help"
          placeholder={'Circe, Madeline Miller ★5\nMiddlemarch, George Eliot unread'}
          className="mt-2 w-full p-3 bg-white border border-stone-400 rounded focus:outline-none focus:ring-2 focus:ring-spine-700"
        />
        <button type="submit" disabled={busy || !text.trim()} className={`mt-2 ${smallButton}`}>
          {paste.isPending ? 'Adding…' : 'Add these books'}
        </button>
      </form>
      <div>
        <label htmlFor="goodreads-file" className="block font-semibold">Or upload your Goodreads export</label>
        <p id="goodreads-help" className="text-sm text-stone-600">
          On the Goodreads website: My Books, then Import and export, then Export Library.
        </p>
        <input
          id="goodreads-file"
          type="file"
          accept=".csv,text/csv"
          aria-describedby="goodreads-help"
          disabled={busy}
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) { paste.reset(); upload.mutate(file) }
          }}
          className="mt-2 block w-full text-sm"
        />
      </div>
      {[paste, upload].map((mutation, index) => (
        <div key={index} aria-live="polite">
          {mutation.data && <p>{importSummary(mutation.data)}</p>}
          {mutation.isError && <p role="alert" className="text-red-900">{errorMessage(mutation.error)}</p>}
        </div>
      ))}
    </div>
  )
}

function importSummary({ added, updated, skipped }: ShelfImportResult) {
  const parts = [`${added} added`]
  if (updated) parts.push(`${updated} already on your shelf`)
  if (skipped) parts.push(`${skipped} couldn't be read`)
  return `${parts.join(', ')}.`
}

function BookRow({ book }: { book: ShelfBook }) {
  const [editing, setEditing] = useState(false)
  const [contents, setContents] = useState('')
  const update = useShelfMutation(
    (data: Parameters<typeof shelfApi.update>[1]) => shelfApi.update(book.id, data),
    () => { setEditing(false); setContents('') },
  )
  const remove = useShelfMutation(() => shelfApi.remove(book.id))
  const busy = update.isPending || remove.isPending
  const error = update.error || remove.error

  return (
    <li className="py-3">
      <p className="font-medium">
        {book.title}
        {book.rating && <span className="ml-2 text-sm text-stone-600" aria-label={`Rated ${book.rating} of 5`}>★{book.rating}</span>}
      </p>
      <p className="text-sm text-stone-600">
        {[book.author, isUnread(book) ? 'Unread' : null, book.chapters.length ? `${book.chapters.length} chapters listed` : null]
          .filter(Boolean).join(' · ')}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => update.mutate({ status: isUnread(book) ? 'read' : 'want_to_read' })}
          className={smallButton}
        >
          {isUnread(book) ? 'Mark as read' : 'Mark as unread'}
        </button>
        <button type="button" onClick={() => setEditing(!editing)} aria-expanded={editing} className={smallButton}>
          {book.chapters.length ? 'Replace chapters' : 'Add chapters'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => window.confirm(`Remove ${book.title} from your shelf?`) && remove.mutate(undefined)}
          className={smallButton}
        >
          Remove
        </button>
      </div>
      {editing && (
        <form className="mt-3" onSubmit={event => { event.preventDefault(); update.mutate({ contents }) }}>
          <label htmlFor={`contents-${book.id}`} className="text-sm">
            Paste the contents page, one chapter per line. The guide only names chapters listed here.
          </label>
          <textarea
            id={`contents-${book.id}`}
            value={contents}
            onChange={event => setContents(event.target.value)}
            rows={5}
            className="mt-1 w-full p-3 bg-white border border-stone-400 rounded focus:outline-none focus:ring-2 focus:ring-spine-700"
          />
          <button type="submit" disabled={busy || !contents.trim()} className={`mt-2 ${smallButton}`}>Save chapters</button>
        </form>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-900">{errorMessage(error)}</p>}
    </li>
  )
}
