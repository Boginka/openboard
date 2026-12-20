import { effect } from '@preact/signals';
import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { listen } from './api';
import { BoardView } from './components/BoardView';
import { CommandBar } from './components/CommandBar';
import { Dialogs } from './components/Dialogs';
import { Icon } from './components/common';
import { ListView } from './components/ListView';
import { Sidebar } from './components/Sidebar';
import { TaskPanel } from './components/TaskPanel';
import { Timeline } from './components/Timeline';
import { Today } from './components/Today';
import { banner, commandOpen, error, reload, screen, selectedId, themeChoice } from './state';
import { todayIso } from './dates';
import type { Screen } from './state';
import { today } from './state';
import './styles.css';

// Light or dark: the choice, or Windows' when it is Auto.
const media = window.matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () => {
  const dark = themeChoice.value === 'dark' || (themeChoice.value === 'system' && media.matches);
  document.documentElement.classList.toggle('dark', dark);
};
effect(applyTheme);
media.addEventListener('change', applyTheme);

function Banner() {
  const b = banner.value;
  if (!b) return null;
  return (
    <div class={`card banner${b.warning ? '' : ' info'}`} role="status">
      <div class="banner-icon" aria-hidden="true">
        ⏱️
      </div>
      <div class="banner-text">
        <b>{b.title}</b> {b.detail} {b.warning && <span class="warn">{b.warning}</span>}
      </div>
      {b.undo && (
        <button class="pill plain" onClick={b.undo}>
          Undo
        </button>
      )}
      <button class="pill plain" onClick={() => (banner.value = null)}>
        OK
      </button>
    </div>
  );
}

const SCREENS: Screen[] = ['today', 'timeline', 'list', 'board'];

function App() {
  useEffect(() => {
    reload();
    listen('data-changed', reload);
    listen('quick-add', () => (commandOpen.value = true));
    // A new day while the app stays open.
    const timer = setInterval(() => today.value !== todayIso() && reload(), 60_000);
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      if (e.ctrlKey && (e.key === 'k' || e.key === 'K' || e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        commandOpen.value = true;
      } else if (e.ctrlKey && !e.shiftKey && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        screen.value = SCREENS[Number(e.key) - 1];
      } else if (e.key === 'Escape' && !typing && banner.value && !selectedId.value) {
        banner.value = null;
      }
    };
    window.addEventListener('keydown', key);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', key);
    };
  }, []);

  return (
    <div class="app">
      <Sidebar />
      <main class="main">
        <div class="topbar">
          <button class="searchbox" onClick={() => (commandOpen.value = true)}>
            <Icon name="search" />
            Search or add a task: “Write PRD 2d fri #Nimbus”
            <span class="kbd">Ctrl K</span>
          </button>
          <button class="pill primary" onClick={() => (commandOpen.value = true)}>
            + New task
          </button>
        </div>
        {error.value && (
          <div class="error-bar" role="alert">
            {error.value}
            <button onClick={() => (error.value = null)}>Dismiss</button>
          </div>
        )}
        <Banner />
        {screen.value === 'today' && <Today />}
        {screen.value === 'timeline' && <Timeline />}
        {screen.value === 'list' && <ListView />}
        {screen.value === 'board' && <BoardView />}
      </main>
      <TaskPanel />
      {commandOpen.value && <CommandBar />}
      <Dialogs />
    </div>
  );
}

render(<App />, document.getElementById('app')!);
