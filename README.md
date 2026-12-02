# Tidy

Tidy is a browser-based toolkit for compressing and converting files.

Use it at [tidy.cold.monster](https://tidy.cold.monster/). Tidy processes files on your device. Files are never uploaded to a server because Tidy has no server-side file service.

The site supports common document, image, audio, video, and archive workflows. The supported formats and conversion rules are listed in the [format guide](formats/).

## Version

This repository is the latest open source release, Tidy build 1.0.21. The live site may be ahead of this version. The public source will be updated when possible, but it may remain several weeks behind the live build.

## Development

Tidy was built with AI-assisted coding and reviewed and tested by a human.

Serve this directory with any static web server, then open it in a browser.

    python3 -m http.server 8000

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
