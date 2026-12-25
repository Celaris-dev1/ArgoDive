# Argo Dive

Say what you want done and watch it happen on your own computer, in the apps you already use.

![Dive listening, working, asking first, and done](docs/bar.png)

[Download for Windows or Mac](https://github.com/Celaris-dev1/ArgoDive/releases). It is a beta: short jobs in one app go best.

- **Any AI.** Paste a key from OpenAI, Anthropic, Google, OpenRouter, Groq, xAI, NVIDIA, River or any compatible service, and Dive finds the quickest model that fits. Ollama and LM Studio on your computer work too, and so does an Argo invite code.
- **Quick.** Simple requests, such as opening an app, saving or scrolling, need no AI at all. For the rest, Dive starts looking and thinking while you finish your sentence.
- **Shows you how.** Ask "how do I…" and it points at what to press instead of doing it.
- **Hands free.** Say "show numbers", then "click 12".
- **Works with others.** `dive mcp` lets another assistant use your computer through Dive, with the same care.

## You stay in charge

Dive asks before it sends, pays, deletes, installs or throws away unsaved work, and never types passwords. One yes is for one time. Moving your mouse pauses it; Esc stops it. You can have it ask before every step, never ask, or only ever show you.

Your voice is turned into words on your own computer. While Dive works, the text of the window it works in, and pictures of it when they are needed, go to the AI you chose, and nowhere else. It never looks at password managers, or at any app you add to that list. Your key is kept encrypted by your computer.

## On your phone

The app for Android does two things:

- **Your computer from your phone.** Turn it on in Dive's settings under Phone, and scan the code. You say or type what you want, see what happens, and say yes or no when Dive asks. Both have to be on the same Wi-Fi. What they tell each other is encrypted with a key that is only in that code, and goes straight from one to the other.
- **The phone itself.** Two eyes wait at the edge of the screen, in every app. Tap them and say it: "text Ada that I'm late", "open the camera". Dive reads, taps and types in your apps, and asks before it sends or calls, unless you tell it not to. The X or another tap on the eyes puts it away, whatever it is doing.

Once you allow it, the app keeps itself up to date.

Your words are heard on the phone itself where Android can do that, and by its speech service otherwise.

## On a Mac

Needs an Apple chip. The app is not signed with an Apple account yet, so the first time, open it from **System Settings → Privacy & Security → Open Anyway**. Dive then shows you the two permissions it needs.

## From the command line

Needs [Bun](https://bun.sh).

```sh
bun install
DIVE_API_KEY=... bun src/main.ts "open the calculator and work out 18 times 24"
```

The key says whose it is. For another service, set `DIVE_BASE_URL` and `DIVE_MODEL` as well.

For another assistant, add this to its MCP servers. It has to be able to ask you things (MCP calls that elicitation); otherwise Dive leaves anything risky undone.

```json
{ "command": "bun", "args": ["/path/to/ArgoDive/src/main.ts", "mcp"], "env": { "DIVE_API_KEY": "..." } }
```

The first run downloads [Cua Driver](https://github.com/trycua/cua), which sees and uses the windows. Its version and checksum are pinned, and its usage reporting is off.

## Check

```sh
bun run typecheck && bun test
bun test/smoke.ts   # opens a real text editor and uses it; no model needed
bun run app         # the app itself
bun run installer   # packages the app into dist/
cd android && ./gradlew assembleDebug   # the app for Android, after bun run build
```

Every push also installs and uses the app on a real Windows, a real Mac and a virtual Android phone. Releases come with checksums and proof of where they were built: `gh attestation verify <file> --repo Celaris-dev1/ArgoDive`.

[Apache 2.0](LICENSE). Built with the work of others: see [CREDITS.md](CREDITS.md).
