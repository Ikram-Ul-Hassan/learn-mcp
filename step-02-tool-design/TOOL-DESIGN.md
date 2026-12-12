# Tool design: a bad `remove` vs. a good `delete_note`

The model never reads our code. It picks a tool, and fills in its arguments, only from the tool's **name, description, input schema and annotations**. So those four things are the whole interface. This file compares two versions of the same job, deleting one note:

- **Bad:** [`src/bad/bad-delete-note.ts`](src/bad/bad-delete-note.ts). It is not registered, so no client ever sees it.
- **Good:** [`src/tools/delete-note.ts`](src/tools/delete-note.ts). This is the one the server uses.

## Side by side

| | Bad: `remove` | Good: `delete_note` |
|---|---|---|
| **Name** | `remove`: remove what? It shares no words with "delete my note about Karachi Foods". | `delete_note`: the verb and the noun users actually say. |
| **Title and description** | None. | "Permanently delete one account note by its id. This cannot be undone. Use this only when the user asks to delete or remove a specific note. If you don't have the id, call list_notes first to find it." |
| **Input** | `data`: any string, no limit, no hint. | `id`: required, must match `n_` + 13 characters, and described as "Get it from list_notes or create_note". |
| **Annotations** | None, so the host must guess. | `destructiveHint: true`, `readOnlyHint: false`, `idempotentHint: true`, `openWorldHint: false`. |
| **Success** | `"ok"` | `"Deleted note n_…"` plus `structuredContent: { deletedId }` |
| **Not found** | Throws `ERR_404`. The model sees an opaque failure. | An error result: "No note has the id …, so nothing was deleted. Call list_notes to find the right id." |

## Why the good version gets called correctly more often

1. **It gets found.** Some clients, claude.ai among them, search a connector's tools for the user's words and show the model only the matches. "Delete the note about Karachi Foods" matches `delete_note` and its description. It matches nothing in `remove`, so the bad tool may never even reach the model.
2. **The model knows when to use it, and when not to.** The description says what the tool does, that it can't be undone, and that it's only for an explicit request. With no description, the model can only guess from one word.
3. **The model knows what to send.** `data` invites a title ("Karachi Foods call"), a sentence, or an invented ID. Every one of them passes the bad schema, and the call fails later in the handler. The good schema names the field `id`, shows its format, and tells the model where to get one. So the model calls `list_notes` first, and a wrong value is refused at the schema with a message that says how to fix it.
4. **The host can protect the user.** With `destructiveHint: true`, Claude and ChatGPT can ask the user before deleting. Without any annotations, the host can't tell a delete from a read.
5. **Failures lead somewhere.** "ERR_404" thrown as an exception reads like "the server is broken", and the model may give up or tell the user something false. "No note has that id. Call list_notes" is a next step the model can take on its own.
6. **Results can be used.** A bare `"ok"` doesn't say what was deleted. `deletedId` lets the model confirm the right note to the user, and lets code (and later a widget) read the result.

## A worked example

User: *"Delete the note about my call with Ali."*

- **Bad:** The model may not see `remove` at all. If it does, it guesses `{ "data": "call with Ali" }`. KV has no key `note:call with Ali`, the tool throws, and the model says something like "the notes server seems to be down".
- **Good:** The model calls `list_notes`, finds `n_… | call | Karachi Foods | Call with Ali at Karachi Foods`, and calls `delete_note` with that id. The host asks the user to confirm, because the tool is marked destructive. The result says `Deleted note n_…`, and the model reports exactly what it removed.

## The rule behind it

Write tool names, descriptions and schemas as prompts for the model. Constrain inputs so mistakes fail early with a clear message. Use annotations to tell the host what the tool changes. Return errors as results with a next step.
