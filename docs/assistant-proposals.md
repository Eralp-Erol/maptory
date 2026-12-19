# Assistant proposals

A proposal changes layer configuration in an open Studio draft. This is a product-facing exchange of JSON. Development handoffs use the separate workflow in [AGENTS.md](../AGENTS.md).

## Version 2

**Katman listesini kopyala** supplies the draft's `baseRevision`, exact source/layer IDs, display labels, current visibility, group, geometry type and editable style values. Features, coordinates and records stay in the local workspace. Use the same draft revision when returning a proposal.

```json
{
  "version": 2,
  "id": "style-field-survey",
  "summary": "Highlight field survey points",
  "baseRevision": 3,
  "commands": [
    {
      "selector": { "sourceId": "survey-source-id", "layerId": "points" },
      "group": "Fieldwork",
      "visible": true,
      "style": { "color": "#288871", "size": 6, "opacity": 0.8 }
    }
  ]
}
```

A selector accepts an exact source/layer ID pair, exact `name`, `source` and/or `group` matches, or the standalone `{"all":true}`. Multiple label criteria are combined with AND. When an exact name still matches multiple layers, use their IDs. Later commands can select groups set by earlier commands. Allowed edits are visibility, a group name, or the style keys in the example. An empty group clears it. Fixed size applies to non-polygon layers without an authored zoom-dependent size. Layer predicates, geometry and data fields stay under the workspace schema.

Open the version 2 JSON with **Choose a proposal file**. The revision must match the open draft. An invalid command rejects the entire proposal. Studio shows before and after values for the proposed edits. **Apply** commits those edits with the draft. Closing Studio discards the draft, and **Undo** reverses the commit.

Version 1 files are still accepted for compatibility. Version 1 supports the earlier label/group selectors and group/visibility updates. It has no revision field, so keep its use limited to proposals you review in context. The GitHub command bridge that delivered them was removed in AS-01.

## Provider routes reviewed December 14, 2026

| Route | Subscription and product implications | Structured output |
| --- | --- | --- |
| Native Codex CLI | A user can sign in to the CLI with ChatGPT for subscription access. A user-run export can hand maptory a local file. Authentication, model access and workspace controls stay with Codex. [Authentication](https://learn.chatgpt.com/docs/auth) | `codex exec` supports a final JSON Schema and file output. [Non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode#create-structured-outputs-with-a-schema) |
| Native Claude Code CLI | A user can sign in to the unmodified native CLI with their Claude subscription. Anthropic's terms govern product embedding and restrict routing user subscription credentials through third-party apps. Use a user-run export for this evaluation. [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) | Native non-interactive JSON and a schema can produce a `structured_output` field that a user can save as a proposal. [Claude Code structured output](https://code.claude.com/docs/en/headless#get-structured-output) |
| Sign in with ChatGPT for plan usage | OpenAI documents an optional OAuth capability for eligible open-source and locally hosted apps. maptory is currently private and its eligibility has not been established. Any adoption requires a separate product decision and eligibility check. [ChatGPT plan usage overview](https://developers.openai.com/siwc/token-sharing-open-source) | The documented preview has request and product constraints. [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) |

The implemented paths are manual JSON import and, on the development server only, the local Claude assistant described in the [README](../README.md#optional-the-local-claude-assistant). That assistant runs the owner's own native `claude` CLI on the same computer. maptory never collects provider credentials. The assistant sends a workspace brief and the current view to Claude through the owner's account. Records reach Claude only when it queries them with the read-only data tools. The automated tests use local files and a mocked provider response.
