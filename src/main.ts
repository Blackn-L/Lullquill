import './index.css';
import { LullquillApp } from './app';
import { initTheme } from './lib/theme-store';

// Apply the persisted (or default) theme before any application DOM mounts.
initTheme();

const root = document.getElementById('app');
if (root) {
  new LullquillApp(root);
}
