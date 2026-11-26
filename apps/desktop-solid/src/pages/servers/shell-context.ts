import { createContext, useContext, type Accessor } from 'solid-js';
import type { ServerSnapshot } from '../../features/servers/native';
import type { MainTabId, SettingsSectionId } from '../../features/servers/shell-model';
import type { ServerHold } from './install-hold';

/**
 * The open server workspace, so shared parts can tell what the header already explains
 * and sections can point to each other (a settings section, or a main section).
 */
export const ServerShellContext = createContext<{
  snapshot: Accessor<ServerSnapshot>;
  openSection?: (section: SettingsSectionId) => void;
  openTab?: (tab: MainTabId) => void;
  /** A modpack install or software change holding the server (see install-hold). */
  hold?: Accessor<ServerHold>;
} | undefined>(undefined);

/** The open workspace, or undefined outside one (Solid 2 throws for a context without a provider). */
export const useServerShell = () => {
  try { return useContext(ServerShellContext); }
  catch { return undefined; }
};
