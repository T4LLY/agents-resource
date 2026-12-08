# Third-party notices

The MIT license in `LICENSE` covers agents-resource. Dependencies, model files
and upstream reference implementations retain their respective licenses.

## Runtime dependencies

These packages are declared as npm dependencies, not bundled into the
agents-resource archive. The following license identifiers are based on the
upstream published license information; consult the installed packages for
their own copyright notices, license texts and any additional notices.

| Component | Declared version | Published license | Upstream |
| --- | --- | --- | --- |
| @huggingface/tokenizers | 0.2.0 | Apache-2.0 | [Tokenizers.js](https://github.com/huggingface/tokenizers.js) |
| @t4lly/opencode-version-adapter | 0.5.7 | MIT | [npm package](https://www.npmjs.com/package/@t4lly/opencode-version-adapter) |
| diff | 9.0.0 | BSD-3-Clause | [jsdiff](https://github.com/kpdecker/jsdiff) |
| mdast-util-from-markdown | 2.0.3 | MIT | [upstream](https://github.com/syntax-tree/mdast-util-from-markdown) |
| mdast-util-to-string | 4.0.0 | MIT | [upstream](https://github.com/syntax-tree/mdast-util-to-string) |
| sqlite-vec | 0.1.9 | MIT OR Apache-2.0 | [upstream](https://github.com/asg017/sqlite-vec) |
| zod | 4.6.7 | MIT | [upstream](https://github.com/colinhacks/zod) |

The OpenCode V2 SDK (`@opencode/plugin` 2.4.4) is used as a development-time
source of types, not bundled as a runtime library.

## Reference implementations and model

- [Houbridge](https://github.com/T4LLY/houbridge): semantic ID generation
  reference. MIT; Copyright (c) 2026 T4LLY. The corresponding MIT permission
  and warranty notice is included in `LICENSE`.
- [Model2Vec](https://github.com/MinishLab/model2vec): embedding method and
  reference implementation, published under MIT. agents-resource implements
  the model execution in TypeScript rather than distributing the Python package.
- [Potion-code-16M-v2](https://huggingface.co/minishlab/potion-code-16M-v2):
  model published by MinishLab, whose public model card declares MIT.
  Runtime downloads use revision `e9d2a44ca6a05ac6685f3b23709ea57eb7352d5b`
  ([snapshot](https://huggingface.co/minishlab/potion-code-16M-v2/tree/e9d2a44ca6a05ac6685f3b23709ea57eb7352d5b)).
  Model weights, tokenizer and model configuration are downloaded separately
  rather than distributed in this npm archive. Consult the pinned snapshot's
  license and attribution information before redistributing those files.

## Redistribution

This notice is an inventory of direct dependencies and references, not an
exhaustive audit of the installed dependency tree. The exact pinned model
snapshot's license text and every resolved dependency's notices have not been
independently verified here. If distributing an installed bundle or cached
model, retain all applicable upstream license and attribution notices and
review the actual resolved dependency and model files.
