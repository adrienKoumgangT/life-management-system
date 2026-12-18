# ADR 0011: AI through a switchable model provider, read-only and suggestion-only

**Status:** accepted

- **Providers.** A workspace stores any number of providers (name, kind, address, model, optional API key) and marks one as the default.
  Two wire formats cover everything: `anthropic` (Claude's Messages API) and `openai_compat` (OpenAI's chat completions API, which OpenAI,
  Gemini, DeepSeek, Ollama, LM Studio and vLLM also speak). Adding another vendor that speaks one of the two needs no code, only a row.
  A third format would be one more adapter in `backend/crates/life-app/src/http/ai/llm.rs`.
- **One interface.** Features build provider-neutral messages (text, images, PDFs, tool calls); the adapter translates. Features ask for JSON in the
  prompt and parse tolerantly instead of using each vendor's JSON mode, so any model works. Every suggestion is validated on the server
  (ids must exist in the workspace, amounts and counts are bounded) because a model can invent values.
- **Keys.** Encrypted by the application with the same key as other secrets before they reach the database; never returned by any API; removed
  from provider error messages before they are shown.
- **Privacy.** Nothing is sent unless a user starts an action. Each action sends the minimum (stated in its dialog and in the OpenAPI description),
  and each request is audited with feature, provider, model and token counts, never the content. A local model keeps everything on the machine.
- **Safety.** No AI action writes data. The chat assistant has read-only tools and each tool checks the user's own permission; other features return
  suggestions that the user reviews and applies through the normal endpoints, which keep their own validation and audit entries.
- **Assistant panel and confirmable actions.** The assistant is a floating window on every page, opened by a launcher button or Ctrl or Cmd + K (drag it by its title, resize it from the corner, Esc closes it unless a dialog is open; full screen on phones). A toggle docks it as a side drawer instead; the choice, position and size are remembered in the browser. It is shown when the user may use the AI
  and a provider is set up. Pages tell it where the user is with a label and, for a project, an id (`useAiPage`); only that label goes to the model,
  never what the page shows, and the assistant fetches data through its permission-checked tools. It can also *propose* a change (a transaction,
  a project activity, a project line): the `propose_*` tools validate everything (permission, ids in this workspace, amounts) and return an action
  card (method, path, body) that saves nothing. The user presses Confirm and the browser sends that request to the normal endpoint, so the same
  validation, permissions and audit entries apply as for a hand-made change. The browser only sends cards to an allow-list of endpoints, uses the card
  id as the idempotency key, and tells the model afterwards whether each card was confirmed or dismissed. The conversation lives in the tab's session storage.
- **Answers are Markdown.** The assistant answers in Markdown (lists, tables, bold, code), rendered with `react-markdown` (loaded on first use). Raw HTML is not
  interpreted, remote images are never loaded (a model-written URL would make the browser call a third-party server; the alt text is shown), links to
  the app are limited to known pages and stay in the app, other links must be https and open in a new tab, and anything else is shown as plain text.
  The model may end an answer with a fenced `suggestions` block (at most 4 short lines); the server removes it from the text and returns it as
  `suggestions`, shown as buttons under the latest answer. Clicking one sends that text as the user's next message.
- **Permissions.** `core:ai:use` (owner, admin, member) to use it, `core:ai:manage` (owner, admin) to manage providers.
- **Known limits.** A provider address can point at any host the API container can reach (needed for a local model), so only trusted administrators
  get `core:ai:manage`. There are no per-user usage limits or cost reports yet; tokens are only in the audit log. PDFs are read by Claude only.
