// DEMO (VES-241): entry of window.html. The global styles App.tsx loads, then the viewer window.
import { render } from '@solidjs/web';
import '../../styles/base.css';
import '../../styles/tokens/palette.css';
import '../../styles/tokens/semantic.css';
import '../../styles/tokens/brand.css';
import '../../styles/packs/turf.css';
import '../../styles/reduced-motion.css';
import { packViewerWindowTarget } from './target';
import { PackViewerWindow } from './window';

const target = packViewerWindowTarget();
if (target) render(() => <PackViewerWindow target={target} />, document.body);
else document.body.textContent = 'This page is a pack viewer window and needs its target.';
