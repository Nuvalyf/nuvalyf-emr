// Content Security Policy, built per request with a fresh nonce (proxy.ts).
//
// Scripts: only Next's own (carrying the nonce) and what they load
//   ('strict-dynamic'). An injected <script> without the nonce never runs.
// Styles: 'unsafe-inline' is required - React style attributes, Radix
//   dialogs, Recharts and toasts use inline styles. A nonce is deliberately
//   not added here: browsers ignore 'unsafe-inline' once a nonce is present.
// No third-party origins: every request the browser makes is to this app.

export function createNonce(): string {
  return Buffer.from(crypto.randomUUID()).toString("base64");
}

export function contentSecurityPolicy(nonce: string, options: { dev: boolean; https: boolean }): string {
  return [
    "default-src 'self'",
    // 'wasm-unsafe-eval' lets the 3D viewer's Draco decoder compile its own
    // WebAssembly (served from this app); it does not allow JavaScript eval.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${options.dev ? " 'unsafe-eval'" : ""}`,
    // The Draco decoder runs in a Web Worker created from a blob: URL.
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    // blob: lets the 3D viewer read textures embedded in a model file (the
    // loader turns them into in-page blob: URLs); nothing leaves the page.
    "connect-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // Only upgrade when the app is actually served over https; on a plain
    // http install it would make every asset fail to load.
    ...(options.https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
