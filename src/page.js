// Entry for the pages about the app (How it works, Security, FAQ). Same header and
// footer as the app, no sender or receiver. The page name comes from <html data-page>.
import './ui/style.css';
import { detectLang, setLang } from './i18n/index.js';
import { buildShell } from './ui/site.js';
import { measureDownload } from './speed.js';

setLang(detectLang());
buildShell(document.documentElement.dataset.page || 'how');
measureDownload();
