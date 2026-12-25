import { HashRouter as Router, Routes, Route } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Guide from './pages/Guide'
import Home from './pages/Home'
import Log from './pages/Log'
import Integrations from './pages/Integrations'
import Layout from './components/Layout'

const queryClient = new QueryClient()

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Router>
        <Layout>
          <Routes>
            <Route path="/" element={<Guide />} />
            <Route path="/library" element={<Home />} />
            <Route path="/log" element={<Log />} />
            <Route path="/log-reading" element={<Log />} />
            <Route path="/integrations" element={<Integrations />} />
          </Routes>
        </Layout>
      </Router>
    </QueryClientProvider>
  )
}

export default App

