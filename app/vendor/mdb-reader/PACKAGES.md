# What is inside mdb-reader.esm.min.js

The reader of Microsoft Access files, [mdb-reader](https://github.com/andipaetzold/mdb-reader) 4.0.0 (MIT, © Andi Pätzold), joined with the
packages it needs to run in a browser into one module with esbuild 0.2x (`--bundle --format=esm --minify --platform=browser`).
The entry exports the reader and the `Buffer` class of the `buffer` package; Node's `stream` is stream-browserify. No code of
any package is changed. The licence comments esbuild found are in `LEGAL.txt`.

| Package | Version | Licence |
|---|---|---|
| @nodable/entities | 3.1.0 | MIT |
| anynum | 1.0.1 | MIT |
| async-function | 1.0.0 | MIT |
| async-generator-function | 1.0.0 | MIT |
| available-typed-arrays | 1.0.7 | MIT |
| base64-js | 1.5.1 | MIT |
| browserify-aes | 1.2.0 | MIT |
| buffer | 6.0.3 | MIT |
| buffer-xor | 1.0.3 | MIT |
| call-bind | 1.0.9 | MIT |
| call-bind-apply-helpers | 1.0.2 | MIT |
| call-bound | 1.0.4 | MIT |
| cipher-base | 1.0.7 | MIT |
| core-util-is | 1.0.3 | MIT |
| create-hash | 1.2.0 | MIT |
| define-data-property | 1.1.4 | MIT |
| dunder-proto | 1.0.1 | MIT |
| es-define-property | 1.0.1 | MIT |
| es-errors | 1.3.0 | MIT |
| es-object-atoms | 1.1.2 | MIT |
| events | 3.3.0 | MIT |
| evp_bytestokey | 1.0.3 | MIT |
| fast-xml-builder | 1.3.4 | MIT |
| fast-xml-parser | 5.12.2 | MIT |
| for-each | 0.3.5 | MIT |
| function-bind | 1.1.2 | MIT |
| generator-function | 2.0.1 | MIT |
| get-intrinsic | 1.3.2 | MIT |
| get-proto | 1.0.1 | MIT |
| gopd | 1.2.0 | MIT |
| has-property-descriptors | 1.0.2 | MIT |
| has-symbols | 1.1.0 | MIT |
| has-tostringtag | 1.0.2 | MIT |
| hash-base | 3.1.2 | MIT |
| hasown | 2.0.4 | MIT |
| ieee754 | 1.2.1 | BSD-3-Clause |
| inherits | 2.0.4 | ISC |
| is-callable | 1.2.7 | MIT |
| is-typed-array | 1.1.15 | MIT |
| is-unsafe | 2.0.4 | MIT |
| isarray | 1.0.0 | MIT |
| math-intrinsics | 1.1.0 | MIT |
| md5.js | 1.3.5 | MIT |
| mdb-reader | 4.0.0 | MIT |
| pako | 3.0.3 | MIT AND Zlib |
| path-expression-matcher | 1.6.2 | MIT |
| possible-typed-array-names | 1.1.0 | MIT |
| process | 0.11.10 | MIT |
| process-nextick-args | 2.0.1 | MIT |
| readable-stream | 2.3.8 | MIT |
| ripemd160 | 2.0.3 | MIT |
| safe-buffer | 5.2.1 | MIT |
| set-function-length | 1.2.2 | MIT |
| sha.js | 2.4.12 | MIT AND BSD-3-Clause |
| stream-browserify | 3.0.0 | MIT |
| string_decoder | 1.4.0 | MIT |
| strnum | 2.5.1 | MIT |
| to-buffer | 1.2.2 | MIT |
| typed-array-buffer | 1.0.3 | MIT |
| util | 0.12.5 | MIT |
| util-deprecate | 1.0.2 | MIT |
| which-typed-array | 1.1.24 | MIT |
| xml-naming | 0.3.1 | MIT |
