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
3. Open the site. The first person to open it types their name and becomes the owner.
4. On a phone, open the site in Safari, then use Share, Add to Home Screen.

## Who can get in

- The owner invites each friend with a one-time link from the Friends tab. The friend opens it, types a name, and is in.
- To use the app on a second device, or in the Home Screen app after signing in through Safari, open Palate, tap Use on another device, and type the short code on the other device.
- An invite can be to the group or private. A private person sees only the owner, and only the owner sees them. The owner can switch this per person under Palate, Manage people; it is enforced on the server.
- The owner can remove people, and can make a sign-in link for someone who lost their phone, under Palate, Manage people.

## Settings (all optional), under the project's environment variables

- `ANTHROPIC_API_KEY`: a Claude API key. With it, the app can read label photos, suggest bottles and look up prices and crowd ratings. Without it those buttons don't appear. The price and rating lookup uses Claude's web search, which has to be switched on for your organization in the Claude Console.
- `AI_DAILY_LIMIT`: Claude requests allowed per person per day. Default 60.
- `CLAUDE_MODEL`: default `claude-sonnet-5-6`.
- `OWNER_CODE`: a way back in if the owner loses every signed-in device. Set it to a phrase of 8 or more characters, redeploy, and type that phrase on the sign-in screen. Remove it afterwards.
- `INVITE_CODE`: only used by sites set up before invite links existed. Once the owner has opened the app, it can be deleted.

Redeploy after changing a setting.

## Good to know

- Everyone who joins can see everyone's wines and notes.
- An invite link works for whoever opens it first, so send each one only to the person it's for.
- Label photos load from long random addresses without a sign-in check, so a photo's address works for anyone who has it.
- The app needs a connection; it doesn't work offline.
- Icons are Phosphor Icons (MIT). The typeface is JetBrains Mono (SIL Open Font License).
