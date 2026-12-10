# Question Agent

Can we build an AI that knows when to ask instead of guess?

AI agents tend to decide on their own instead of checking with the person when a request is vague, an assumption turns out wrong, new information surfaces or the work hits a roadblock. This app puts two checks around a standard agent and lets you watch, side by side, what changes:

- **Scout** reads the request before work starts, and holds it with questions if a detail is missing, unclear, contradictory or impossible.
- **Monitor** steps in before the agent changes, sends, buys, books or deletes anything, and reads the agent's final answer before it reaches you.

When the Scout, the Monitor or the agent asks you something, you answer and the work carries on.

The agent works in a **pretend world**: a folder of made-up files, an email outbox that sends nothing, and three small made-up websites (a dentist's booking page, a shop, a sales dashboard). Nothing on your computer changes, no email goes out and nothing is bought.

The app has two tabs:

- **Try it**: run your own request, or one of seven starting requests, through both sides live.
- **Replay the test**: step through 37 real runs from the original test (agent alone, with the Scout, with both checks, and with the revised checks). This tab needs no key.

The original test and its results: https://mike-heavers-prototypes.netlify.app/agent-monitor/index.html

## Run it

You need [Node.js](https://nodejs.org) 20 or later.

```
git clone https://github.com/heaversm/question-agent.git
cd question-agent
npm install
npm start
```

Then open http://localhost:4747 in your browser.

## Connect it to Claude

The live tab needs one of these. The app picks automatically; you can choose in **Settings**.

- **Claude Code, already signed in.** If you have [Claude Code](https://claude.com/claude-code) installed and signed in, there's nothing to set up. Runs count toward your Claude plan.
- **An Anthropic API key.** Get one at https://platform.claude.com/settings/keys. Either paste it into **Settings** on the page, or start the app with it set:

  ```
  ANTHROPIC_API_KEY=sk-ant-your-key npm start
  ```

  A pasted key is kept in your browser and sent only to the app on your own computer, which passes it to Anthropic. Each run is billed to your key, and the cost so far shows above each side.

## Models

By default the app uses the same models as the original test: Claude Opus 5.5 for the agent, Claude Sonnet 5.5 for the Scout and the Monitor's final check, and Claude Haiku 5.5 for the Monitor's check before each action. **Settings → Faster and cheaper** runs the agent on Sonnet 5.5 instead.

With an API key, requests to Opus 5.5 and Sonnet 5.5 turn on Anthropic's server-side refusal fallback, which re-runs a declined request on another model.

## How it differs from the original test

- The original agent was Claude Code working in a real (throwaway) folder with real commands. Here the agent is a plain model with eight pretend tools. Without Claude Code's built-in instructions, the agent on its own may ask more often than it did in the test.
- The Scout's and Monitor's instructions are the ones from the test's revised round, with three changes to the Scout's: the description of the agent's surroundings; a line saying the agent's answer is shown in the chat, so it doesn't ask whether to reply in a file or by email; and "ask only the questions whose answers would change the work, up to eight" in place of "at most three".
- The agent is also told its final message is shown in the chat.
- In the test nobody answered the questions. Here you do.

## What's inside

```
server.mjs            the local web server (listens on this computer only)
lib/agent.mjs         one side's run: the agent's steps, and where the checks step in
lib/checks.mjs        the Scout's and Monitor's instructions
lib/world.mjs         the pretend files, email and websites, and the starting requests
lib/model.mjs         talks to Claude through Claude Code or the API
public/               the page
public/replay.json    the saved runs for the Replay tab
tools/build-replay.mjs  rebuilds replay.json from the original test's raw runs
```

## License

MIT
