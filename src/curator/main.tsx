import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { AppDialogHost } from '../components/AppDialog';
import { CuratorApp, getAppUrl } from './CuratorApp';
import { ControlPage } from './ControlPage';
import './curator.css';

type View = 'control' | 'studio' | 'database';

const viewFromHash = (): View => {
  const hash = window.location.hash.replace('#', '');
  return hash === 'studio' || hash === 'database' ? hash : 'control';
};

/** Control is the front page; Curator Studio and Database open from it (#studio, #database) and keep their own state. */
const Panel: React.FC = () => {
  const [view, setView] = useState<View>(viewFromHash);
  useEffect(() => {
    const onHash = () => setView(viewFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    document.title = view === 'control' ? 'Yama Control' : view === 'studio' ? 'Curator Studio · Yama Control' : 'Database · Yama Control';
    window.scrollTo(0, 0);
  }, [view]);
  const open = (next: View) => {
    window.location.hash = next === 'control' ? '' : next;
    setView(next);
  };

  if (view === 'control') return <ControlPage appUrl={getAppUrl()} onOpenTool={tool => open(tool)} />;
  return <CuratorApp key={view} initialMode={view === 'database' ? 'db' : 'studio'} onBack={() => open('control')} />;
};

ReactDOM.createRoot(document.getElementById('curator-root')!).render(
  <React.StrictMode>
    <Panel />
    <AppDialogHost />
  </React.StrictMode>
);
