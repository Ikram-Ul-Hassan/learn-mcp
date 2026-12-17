# Step 03 notes: Resources and Prompts

Live server: not deployed yet (instruction 6 deploys it as learn-mcp-step-03)
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

(To write in my own words after the deploy.)

## My decisions

(To write in my own words.)

## Prompts today, and how a skill over MCP differs

This server now offers one MCP prompt, `summarize_notes`, with an optional `tag` argument (a note's kind: `call`, `meeting`, `email`, `follow_up` or `general`). Its only message tells the model to call `list_notes`, read each note with `get_note` or its `note://{id}` resource, and summarize the last 7 days by account with follow-ups. The prompt itself reads no notes and changes nothing.

### Why MCP prompts are rarely used today

Prompts are still in the 2026-07-28 spec and are not deprecated, but few servers ship them, and MCP's maintainers say they have mostly fallen out of use. The reasons follow from how they work:

- **Only a person can start one.** A prompt is user-controlled: it waits in a slash or "+" menu until someone picks it. The model can't use it on its own when a conversation needs it, so a useful procedure sits unused unless the user knows it exists.
- **Clients show them differently, or not at all.** The spec doesn't say what the menu looks like, so each client decides. A prompt that is one click in one client may be hidden or missing in another.
- **They are thin.** A prompt returns a fixed set of messages, and its arguments travel as strings. It carries no files or reference material, and it can't add more detail later in the task.
- **Its whole text lands in the chat at once**, whether the task needs all of it or not.

### How a skill served over MCP (step 10) differs

A skill is packaged know-how: instructions (a `SKILL.md`) plus optional files, which the server provides through the Skills over MCP extension (`io.modelcontextprotocol/skills`). The client lists skills with `skills/list`, gets one with `skills/get`, and reads its files as `skill://` resources with `resources/read`.

| | MCP prompt (this step) | Skill over MCP (step 10) |
| --- | --- | --- |
| **Who picks it** | The user, from the client's menu | The model, when a task matches the skill's description. The client approves the skill before it is loaded |
| **When it loads** | All of it, the moment the user runs it | In stages (progressive disclosure): a short name and description up front, the full instructions only when the task needs them, and extra files only if they are read |
| **What it can hold** | A few messages built from string arguments | Instructions plus reference files, versioned on the server next to the tools |

**Why a skill works better across clients:**

- It doesn't depend on a menu. Any client that supports the extension lets the model find and use the skill itself, so the same procedure gets used in every client.
- It is built on resources, which clients already know how to read, and it saves context because only the description is loaded until it is needed.
- The server authenticates every caller, so from step 10 each company can get its own version of a skill (for example its own targets and sign-off steps), served only to that company.

**Support today.** Skills over MCP is a Beta extension. Anthropic announced public beta support in Claude and Claude Code on 24 November 2026, and ChatGPT has partial support. I'll check the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) for the latest status in step 10. Extensions are optional, so the tools must stay useful in a client without the skill.

**Sources:** the step 03 and step 10 READMEs, the [MCP prompts spec](https://modelcontextprotocol.io/specification/2026-07-28/server/prompts) (user-controlled, string arguments, `-32602` for a bad name or argument), and the build-mcp-server skill's resources-and-prompts reference.

## Practice

Practice: (my answers before I open the key)

## Reflection

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
