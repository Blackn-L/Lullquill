import './styles/app.css';
import { LullquillApp } from './app';

const root = document.getElementById('app');
if (root) {
  new LullquillApp(root);
}
