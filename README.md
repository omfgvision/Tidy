# Tidy

Tidy is a browser-based toolkit for compressing and converting files.

It runs in the browser, so files can stay on your device while you work. The site supports common document, image, audio, video, and archive workflows. The supported formats and conversion rules are listed in the [format guide](formats/).

## Run locally

Serve this directory with any static web server, then open the site in a browser.

For example:

    python3 -m http.server 8000

Open <http://localhost:8000>.

## Tests

The tests use Node.js:

    node tests/core.test.mjs
    node tests/document-converter.test.mjs
    node tests/output-validator.test.mjs
    node tests/engine.test.mjs
    node tests/discord-embed.test.mjs

## Third-party code

Tidy includes browser libraries and FFmpeg WebAssembly. Their notices are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## License

Tidy is available under the [PolyForm Strict License 1.0.0](https://polyformproject.org/licenses/strict/1.0.0). That license permits noncommercial use, with specific limits on distribution and modification.
