# Picky tool-calling playbook (research 2026-12-05)

Sources: Anthropic "Building effective agents" + "Writing effective tools for agents", OpenAI function-calling guide, Gemma 4 function-calling docs, Ollama tool-calling/structured-output docs, llama.cpp function-calling + GBNF docs, Docker local LLM tool-calling eval, Epoch AI BFCL review, HumanMCP, arXiv 2603.11495 / 2605.24660 (tool-count scaling).

## Top 5 changes
1. Hybrid: the router shortlists 3-6 tools per message, the model calls only from those, max 2-3 rounds. Accuracy drops as the tool list grows (aim for under 8 visible to a small model). Run independent calls in parallel.
2. Task-shaped tools return finished answers ("Ohio St covers by 3.5"), never raw tables; all math stays in code. Errors say how to fix the call ("unknown team 'OSU'; valid: Ohio State, Oklahoma State"). Enums for team/conf/week, every field required, additionalProperties:false.
3. Code check before posting: every number in the reply must appear in a tool result; for data questions with no tool result, refuse or reroute. Do this in code, not an LLM.
4. Ollama: pin the version; the call turn is non-streaming at temp 0-0.3; never combine `format` (JSON schema) with `tools` (reported to block calls); avoid tool parameters named `type`/`description` (Gemma 4 renderer bug). Validate the call against the schema; on an invalid call send the error back once, then fall back to the router path.
5. Gate releases on an eval built from fixtures-flubs.json covering tool choice, argument accuracy, end-to-end correctness, no-tool (banter) cases, rounds and latency. Accept more than one valid call path.

## Also
- 2-3 few-shot examples of known failures, including "no tool needed" for banter (small models over-call tools on greetings).
- Gemma docs: thinking mode improves call accuracy but adds latency.
- Latency: keep the system prompt and tool schemas byte-identical and first (prefix-cache reuse); fixed num_ctx (changes force a reload); long keep_alive; confirm cache hits via prompt_eval_duration; no heavy KV quant (-ctk q4_0 hurts tool calling).
- Gemma 4 call tokens are <|tool_call>call:...<tool_call|>. Known bugs: ollama#15241 (streaming drops calls), llama.cpp#22786 (calls come back as plain text).
- Failure modes to test: tool called when none was needed, wrong tool, missing args, ignoring the tool result, looping.
