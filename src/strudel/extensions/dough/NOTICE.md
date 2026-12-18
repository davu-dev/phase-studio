# Dough audio engine

Phase includes the unmodified WebAssembly module, its corresponding source
`dough.h`, build script `scripts/build-wasm.sh` and license from Felix Roos's
[dough-synth 0.4.1](https://registry.npmjs.org/dough-synth/-/dough-synth-0.4.1.tgz).
The license is AGPL-3.0-or-later. Run the build script with a wasm32-capable
Clang and wasm-ld to rebuild the module. The checked-in binary is the exact
release used by Strudel at 507c85a9a1220dbd11574ce44e5c33785e6cb224.

- npm tarball SHA-512 (base64) `hxBsfOBwTIlJMhSB/Pk2xNNc7YTAVTgexn5Y7GRv/Kn2qBkMxwLxHJNvhsUhklQhVvzny/aCihxb0EOq4tv5Bw==`
- dough.wasm SHA-256 `c1f4afab909a816779c76911a4a4f2420663db955d49f3702ca529a420938880`

Phase's adapter changes the memory import in a private copy of these bytes
at load time. Each note renders independently in a worker with four MiB of
private memory and no sample heap. No shared buffer, audio clock or networked
sample loader is installed. The original DSP instructions do not change.
