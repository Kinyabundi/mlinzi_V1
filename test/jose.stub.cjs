// Jest-only stand-in for `jose` (ESM-only), which @a2a-js/sdk's CommonJS build
// requires at load time. jose is used only to sign/verify Agent Card
// signatures, which Mlinzi does not use. Runtime (Node 22) loads the real jose.
module.exports = {};
