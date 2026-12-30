import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SimulationClient } from '../worker/client.ts';
import { App } from './App.tsx';
import { ErrorScreen } from './ErrorScreen.tsx';
import { loadWorkspace } from './storage.ts';
import './styles.css';

const client = new SimulationClient(
  () => new Worker(new URL('../worker/simulation.worker.ts', import.meta.url), { type: 'module' }),
);

const initial = loadWorkspace();
const root = document.getElementById('root');
if (root === null) throw new Error('Missing #root element');
createRoot(root).render(
  <StrictMode>
    <ErrorScreen>
      <App client={client} initial={initial} />
    </ErrorScreen>
  </StrictMode>,
);
