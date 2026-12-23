# Argo Dive

Say what you want done and watch it happen on your own computer.

**Beta, by invitation.** [Download for Windows](https://github.com/Celaris-dev1/ArgoDive/releases) and paste your invite code. Mac and Linux come later.

Your voice is turned into words on your own computer. While Dive works, pictures of your screen go to its AI. Dive asks before it sends, pays, deletes or installs, and never types passwords. Moving your mouse pauses it; Esc stops it. New versions install themselves while you are away.

## Try it from source

Needs [Bun](https://bun.sh) on Windows or Linux, and any OpenAI-compatible model that can see pictures and use tools.

```sh
bun install
DIVE_BASE_URL=https://your-model.example/v1 DIVE_API_KEY=... DIVE_MODEL=your-model \
  bun src/main.ts "open the calculator and work out 18 times 24"
```

The first run downloads [Cua Driver](https://github.com/trycua/cua), which sees and uses the windows. Its version and checksum are pinned, and its usage reporting is off.

The picture and text of the window being used go to the model. Ctrl+C stops everything.

## Check

```sh
bun run typecheck && bun test
bun test/smoke.ts   # opens a real text editor and uses it; no model needed
bun run installer   # packages the app into dist/
```

Built with the work of others: see [CREDITS.md](CREDITS.md).
