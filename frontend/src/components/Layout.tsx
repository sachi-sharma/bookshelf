import { Link } from 'react-router-dom'

interface LayoutProps {
  children: React.ReactNode
}

export default function Layout({ children }: LayoutProps) {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-stone-300">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center">
          <Link to="/" className="font-serif text-lg text-spine-900">Smart Bookshelf</Link>
        </div>
      </header>
      <main className="flex-1">{children}</main>
    </div>
  )
}
