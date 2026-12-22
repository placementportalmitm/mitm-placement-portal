# Ask Recruvia and the placement rulebook

## For the placement office

Open **TPO → Rulebook** to see the currently published version. Version 2 is the six-item checklist already used in the portal. It is the starting source until the placement office supplies updated wording.

1. Select **Edit rulebook**. Edit the existing items or choose **Add rule**. Write one clear rule per item. Each student must acknowledge each item.
2. Choose **Review changes**. Check the complete proposed list and all wording being replaced or removed. Use only approved material suitable for all students. The rule text goes to Gemini for search indexing.
3. Choose **Publish version**. A successful publication immediately changes the source for Ask Recruvia and the next application checklist. Past application receipts retain the exact wording, version and time accepted. A student with an outdated checklist must review the latest version.
4. **Version history** shows the ten most recent previous versions. Use **Use as draft** to republish previous wording as a new version. All published versions remain in the database. Editing without publishing is local to the open editor.

A second TPO cannot overwrite a newer version from an old draft. Reload to review the latest publication before editing again. A rulebook edit changes instructions. It does not reprogram the One-Offer Policy, application deadlines, document requirements or eligibility checks. Coordinate corresponding software changes before publishing a conflicting rule.

## For students

Open **Student Portal → Ask Recruvia**. Ask a general placement question and expand the numbered citation for the published wording. A TPO-added clause can appear directly as the answer. If the rules do not cover a question, check with the placement office. **Check my eligibility** displays requirements and the current application check for a drive already available on the dashboard. Refresh the dashboard to get the latest drive details.

Do not put personal information in a question. The question and, when relevant, the preceding question are used for retrieval. The chat is held in browser memory and cleared when the dialog closes. Recruvia stores a per-account rate counter, not chat transcripts. No profile, PDF, drive records or other student data are sent from the dashboard to the chatbot.

## Retrieval and verification

An authenticated, active student can ask up to eight questions per minute. The server checks the role before generating an embedding. PostgreSQL ranks full-text hits and 768-dimensional Gemini matches with cosine similarity of at least 0.63. Each contributes 1 / (60 + rank) with equal weight. The top three clauses are drawn only from the current version and exact rule text. The separate coaching examples and applicant search data are outside this index.

Gemini selects relevant IDs from this bounded evidence. The server accepts only IDs in those results and rechecks the current version, wording and student access before returning citations. Students see published text or a fixed explanation verified against identical wording. An unsupported question has no generated policy answer. During an AI outage the app can show keyword matches as related sources. The TPO can retry missing semantic indexing without publishing another version.

Run the three rulebook migrations in timestamp order. The first vector seed was created using `node --env-file=.env.local scripts/embed-placement-rules.mjs <new-file.sql>`. Future TPO edits are indexed during publication. No manual SQL is needed for routine changes.

Run `supabase/tests/student_policy_search.sql` only against staging and `node --test tests/*.test.mjs` locally. Check that a second editor gets a conflict, a new rule is citable, retiring it removes it from subsequent answers, unapproved users cannot publish and other dashboards cannot access private chat. Test the stale acceptance dialog and verify earlier receipts remain unchanged.
