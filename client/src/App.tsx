import { Link, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import AnalysisPage from './pages/AnalysisPage';
import ComparePage from './pages/ComparePage';
import FilePage from './pages/FilePage';
import HomePage from './pages/HomePage';
import ModelPage from './pages/ModelPage';

function NotFound() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <Link to="/" className="mt-3 inline-block text-indigo-700 underline">Back to the start</Link>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="analyses/:id" element={<AnalysisPage />} />
        <Route path="analyses/:id/files/:fileId" element={<FilePage />} />
        <Route path="compare" element={<ComparePage />} />
        <Route path="model" element={<ModelPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
