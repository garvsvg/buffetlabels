# NS buffet labels (Vercel version)

Kitchen page and label page for the NS buffet. The vendor enters dishes in Russian or Kazakh. Claude translates them through Vercel AI Gateway. NS staff download a PDF with 10 × 8 cm labels.

## Files

- `index.html`: the page (kitchen view, labels view, PDF download)
- `api/menus.js`: saves and loads menus in a private Vercel Blob store (one JSON file per menu)
- `api/translate.js`: translates dish names with Claude Haiku 5.5 through Vercel AI Gateway
- `api/_lib.js`: PIN check

## Environment variables

| Name | Value |
|---|---|
| `BLOB_READ_WRITE_TOKEN` | Added by Vercel when the Blob store is connected to the project |
| `APP_PIN` | The PIN that staff and the vendor type |
| `AI_MODEL` (optional) | AI Gateway model ID. Default: `anthropic/claude-haiku-5.5` |
| `AI_GATEWAY_API_KEY` (optional) | Only needed outside Vercel. On Vercel the function uses its OIDC token |

After you change a variable, redeploy the project.

## Notes

- Everyone uses the same PIN. To lock everyone out, change `APP_PIN` and redeploy.
- The page checks for changes every 5 seconds.
