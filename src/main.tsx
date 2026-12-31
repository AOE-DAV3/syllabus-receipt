import { createRoot } from 'react-dom/client';
import './ui/pdfWorker';
import './ui/style.css';
import { App } from './ui/App';

createRoot(document.getElementById('root')!).render(<App />);
