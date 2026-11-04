# Brand fonts, self-hosted

Bricolage Grotesque (display) and Hanken Grotesk (body) are the two families the
mobile apps and the admin console already use. They are committed here as
**variable** WOFF2 files covering the Latin subset, and served from Sua's own
origin.

## Why self-hosted rather than the Google Fonts CDN

The admin console loads them from `fonts.googleapis.com`, which is fine for an
internal tool behind a login. This is a **public** site, and two things make the
CDN the wrong call here:

1. **Sua's privacy policy names the third parties that receive user data.**
   Loading a font from Google sends every visitor's IP address to Google on
   every page view — including the page that *is* the privacy policy. A site
   whose own published document does not disclose that is telling the visitor
   something untrue.
2. **Speed on the connection this is actually for.** A CDN font costs a second
   DNS lookup, a second TLS handshake and a render-blocking stylesheet before a
   single glyph can be requested. Same origin costs none of that, and the whole
   set is 112 KB.

## What is here

| File | Family | Axes | Bytes |
| --- | --- | --- | --- |
| `bricolage-grotesque-latin.woff2` | Bricolage Grotesque | `opsz` 12–96, `wght` 200–800 | 76 KB |
| `hanken-grotesk-latin.woff2` | Hanken Grotesk | `wght` 100–900 | 34 KB |

Both are **variable**, so one file per family serves every weight the site uses —
declare a `font-weight` *range* on the `@font-face`, not a single value, or the
browser will synthesise bold instead of using the real one.

Bricolage's optical-size axis is wired to `font-optical-sizing: auto`, so a
96 pt headline and a 13 pt eyebrow get genuinely different letterforms rather
than one scaled up.

## Latin only — mind the cedi

These subsets are 268 glyphs and **do not contain `₵` (U+20B5)**. No Google
Fonts subset of either family does. Nothing on the site writes a cedi amount
today, and the `font-family` stack ends in a system fallback so one would still
render — in a different face. If the site ever shows prices, subset a font that
covers it rather than letting the glyph silently change typeface mid-sentence.

## Licence

Both are under the SIL Open Font License 1.1, which permits redistribution and
self-hosting. The full text for each is beside the font it covers
(`*-OFL.txt`) — the OFL requires the licence to travel with the font.

## Updating

The files were taken from the Google Fonts CSS API, which serves the current
version of each family:

```
curl -A "<a browser UA>" \
  "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,700&family=Hanken+Grotesk:wght@400;500;600;700&display=swap"
```

The `/* latin */` block of the response names the WOFF2 to fetch. A browser
user-agent is required: the API serves TTF to anything it does not recognise.
