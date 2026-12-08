# agents-resource

Give your OpenCode agents a searchable place to keep working information outside
of the model's conversation context. Store research notes, tool results, JSON
and handoffs once, then retrieve only the parts needed for the next task.

Unlike permanent memory, Resources belong to a session's private or shared
space and follow the session lifecycle.

## Why use it?

- Keep large intermediate results in local storage instead of repeatedly
  including their full contents in tool responses or messages.
- Find relevant Markdown sections with lexical and semantic search, or search
  structured JSON and retrieve a particular value.
- Share notes and results between a parent agent and a direct child without
  exposing either agent's private Resources.
- Update content using unified diffs while retaining immutable previous versions.
- Use one compact tool in Direct Mode, or compose operations with variables in
  OpenCode V2 Code Mode.

The plugin gives agents control over how much content they retrieve; actual
context savings depend on their usage and the host's tool exposure.

## Install

Add the npm package to your existing OpenCode configuration (`opencode.json`
or `opencode.jsonc`). Merge the entry into the existing array rather than
replacing other plugins. The package is named **agents-resource** (plural).

### OpenCode V2 (Direct Mode, default)

```json
{
  "plugins": ["agents-resource"]
}
```

### OpenCode V2 (Code Mode registration)

```json
{
  "plugins": [
    {
      "package": "agents-resource",
      "options": { "codemode": true }
    }
  ]
}
```

Use only one of the V2 entries. Omit `codemode` or set it to `false` for Direct
Mode. Reload OpenCode after changing the plugin configuration.

### OpenCode V1 (Direct Mode)

```json
{
  "plugin": ["agents-resource"]
}
```

V1 does not support `codemode: true`. The plugin uses Bun, including `bun:sqlite`,
and requires a compatible sqlite-vec native extension. V2 native registration
is developed against OpenCode 2.4.4. For local installation, compatibility
checks and troubleshooting, see [production plugin verification](docs/production-plugin-verification.md).

## Quick start

Ask your agent to store information and retrieve a relevant excerpt, for example:

> Save the research notes as a private Resource. Find the sections about SQLite
> transactions and read only the relevant sections. Keep the Resource ID for
> later use.

In Direct Mode, the tool accepts a flat argument object. Call `resource({})`
for general Help, or pass an action and its arguments. For example, the
following are arguments for the `resource` tool:

```json
{"action":"store","scope":"self","content":"# Research notes\nSQLite supports transactions."}
```

Use the actual `id` returned by store in subsequent requests. Example ID:

```json
{"action":"get","id":"agent-resource:database-sqlite-transaction000"}
```

For the same workflow inside the V2 Code Mode execution environment:

```javascript
const stored = JSON.parse(await tools.resource.store({
  scope: "self",
  content: "# Research notes\nSQLite supports transactions."
}));
const id = stored.id;
const excerpt = await tools.resource.lines({ id, offset: 1, limit: 1 });
return { id, excerpt };
```

Code Mode methods return strings, including serialized JSON results. Use
`JSON.parse` for structured results and retain raw text for content operations.
Intermediate results can remain in variables within the code execution; store
information as a Resource when you need it in later calls.

## Operations

| Operation | Purpose |
| --- | --- |
| `store` | Create a Resource from text or a UTF-8 file. |
| `get` | Read full content, a Markdown section or a JSON value. |
| `info` | Inspect metadata and size without reading the body. |
| `sections` | List Markdown section metadata. |
| `lines` | Read a range of logical lines. |
| `slice` | Read a range of Unicode code points. |
| `search` | Find literal text or JSON keys and scalar values within one Resource. |
| `query` | Rank Resources in a scope or sections of one Markdown Resource. |
| `like` | Find similar accessible Markdown Resources. |
| `apply` | Apply a unified diff to create a new immutable version. |
| `diff` | Compare two versions of one Resource. |
| `help` | Discover operations, examples and shared concepts. |

Use `resource({"action":"help","topic":"get"})` in Direct Mode or
`await tools.resource.help({topic: "get"})` in Code Mode for detailed usage.
Common Help topics include `scope`, `coordinates`, `retrieval`, `json_path`,
`versions` and `errors`.

## Sharing and lifecycle

| Scope | Accessible space |
| --- | --- |
| `self` | The current session's private space. |
| `parent` | A space shared with the current session's direct parent. |
| `child` | A space shared with a specified direct child (`child_id` required). |

Both endpoints of a direct parent-child relationship can read and update
shared Resources. Neither gains access to the other's private space. Siblings,
indirect descendants and unrelated sessions cannot access that shared space.
Knowing a Resource ID is not authorization.

IDs use `agent-resource:<semantic-id>`. `store` creates version 1; `apply`
creates a new version under the same ID. Historical versions stay immutable,
while indexed retrieval uses current versions. There is no public delete tool.
Resources are reclaimed when their owning root session is confirmed missing;
a failed session lookup alone does not authorize cleanup. Resources are not
intended as permanent memory or a backup system.

## Storage and model

- Resource contents, versions and search indexes are stored locally in
  `.agentresource/resources.db` under the OpenCode worktree. Exclude the
  `.agentresource/` directory from version control if it contains working data.
- Markdown retrieval uses SQLite FTS5 and local Model2Vec embeddings; JSON
  supports lexical retrieval. `query` combines applicable rankings using RRF.
- The pinned [Potion-code-16M-v2](https://huggingface.co/minishlab/potion-code-16M-v2)
  model is downloaded from Hugging Face on first model-dependent use and
  cached under `~/.cache/agents-resource/`. The npm archive does not include
  model weights. The first use requires access to the model files if the cache
  is absent; embedding computation runs locally afterward.
- The plugin does not upload Resource content to an embedding API. Content
  returned to OpenCode tools may still be sent to the configured LLM provider.
  Local database files are not an encryption or OS-level isolation boundary.

## Tool exposure and permissions

The `codemode` option selects the plugin's registration surface: one flat
`resource` tool (`false`), or twelve namespaced methods (`true`). OpenCode
controls their exposure to the model. In V2.4.4, disabling the caller's
`execute` permission can expose the same twelve methods as individual direct
tools instead of Code Mode methods. Use the host-advertised names and omit
`action` for those individual calls.

Disabling Code Mode alone does not deny Resource operations. Configure host
permissions for the actual tool exposure and agent as needed; Resource-level
private and parent-child authorization applies in every mode.

## License

[MIT](LICENSE). Third-party dependencies and the downloaded embedding model
retain their own licenses; see [third-party notices](THIRD_PARTY_NOTICES.md).
