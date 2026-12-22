# HR candidate discovery

Open **HR → View Applicants → Candidate discovery**. Describe skills or use **Use drive skills** to fill the search box. Select **Find candidates**. For example, try “people who turn sales figures into dashboards”. Use the existing branch, CGPA, match and recruitment stage filters to narrow the results. **Clear discovery** keeps those filters. **Clear filters** restores the full list. A new search clears the selection for bulk actions.

## Scope and privacy

The search API validates the session and checks drive ownership under Supabase RLS before calling Gemini. The database checks the current approval, active HR role, assignment and cancellation state again at query time. The function runs with the caller's grants and row policies. It can search only submitted applications on that drive.

Only the technical query goes to Gemini for embedding. Avoid personal data in the query. Common identifiers and links are rejected. The SQL search uses existing skill labels and vectors. It does not open PDFs, private professional profiles, interview feedback or practice results. The endpoint does not save query history. A skill match describes a student's listed skills and does not verify project experience.

## Ranking

1. PostgreSQL normalizes skill aliases and punctuation, stems terms, and forms an OR query over the lexemes. It ranks matching profiles with `ts_rank`. The list shows up to eight matching labels per applicant.
2. The same Gemini embedding model and 3,072 dimensions used for existing application scores embed the query. PostgreSQL ranks by cosine distance. Similarity must be at least 0.62. This starting value was checked on synthetic examples and should be evaluated on a larger labelled set. Missing or zero vectors contribute no semantic rank.
3. Both lists cover the drive before filters. A tied score shares a rank. Each list contributes `1 / (60 + rank)` starting at one. An absent rank contributes zero. The sum determines display order with application ID resolving ties. The original job match percentage is unchanged. Discovery never shortlists or rejects anyone.

The list, board and Excel export use the ranked subset. The list shows ranks within the drive even when filters hide higher results. A changed set of applicants or skill labels requires a fresh search. If Gemini is unavailable the interface indicates keyword-only results.

## Staging verification

Run `supabase/tests/hr_candidate_discovery.sql` in staging. Its transaction rolls back synthetic records. It checks equal weighting, exact scores, access control, semantic-only and keyword-only results, missing vectors and names such as C++ and C#. Run `node --test tests/*.test.mjs` for request, filter and roster checks.

For the browser check, use four synthetic applicant profiles on one drive. The following smoke test used one expected first result per query. It checks that the two retrieval methods complement each other on these cases. It cannot estimate accuracy on real applicants.

| Listed skills | Test queries | Expected profile ranked first |
| --- | --- | --- |
| React, Next.js, TypeScript, Node.js, PostgreSQL, REST APIs | React and Postgres · NodeJS | Both queries in all three methods |
| Python, Pandas, SQL, Power BI, data visualization | people who turn sales figures into dashboards · Python SQL | The paraphrase needed semantic search. All methods found the second query. |
| Java, Spring Boot, REST APIs, MySQL | Java Spring Boot services · Spring | All methods found the first query. The single word needed keyword search. |
| C++, C#, .NET, Unity, game development | C# Unity games · C++ | Both queries in all three methods |

On this small test set the fused ranking returned the expected first result for 8 of 8 searches. Each individual method returned it for 7 of 8. An unrelated marine biology query returned no results. With the Gemini key omitted, React and PostgreSQL still retrieved the matching profile with the fallback notice.
