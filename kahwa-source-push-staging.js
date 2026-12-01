// Canonical entrypoint: source-push-staging/worker.mjs.
// This file is a re-export shim only (fix-everything w25:
// kahwa-worker-wk-sps-worker-F03 + kahwa-worker-wk-srcpush-F02).
// The two files were byte-identical; every fix lands in the canonical
// file so the copies cannot drift. The old root copy imported
// './atom.mjs' and './store.mjs', which do not exist at the repo root —
// only source-push-staging/worker.mjs is deployable as written.
export { topicFor, digest, handle, default } from "./source-push-staging/worker.mjs";
