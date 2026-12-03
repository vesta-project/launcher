import { navigate } from "../../app/router";
import { createSignal } from 'solid-js';
import { openImport } from '../../features/installation/import-request';
import type { PackSource } from "../../features/installation/install-service";
import type { ResourceProject } from "../../features/browse/browse-model";
import type { PendingResourceInstall } from "../../features/browse/new-instance-install";
let pendingResource: PendingResourceInstall | undefined;
/** Resolve provider metadata inside the destination, so navigation never waits on IPC. */
export type InstallSourceHandoff = PackSource | (() => Promise<PackSource>);
let pendingSource: InstallSourceHandoff | undefined;
let pendingListing: ResourceProject | undefined;

export type CreateAction = 'new' | 'methods' | 'file' | 'launchers';
let pendingAction: CreateAction | undefined;
let actionGeneration = 0;
const [actionRevision, setActionRevision] = createSignal(0, { name: 'createActionRevision' });
/** An explicit intent also works when Create is already mounted at the same URL. */
export const createActionKey = () => { actionRevision(); return `create:${actionGeneration}`; };
export function requestCreateAction(action: CreateAction) {
  // Importing is a dialog over the current page; only a new instance opens the install form.
  if (action !== 'new') { openImport(action); return; }
  pendingServer = undefined;
  pendingSource = undefined; pendingListing = undefined;
  pendingResource = undefined;
  pendingAction = action;
  setActionRevision(++actionGeneration);
  navigate('/create');
}
/** A finished form steps aside: the next visit to Create, by any route, starts blank. */
export function freshCreateForm() { setActionRevision(++actionGeneration); }
export function takeCreateAction() {
  const action = pendingAction;
  pendingAction = undefined;
  return action;
}
/** One-shot handoff from the launcher-import page to archive installation. */
export function openInstallSource(source: InstallSourceHandoff, listing?: ResourceProject) {
  pendingServer = undefined;
  pendingAction = undefined;
  pendingResource = undefined;
  pendingSource = source;
  pendingListing = listing;
  setActionRevision(++actionGeneration);
  navigate("/create");
}
export function takeInstallSource() {
  const source = pendingSource;
  pendingSource = undefined;
  return source;
}
/** A Modrinth server listing the pack from openInstallSource should follow once created. */
export function takeServerListing() {
  const listing = pendingListing;
  pendingListing = undefined;
  return listing;
}

/** Consumed by the session-owned form, which stays mounted across navigation. */
export function openResourceInstall(resource: PendingResourceInstall) {
  pendingServer = undefined;
  pendingAction = undefined;
  pendingSource = undefined; pendingListing = undefined;
  pendingResource = resource;
  setActionRevision(++actionGeneration);
  navigate("/create");
}
export function takeResourceInstall() {
  const resource = pendingResource;
  pendingResource = undefined;
  return resource;
}

let pendingServer: string | undefined;
export function openServerInstall(connectionId: string) {
  pendingSource = undefined; pendingListing = undefined; pendingResource = undefined; pendingAction = undefined;
  pendingServer = connectionId;
  setActionRevision(++actionGeneration); navigate('/create');
}
export function takeServerInstall() { const id = pendingServer; pendingServer = undefined; return id; }
