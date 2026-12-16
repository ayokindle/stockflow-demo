import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import AppProviders from './theme.jsx';
// Libraries go first so our own styles can adjust them.
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import 'react-grid-layout/css/styles.css';
import './styles.css';

createRoot(document.getElementById('root')).render(<AppProviders><App /></AppProviders>);
