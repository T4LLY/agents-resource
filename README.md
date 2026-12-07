# agents-resource

Session-scoped Resource storage, retrieval, sharing and immutable versioning for
OpenCode. Store Markdown or JSON outside the model context and retrieve only
what is needed. Resource IDs use `agent-resource:<semantic-id>`.

## Tool registration

By default, V1 and V2 register a single `resource` Tool with a flat `action`
argument. Call it with `{}` for Help. On V2, the plugin option `codemode: true`
registers eleven Resource operations and Help in the native `resource`
namespace instead. Call the Help method with `{}` or `{"topic":"scope"}`.

The plugin selects exactly one registration surface at setup. OpenCode owns
model-visible exposure: when the caller's effective `execute` permission
disables Code Mode, V2.4.4 can list the namespaced methods as direct tools.
Use their host-advertised names and method-specific arguments without `action`.
This is not a third plugin mode or a plugin-managed fallback. Disabling
`execute` alone does not deny the individual tools. Host permissions and
Resource private/parent-child authorization still apply.

See [production plugin verification](docs/production-plugin-verification.md)
for installation, configuration, permissions and real-host acceptance tests.
