/** Globales de la plateforme Web disponibles dans Node ≥ 18, les navigateurs et les Workers (pas de DOM). */
declare class TextEncoder { encode(s?: string): Uint8Array }
declare class TextDecoder { constructor(label?: string); decode(b?: ArrayBufferView | ArrayBuffer): string }
declare function atob(s: string): string;
declare class Blob { constructor(parts?: unknown[], opts?: unknown); stream(): { pipeThrough(t: unknown): unknown } }
type BlobPart = unknown;
declare class DecompressionStream { constructor(format: string) }
declare class Response { constructor(body?: unknown); arrayBuffer(): Promise<ArrayBuffer> }
