// 진입점. Astryx CSS 4종과 다크 테마로 감싸고, 목업 고유 규칙(mock.css)을 뒤에 얹는다.
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/fonts.css';
import '@astryxdesign/theme-neutral/theme.css';
import './mock.css';
import { createRoot } from 'react-dom/client';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <Theme theme={neutralTheme} mode="dark">
    <App />
  </Theme>,
);
