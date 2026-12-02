# Contributing

Thanks for contributing. This page lists the conventions a pull request is reviewed against.

## Pull request description

List every change in the diff in the description. One line per change is enough. This includes small side changes, such as a new export for tests or a changed log message. A change that is not in the description is sent back, so describe it or move it to a separate pull request.

## Changelog

Add your entry under `## Unreleased` in `CHANGELOG.md`, in the matching Keep a Changelog section (`Added`, `Changed`, `Fixed`, `Security`).

- Write each change as a single bullet, without nested lists or indented paragraphs.
- Start the bullet with a bold lead sentence that states the change for the user.
- Continue with the explanation on the same line, as prose. Explain why the change was needed, not only what changed.
- End the bullet with `Context: [#N](https://github.com/thimo/vscode-integrated-browser-mcp/pull/N).`, linking your pull request.

Entries before 0.9.0 use an older format. Follow the newer entries, not those.

## Code style

A single-statement body that fits on the line of its condition goes on that line without braces:

```ts
if (!proc) break;
for (const tab of tabs) tab.dispose();
```

A body that does not fit on that line gets braces:

```ts
if (!manager) {
	return textResult('The Integrated Browser MCP bridge is not running.');
}
```

Never write a braceless body on its own line. ESLint's `curly` rule enforces this, and `npm run lint -- --fix` adds the braces. Whether a braced body would fit on one line is a review matter, because no core ESLint rule checks line length.

Run `npm run lint` and `npm run check-types` before you push; CI runs both.
