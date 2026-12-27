# Ask Recruvia and the placement rulebook

## For the placement office

Open **TPO → Rulebook** to see the currently published version. Version 2 is the six-item checklist already used in the portal. It is the starting source until the placement office supplies updated wording.

1. Select **Edit rulebook**. Edit the existing items or choose **Add rule**. Write one clear rule per item. Each student must acknowledge each item.
2. Choose **Review changes**. Check the complete proposed list and all wording being replaced or removed. Use only approved material suitable for all students. The rule text goes to Gemini for search indexing.
3. Choose **Publish version**. A successful publication immediately changes the source for Ask Recruvia and the next application checklist. Past application receipts retain the exact wording, version and time accepted. A student with an outdated checklist must review the latest version.
4. **Version history** shows the ten most recent previous versions. Use **Use as draft** to republish previous wording as a new version. All published versions remain in the database. Editing without publishing is local to the open editor.

A second TPO cannot overwrite a newer version from an old draft. Reload to review the latest publication before editing again. A rulebook edit changes instructions. It does not reprogram the One-Offer Policy, application deadlines, document requirements or eligibility checks. Coordinate corresponding software changes before publishing a conflicting rule.

## For students

Open **Student Portal → Ask Recruvia**. Try any of these conversations.

- Choose **Check my eligibility** and a drive. Ask “When does it close?” or “What skills are required?” Switch with “What about [company name]?” Use the full company or role as listed. If several jobs match, select the intended role. The eligibility preview uses the dashboard checks. The application still goes through the usual submission and database checks.
- Ask “My interview schedule”, then “Where is it?” Open the application for the full invitation. You can also open an applied role’s mock interview, the skill gap analysis or the résumé ATS check. The assistant does not submit applications or respond to offers.
- Ask “Can I apply after accepting an offer?”, then “What if I decline it?” Expand the numbered citation to compare the explanation with the published wording. **View placement rules** shows the current version. A clause marked as related is background only. Ask the placement office before relying on an exception or an unpublished detail.

The assistant refreshes drive and activity data when opened. Reload the dashboard after a profile correction. Dashboard replies use the current dashboard state, so they may change as new data arrives. Supported English phrases and company or job names route these questions locally. If a follow-up is misunderstood, name the role or ask the full question again.

Keep names, account numbers, USNs, contact details and links out of questions. The app blocks some common identifier formats, but cannot detect every personal detail. Policy searches can send your typed question and one earlier topic to Gemini. Follow-ups from a private offer or interview use a generic policy subject. The assistant does not attach your profile, PDFs or application records. The last ten turns are in browser memory until you clear or close the chat. The portal keeps a per-account rate counter.

## Retrieval and verification

An authenticated, active student can ask up to eight policy searches per minute. The server checks the role before generating an embedding. PostgreSQL ranks full-text hits and 768-dimensional Gemini matches with cosine similarity of at least 0.63. Each contributes 1 / (60 + rank) with equal weight. The top three clauses are drawn only from the current version and exact rule text. The separate coaching examples and applicant search data are outside this index.

Gemini selects relevant IDs from this bounded evidence. A follow-up to a cited answer carries the published version. If that version changed, the chat drops stale answers and requests the full question again. The server accepts only IDs in those results and rechecks the current version, wording and student access before returning citations. Students see published text or a fixed explanation verified against identical wording. An unsupported question has no generated policy answer. During an AI outage the app can show keyword matches as related sources. The TPO can retry missing semantic indexing without publishing another version.

Run the three rulebook migrations in timestamp order. The first vector seed was created using `node --env-file=.env.local scripts/embed-placement-rules.mjs <new-file.sql>`. Future TPO edits are indexed during publication. No manual SQL is needed for routine changes.

Run `supabase/tests/student_policy_search.sql` only against staging and `node --test tests/*.test.mjs` locally. Check that a second editor gets a conflict, a new rule is citable, retiring it removes it from subsequent answers, unapproved users cannot publish and other dashboards cannot access private chat. Test the stale acceptance dialog and verify earlier receipts remain unchanged.

## Phase 6.4.3 checks

Run `node --test tests/assistant-guide.test.mjs tests/policy-assistant.test.mjs` for routing, topic changes, ambiguous wording, identifier rejection and source validation. The student navigation test in `scripts/staging-check.mjs` uses the seeded staging dashboard at 360 px. It checks switching companies, focus styling, button sizing, clearing a chat and keeping dashboard checks out of the policy endpoint.

For a live check with the six starter clauses, ask the offer question above, follow with “What if I decline it?” and “And if I accept it?” and verify that all three answers cite the same published one-offer clause. Ask “What is the exact fine for missing a round?” and confirm no amount is invented. Repeat this check against updated expectations when the placement office changes the rulebook.
