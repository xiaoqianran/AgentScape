// Backward-compatible injected transport or explicit host-only HTTPS configuration.
import {screenWorkspaceProvider} from './remote-screen.mjs';
import {httpScreenTransport} from './http.mjs';
export const modalWorkspaceProvider = screenWorkspaceProvider;
export function modalHttpWorkspaceProvider(endpoint, {token, key, secret, timeoutMs} = {}) {
  return screenWorkspaceProvider(httpScreenTransport(endpoint,{token,modalProxy:{key,secret},timeoutMs}));
}
