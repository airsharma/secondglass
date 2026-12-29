# Second Glass

A phone-first web app for ranking wines: log a bottle, say whether you'd pour a second glass, pick between pairs, and get a ranked list with scores out of 10. Friends who have the invite code see each other's lists.

## What's in here

- `public/` – the app itself (one page, one script, icon)
- `netlify/functions/api.mjs` – the backend: sign-in, saving wines and photos, and the Claude-powered features
- `netlify.toml` – tells Netlify where things are

Data is kept in Netlify Blobs, which needs no setup. Each person's wines are one record; label photos are stored alongside.

## Putting it on Netlify

1. Put this folder in a GitHub repository.
2. In Netlify, add a new project by importing that repository. Leave the build settings as they are and deploy.
3. In the project's environment variables, add:
   - `INVITE_CODE` – required. The code people type to get in. Pick something long that isn't a real word, such as three random words. Changing it later signs everyone out.
   - `ANTHROPIC_API_KEY` – optional. A Claude API key. With it, the app can read label photos, suggest bottles and look up prices and crowd ratings. Without it those buttons don't appear.
4. Redeploy so the settings take effect, then open the site address on your phone. In Safari, use Share, then Add to Home Screen.

Optional settings: `CLAUDE_MODEL` (default `claude-sonnet-5-6`) and `AI_DAILY_LIMIT` (Claude requests per person per day, default 60).

The price and rating lookup uses Claude's web search, which has to be switched on for your organization in the Claude Console.

## Good to know

- Sign-in is a name plus the shared invite code. Anyone with the code can sign in under any name, including someone else's, so share the code only with people you trust.
- Everyone signed in can see everyone's wines and notes.
- Label photos load from long random addresses without a sign-in check, so a photo's address works for anyone who has it.
- The app needs a connection; it doesn't work offline.
