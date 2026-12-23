# Argo Dive

Say what you want done and watch it happen on your own computer.

Early work: not ready to install yet.

## Try it from source

Needs [Bun](https://bun.sh) on Windows or Linux, and any OpenAI-compatible model that can see pictures and use tools.

```sh
bun install
DIVE_BASE_URL=https://your-model.example/v1 DIVE_API_KEY=... DIVE_MODEL=your-model \
  bun src/main.ts "open the calculator and work out 18 times 24"
```

The first run downloads [Cua Driver](https://github.com/trycua/cua), which sees and uses the windows. Its version and checksum are pinned, and its usage reporting is off.

The picture and text of the window being used go to the model. Ctrl+C stops everything. Dive asks before it sends, pays, deletes or installs, and never types passwords.

## Check

```sh
bun run typecheck && bun test
bun test/smoke.ts   # opens a real text editor and uses it; no model needed
```
