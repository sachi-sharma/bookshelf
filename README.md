# Smart Bookshelf

Tell your bookshelf what's going on, and it finds an idea that helps from the books you own.

## What it does

- **Use this now:** an idea from a book you've read, with something concrete to try and where it may not fit
- **Read this next:** an unread book on your shelf that suits the situation
- **Honest chapters:** it only names a chapter that is in the book's stored contents list. Otherwise it says "Chapter not confirmed"
- **Learns what works:** tap "Did it help?" and later answers take it into account

## Quick start

You need Python 3.10+, Node.js 18+, and [Claude Code](https://code.claude.com/docs) installed and signed in.

```bash
./start.sh
```

Open http://localhost:8000, then paste your book list or upload your Goodreads export.

On Windows, run `start.sh` in WSL.

The app answers through your own Claude Code sign-in. To use a Claude API key instead, set `ANTHROPIC_API_KEY` in `backend/.env`.

## Phone version

`phone/index.html` is the same guide as a single page that runs as a private Claude artifact, using the viewer's own Claude account and the artifact's database. It needs the `sample`, `db` (limited to the owner) and `ui` (`claims: "all"`, which hides the viewer's own buttons) capabilities. It also has categories, a daily idea, follow-ups and suggestions for books not on the shelf. Its instructions to Claude started as a copy of those in `guide_service.py`, so carry shared changes across.

## Privacy

- Your books and feedback stay in `backend/bookshelf.db` on your computer. Git ignores that file.
- Each question sends your situation, your book list (titles, authors, ratings, chapters) and past feedback to Claude. This app doesn't store or log the situation. Anthropic's own data retention applies; the default model requires 30 days.
- There is no login yet, so the server only accepts connections from your own computer. Don't put it on the internet as it is.

## Development

```bash
cd backend && .venv/bin/python -m pytest      # tests, no Claude access needed
cd frontend && npm run dev                    # live-reloading frontend on http://localhost:3000
```

The guide is in `backend/app/services/guide_service.py`, and its screen in `frontend/src/pages/Guide.tsx`. Set `GUIDE_MODEL` in `backend/.env` to change the model.

The earlier recommendations, reading log and integrations code is still in the repo but no longer linked from the app. Parts of `docs/` describe that version.

## Project Structure

```
bookshelf/
├── backend/              # FastAPI backend
│   ├── app/
│   │   ├── api/         # API endpoints
│   │   ├── core/        # Auth, exceptions, utilities
│   │   ├── services/    # Business logic
│   │   └── integrations/ # External APIs
│   └── requirements.txt
├── frontend/            # React frontend
│   └── src/
│       ├── components/  # Reusable components
│       ├── pages/       # Page components
│       └── services/    # API client
└── docs/                # Documentation
```

## Documentation

See the [docs/](docs/) directory for detailed documentation:
- [Getting Started Guide](docs/GETTING_STARTED.md)
- [Features Guide](docs/FEATURES.md)
- [API Reference](docs/API.md)
- [Architecture](docs/ARCHITECTURE.md)

## License

MIT

## Hosted version for friends

`app/` is the same page as the phone version, for people without a Claude account. Books stay in each person's browser. A small Cloudflare Worker passes questions to the Claude API and stores only invite codes, with each code's monthly question count and cost.

- **Set up or update:** `app/deploy.sh`. It needs Node.js, a Cloudflare account and a Claude API key.
- **Invite people:** open `/admin.html` on your app's address.
- **Limits:** `QUESTIONS_PER_PERSON`, `DOLLARS_PER_PERSON` and `DOLLARS_TOTAL` in `app/wrangler.jsonc`, all per month.
- **After changing `phone/index.html`:** run `npm run build` in `app/`, then `npm test`. The tests use a stand-in for Claude and need Playwright.
