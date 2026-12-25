# Recruvia

Recruvia is the campus placement portal for MIT Mysore. Students can prepare for roles and follow their applications. Recruiters manage drives, interviews and offers. Placement officers verify records, monitor outcomes and follow up on student requests.

[College readiness and demo guide](docs/college-readiness.md) · [Placement support](docs/placement-support.md) · [Live portal](https://mitm-placement-portal.vercel.app/)

## Local development

Use Node.js 24 LTS or a newer compatible version, npm and an isolated Supabase project with the Recruvia database. The test and evaluation scripts import TypeScript directly. Start with the existing configured staging instance for the demonstration. The repository includes a [baseline](supabase/baseline/) and [migrations](supabase/migrations/). Inspect applied migration history before restoring a separate database.

1. Run `npm ci` at the repository root.
2. Configure `.env.local` with `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` for that project. Use its publishable key. The server uses `GEMINI_API_KEY` for AI calls and `PROJECT_REVIEW_SIGNING_KEY` for GitHub review integrity. Keep both private and preserve the signing key between deployments. Never commit environment files, user records or storage exports.
3. Run `npm run dev`. The development and build commands prepare local OCR assets. Open [localhost](http://localhost:3000/).
4. Run `npm run check` for unit tests, lint, type checking and a production build. Run `npm run measure` afterward for initial script sizes. Database, browser and provider checks are separate. See the [demo guide](docs/college-readiness.md).

## Operating guides

- [TPO support signals, consent and reminders](docs/placement-support.md)
- [Academic document verification](docs/academic-document-verification.md)
- [Hybrid guidance](docs/ai-guidance.md) and [candidate discovery](docs/candidate-discovery.md)
- [Ask Recruvia and published rules](docs/ask-recruvia.md)
- [Optional GitHub review and sharing](docs/github-project-review.md)

The database enforces application eligibility and the One-Offer Policy. A pending offer blocks further applications. A decline or expiry releases the hold. Acceptance closes further applications. Human staff retain responsibility for academic verification and selection.
