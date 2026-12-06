// DEMO (VES-241): model / blockstate / item definition view. JSON source for now.
import type { PackSession } from './api';
import { TextView } from './viewer';

export function ModelView(props: { session: PackSession; path: string }) {
  return <TextView session={props.session} path={props.path} size={0} />;
}
