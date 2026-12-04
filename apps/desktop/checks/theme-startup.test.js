import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Real theme sync/runtime and desktop presentation; only native IPC and DOM are substituted.
async function harness(realConfig = false) {
  const app = fileURLToPath(new URL('../', import.meta.url)).replaceAll('\\', '/');
  const directory = await mkdtemp(join(tmpdir(), 'vesta-theme-startup-'));
  try {
    const entry = join(directory, 'entry.ts');
    await Bun.write(entry, `
      import {createRoot, flush} from '${app}node_modules/solid-js/dist/solid.dev.js';
      import {useThemeRuntime} from '${app}src/features/settings/theme-runtime';
      import {startDesktop} from '${app}src/platform/desktop';
      export {refreshAuthorThemes, authorThemesReady} from '${app}src/features/settings/author-themes';
      export {setPreferredScheme} from '${app}src/app/preferences';
      export {defaultTheme} from '${app}src/features/settings/theme-model';
      ${realConfig ? `export {updateSetting, setting, refreshConfig, drainSettings} from '${app}src/features/settings/config';` : ''}
      export {probe} from 'probe';
      export {flush};
      export function mount() { return createRoot(dispose => {
        const ready = useThemeRuntime();
        const stop = startDesktop(ready);
        return {ready, dispose: () => {stop(); dispose();}};
      }); }
    `);
    const built = await Bun.build({ entrypoints: [entry], target: 'browser', conditions: ['browser', 'development'], plugins: [{name: 'theme-host', setup(build) {
      // Absolute entry imports and relative runtime imports must share the same
      // state module on Windows as well as Unix.
      build.onResolve({filter:/author-themes(?:\.ts)?$/}, () => ({path:fileURLToPath(new URL('../src/features/settings/author-themes.ts', import.meta.url))}));
      build.onResolve({filter:/preferences(?:\.ts)?$/}, () => ({path:fileURLToPath(new URL('../src/app/preferences.ts', import.meta.url))}));
      build.onResolve({filter:/(?:^\.\/|[/\\]settings[/\\])config(?:\.ts)?$/}, ({importer}) => {
        if (/[/\\]settings[/\\]/.test(importer) || /[/\\]entry\.ts$/.test(importer))
          return {path:fileURLToPath(new URL('../src/features/settings/config.ts', import.meta.url))};
      });
      build.onResolve({filter: /^@vesta\/ui$/}, () => ({path:'toast',namespace:'stub'}));
      build.onResolve({filter: /^probe$/}, () => ({path:'probe',namespace:'stub'}));
      build.onResolve({filter: /theme-preview-prompt\.css\?raw$/}, () => ({path:'prompt-css',namespace:'stub'}));
      build.onLoad({filter: /^prompt-css$/,namespace:'stub'}, () => ({loader:'js',contents:'export default "";'}));
      build.onLoad({filter:/^toast$/,namespace:'stub'}, () => ({loader:'js',contents:`import {probe} from 'probe'; export const toast={show(options){probe.toasts.push(options);return probe.toasts.length;},dismiss(){},update(){}};`}));
      build.onLoad({filter:/localization[\\/]index\.ts$/}, () => ({loader:'js',contents:'export const t = (id, args) => id + (args?.name ? " " + args.name : ""); export const setLocale = () => {};'}));
      build.onLoad({filter:/.*/,namespace:'stub'}, () => ({loader:'js',contents:`export const probe={reads:[],calls:[],scheme:undefined,toasts:[]};`}));
      build.onLoad({filter:/@tauri-apps[\\/]api[\\/]core\.(js|ts)$/}, () => ({loader:'js',contents:`
        import {probe} from 'probe'; export const isTauri=()=>true;
        export const invoke=async (command,args)=>{
          probe.calls.push(command);
          if (command==='present_window_when_ready') probe.presented={author:document.documentElement.dataset.vestaAuthorTheme,scheme:probe.scheme};
          if (command==='get_author_theme_state') return probe.saved ?? new Promise((resolve,reject)=>probe.reads.push({resolve,reject}));
          if (command==='get_config') return {setup_completed:true, ...probe.config};
          if (command==='update_config_fields') {
            probe.config = {...probe.config, ...args.updates};
            return;
          }
          if (command==='update_rewrite_theme') {
            if (args.expectedRevision!==probe.saved.revision) throw Error('Revision conflict');
            probe.saved = {...probe.saved, revision:probe.saved.revision+1, builtIn:{...probe.saved.builtIn,...args.updates}};
            return probe.saved;
          }
        };
      `}));
      build.onLoad({filter:/@tauri-apps[\\/]api[\\/]event\.(js|ts)$/}, () => ({loader:'js',contents:`export const listen=async()=>()=>{};`}));
      build.onLoad({filter:/@tauri-apps[\\/]api[\\/]window\.(js|ts)$/}, () => ({loader:'js',contents:`export const getCurrentWindow=()=>({label:'main'});`}));
      build.onLoad({filter:/features[\\/]activity[\\/]activity-sync\.ts$/}, () => ({loader:'js',contents:`export const startActivitySync=()=>()=>{};`}));
      build.onLoad({filter:/app[\\/]preferences\.ts$/}, () => ({loader:'js',contents:`
        import {createSignal} from '${app}node_modules/solid-js/dist/solid.dev.js';
        import {probe} from 'probe';
        export const [preferredScheme, setPreferredScheme] = createSignal('dark');
        export const setScheme = preference => setPreferredScheme(preference === 'system' ? 'dark' : preference);
        export const setThemeSchemeOverride = value => { probe.scheme = value; };
      `}));
      if (!realConfig) build.onLoad({filter:/features[\\/]settings[\\/]config\.ts$/}, ({path}) => ({loader:'js',contents:`import {defaultTheme,themeSettings} from '${join(path,'../theme-model.ts').replaceAll('\\', '/')}';export const setting=key=>key==='motion_style'?'theme':themeSettings(defaultTheme)[key];export const themeConfigSelection=()=>undefined;`}));
      build.onLoad({filter:/\.css$/}, () => ({loader:'js',contents:''}));
    }}] });
    if (!built.success) throw new Error(built.logs.join('\n'));
    const output = join(directory, 'bundle.mjs'); await Bun.write(output, built.outputs[0]);
    return await import(pathToFileURL(output).href);
  } finally {await rm(directory,{recursive:true,force:true});}
}
function dom() {
  const sheets = [], events = new Map();
  const original = {window:globalThis.window,document:globalThis.document};
  globalThis.window = {setTimeout,clearTimeout,requestAnimationFrame:callback=>setTimeout(callback,0),cancelAnimationFrame:clearTimeout,addEventListener(){},removeEventListener(){}};
  globalThis.document = {
    visibilityState:'hidden', documentElement:{dataset:{},style:[]},
    head:{
      append(...nodes){sheets.push(...nodes);},
      querySelector(selector){return selector === 'style[data-vesta-theme-cascade]' ? {nonce:'packaged-style-nonce'} : null;},
    },
    createElement(tag){return tag==='canvas'?{getContext:()=>null}:{dataset:{},textContent:'',remove(){}};},
    addEventListener(name,fn){events.set(name,fn);},removeEventListener(name){events.delete(name);},
  };
  return {sheets,events,restore(){Object.assign(globalThis,original);}};
}
const tick = async (runtime) => {runtime.flush(); await new Promise(resolve=>setTimeout(resolve,10));runtime.flush();};
const snapshot = (runtime, selected = 'custom', revision = 1) => ({revision,builtIn:runtime.defaultTheme,selected,themes:[{source:'file',contractVersion:1,id:'custom',name:'Custom',base:{...runtime.defaultTheme,mode:'light',hue:35},css:'@layer theme.author { :root { --custom-test: ready; } }'}]});

test('hidden startup waits for the canonical custom sheet before presenting; refresh/hide preserve it', async () => {
  const environment=dom(), runtime=await harness(); let mounted;
  try {
    mounted=runtime.mount(); await tick(runtime);
    expect(runtime.probe.calls).not.toContain('present_window_when_ready');
    runtime.probe.reads[0].resolve(snapshot(runtime)); await mounted.ready; await tick(runtime);
    expect(runtime.authorThemesReady()).toBe(true);
    expect(environment.sheets.map(sheet=>sheet.nonce)).toEqual(Array(3).fill('packaged-style-nonce'));
    expect(environment.sheets.find(sheet=>sheet.dataset.vestaThemeStyles==='author').textContent).toContain('--custom-test: ready');
    expect(document.documentElement.dataset.vestaAuthorTheme).toBe('custom');
    expect(runtime.probe.scheme).toBe('light');
    expect(runtime.probe.presented).toEqual({author:'custom',scheme:'light'});
    expect(runtime.probe.calls.filter(command=>command==='present_window_when_ready')).toHaveLength(1);
    environment.events.get('visibilitychange')(); await tick(runtime);
    expect(runtime.authorThemesReady()).toBe(true);
    expect(document.documentElement.dataset.vestaAuthorTheme).toBe('custom');
    const refresh=runtime.refreshAuthorThemes(); runtime.probe.reads.at(-1).reject(new Error('offline'));
    await expect(refresh).rejects.toThrow('offline'); await tick(runtime);
    expect(document.documentElement.dataset.vestaAuthorTheme).toBe('custom');
    const disable=runtime.refreshAuthorThemes();runtime.probe.reads.at(-1).resolve(snapshot(runtime,'vesta',2));await disable;await tick(runtime);
    expect(document.documentElement.dataset.vestaAuthorTheme).toBeUndefined();
  } finally {mounted?.dispose();environment.restore();}
});

test('the native boot projection applies a paired scheme while the library request is pending', async () => {
  const environment = dom();
  let mounted;
  try {
    const builtIn = { mode: 'light' };
    const theme = {
      source: 'vscode', contractVersion: 2, id: 'paired', name: 'Paper', css: '',
      recipe: {
        modes: 'both', defaultMode: 'dark',
        colors: { frame: '#123', paper: '#234', ink: '#eee', accent: '#aaa' },
        light: { colors: { frame: '#fed', paper: '#fff', ink: '#222' } },
      },
    };
    window.__VESTA_BOOTSTRAP__ = { appearance: { revision: 1, builtIn, selected: theme.id, themes: [theme] } };
    const runtime = await harness(true);
    mounted = runtime.mount();
    await mounted.ready;
    await tick(runtime);
    expect(runtime.authorThemesReady()).toBe(false);
    expect(runtime.probe.reads).toHaveLength(1);
    expect(runtime.probe.presented?.author).toBe(theme.id);
    expect(environment.sheets.find(sheet => sheet.dataset.vestaThemeStyles === 'generated').textContent)
      .toContain('--vesta-color-frame: #fed;');
    runtime.probe.reads[0].reject(new Error('offline'));
    await tick(runtime);
    expect(runtime.probe.toasts).toHaveLength(0);
    expect(document.documentElement.dataset.vestaAuthorTheme).toBe(theme.id);
  } finally { mounted?.dispose(); environment.restore(); }
});

test('failed initial load presents the fallback instead of leaving the window hidden', async () => {
  const environment=dom(),runtime=await harness();let mounted;
  try {
    mounted=runtime.mount();await tick(runtime);runtime.probe.reads[0].reject(new Error('offline'));
    await mounted.ready;await tick(runtime);
    expect(runtime.probe.calls).toContain('present_window_when_ready');
    expect(document.documentElement.dataset.vestaAuthorTheme).toBeUndefined();
  } finally {mounted?.dispose();environment.restore();}
});

test('saved theme failure presents Vesta and reports the failed theme once', async () => {
  const environment = dom(), runtime = await harness(); let mounted;
  try {
    mounted = runtime.mount(); await tick(runtime);
    const fallback = { ...snapshot(runtime, 'vesta'), failedTheme: 'Midnight Ink' };
    runtime.probe.reads[0].resolve(fallback); await mounted.ready; await tick(runtime);
    const refresh = runtime.refreshAuthorThemes();
    runtime.probe.reads.at(-1).resolve(fallback); await refresh; await tick(runtime);
    expect(document.documentElement.dataset.vestaTheme).toBe('vesta');
    expect(runtime.probe.toasts.map(toast => toast.title)).toEqual(['prefs.appearance.theme-load-failed Midnight Ink']);
  } finally { mounted?.dispose(); environment.restore(); }
});

test('disposing during startup never presents the obsolete window owner', async () => {
  const environment=dom(),runtime=await harness();let mounted;
  try {
    mounted=runtime.mount();await tick(runtime);mounted.dispose();mounted=undefined;
    runtime.probe.reads[0].resolve(snapshot(runtime));await tick(runtime);
    expect(runtime.probe.calls).not.toContain('present_window_when_ready');
  } finally {mounted?.dispose();environment.restore();}
});

test('startup applies fixed v2 modes and both-mode recipes track the launcher preference', async () => {
  const environment = dom(), runtime = await harness();
  const generated = () => environment.sheets.find(sheet => sheet.dataset.vestaThemeStyles === 'generated').textContent;
  const makeSnapshot = (modes, revision) => ({
    ...snapshot(runtime, 'custom', revision),
    themes: [{
      source: 'file', id: 'custom', name: 'Custom', contractVersion: 2, css: '',
      recipe: {
        modes, colors: { frame: '#123', paper: '#234', ink: '#eee', accent: '#aaa' },
        light: { colors: { frame: '#fed', paper: '#fff', ink: '#222' } },
      },
    }],
  });
  let mounted;
  try {
    mounted = runtime.mount();
    await tick(runtime);
    runtime.probe.reads[0].resolve(makeSnapshot('light', 1));
    await mounted.ready;
    await tick(runtime);
    expect(document.documentElement.dataset.vestaThemeContract).toBe('2');
    expect(runtime.probe.presented).toEqual({ author: 'custom', scheme: 'light' });
    expect(generated()).toContain('--vesta-color-frame: #fed;');

    const refresh = runtime.refreshAuthorThemes();
    runtime.probe.reads.at(-1).resolve(makeSnapshot('both', 2));
    await refresh;
    await tick(runtime);
    expect(runtime.probe.scheme).toBeUndefined();
    expect(generated()).toContain('--vesta-color-frame: #123;');
    runtime.setPreferredScheme('light');
    await tick(runtime);
    expect(generated()).toContain('--vesta-color-frame: #fed;');
  } finally { mounted?.dispose(); environment.restore(); }
});

test('a painted Turf copy retains its style pack and Light, Dark and System across settings saves', async () => {
  const environment = dom(), runtime = await harness(true);
  const recipe = {
    stylePack: 'turf', locks: ['finish', 'bevel'], finish: 'flat',
    modes: 'both', colors: { frame: '#123', paper: '#234', ink: '#eee', accent: '#aaa' },
    light: { colors: { frame: '#fed', paper: '#fff', ink: '#222' } },
  };
  runtime.probe.saved = {
    ...snapshot(runtime, 'custom'),
    themes: [{ source: 'remix', id: 'custom', name: 'My Turf', origin: 'turf', contractVersion: 2, css: '', recipe }],
  };
  let mounted;
  try {
    mounted = runtime.mount();
    await runtime.refreshConfig(true);
    await mounted.ready;
    for (const [mode, frame] of [['light', '#fed'], ['dark', '#123'], ['system', '#123']]) {
      runtime.updateSetting('theme', mode);
      await runtime.drainSettings();
      await runtime.refreshConfig(true);
      await tick(runtime);
      expect(runtime.setting('theme')).toBe(mode);
      expect(document.documentElement.dataset.vestaStylePack).toBe('turf');
      expect(runtime.probe.saved).toMatchObject({ selected: 'custom', builtIn: { mode }, themes: [{ recipe }] });
      expect(environment.sheets.find(sheet => sheet.dataset.vestaThemeStyles === 'generated').textContent).toContain(`--vesta-color-frame: ${frame};`);
    }
  } finally { mounted?.dispose(); environment.restore(); }
});

test('personal motion overrides the full recipe and follows native config across themes', async () => {
  const environment = dom(), runtime = await harness(true);
  const recipe = {
    colors: { frame: '#123', paper: '#234', ink: '#eee', accent: '#aaa' },
    motion: { template: 'spring', distance: 11, stagger: 60, lift: 3 },
  };
  const custom = {
    ...snapshot(runtime, 'custom'),
    themes: [{ source: 'file', id: 'custom', name: 'Custom', contractVersion: 2, css: '', recipe }],
  };
  runtime.probe.saved = custom;
  const generated = () => environment.sheets.find(sheet => sheet.dataset.vestaThemeStyles === 'generated').textContent;
  let mounted;
  try {
    mounted = runtime.mount();
    await mounted.ready;
    await tick(runtime);
    expect(runtime.setting('motion_style')).toBe('theme');
    expect(generated()).toContain('--vesta-motion-distance: 11px;');

    runtime.updateSetting('motion_style', 'brisk');
    await runtime.drainSettings();
    await runtime.refreshConfig(true);
    await tick(runtime);
    expect(runtime.probe.config.motion_style).toBe('brisk');
    expect(generated()).toContain('--vesta-motion-speed: 0.75;');
    expect(generated()).toContain('--vesta-motion-distance: 0px;');
    expect(generated()).toContain('--vesta-motion-stagger: 15ms;');
    expect(generated()).toContain('--vesta-motion-lift: 0px;');
    expect(generated()).toContain('--vesta-ease-enter: var(--vesta-ease-out);');

    runtime.probe.saved = { ...custom, revision: 2, selected: 'vesta' };
    await runtime.refreshConfig(true);
    await tick(runtime);
    expect(generated()).toContain('--vesta-motion-speed: 0.75;');
    runtime.probe.saved = { ...custom, revision: 3 };
    runtime.probe.config.motion_style = 'future';
    await runtime.refreshConfig(true);
    await tick(runtime);
    expect(runtime.setting('motion_style')).toBe('theme');
    expect(generated()).toContain('--vesta-motion-distance: 11px;');
  } finally { mounted?.dispose(); environment.restore(); }
});
